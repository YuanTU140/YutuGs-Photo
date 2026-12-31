use font_kit::source::{Source, SystemSource};
use serde::Serialize;
use std::{net::{SocketAddr, TcpStream}, path::PathBuf, process::{Command, Stdio}, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager};


/// Process IDs of the managed local API services. They are terminated as a process tree on app exit.
#[derive(Default)]
struct LocalServiceProcesses(Mutex<Vec<u32>>);

fn write_local_service_status(service_name: &str, stage: &str, message: &str, error: &str) -> Result<(), String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "Windows LOCALAPPDATA 环境变量不可用".to_string())?;
    let status_dir = PathBuf::from(local_app_data).join("YutuGs").join("status");
    std::fs::create_dir_all(&status_dir).map_err(|e| format!("创建服务状态目录失败：{e}"))?;
    let payload = serde_json::json!({
        "service": service_name,
        "stage": stage,
        "message": message,
        "error": error,
        "updatedAt": chrono_like_timestamp()
    });
    std::fs::write(status_dir.join(format!("{service_name}.json")), payload.to_string())
        .map_err(|e| format!("写入服务状态失败：{e}"))
}

fn chrono_like_timestamp() -> String {
    // Timestamp is diagnostic metadata only; avoid adding a runtime dependency.
    format!("{:?}", std::time::SystemTime::now())
}

fn launch_local_service(app: &AppHandle, service_name: &str, port: u16) -> Result<(), String> {
    let address: SocketAddr = format!("127.0.0.1:{port}").parse().map_err(|e| format!("服务地址无效：{e}"))?;
    if TcpStream::connect_timeout(&address, Duration::from_millis(300)).is_ok() {
        return Ok(());
    }
    let resource_dir = app.path().resource_dir().map_err(|e| format!("无法定位软件资源目录：{e}"))?;
    let bundled_source = resource_dir.join(service_name);
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dev_source = manifest.join("..").join(service_name);
    let source = if bundled_source.join("app.py").exists() { bundled_source } else { dev_source };
    let bundled_script = resource_dir.join("scripts").join("local-service-bootstrap.ps1");
    let dev_script = manifest.join("..").join("scripts").join("local-service-bootstrap.ps1");
    let script = if bundled_script.exists() { bundled_script } else { dev_script };
    if !source.join("app.py").exists() || !script.exists() {
        let error = format!("缺少 {service_name} 服务资源或自动初始化脚本。服务目录：{}；启动脚本：{}", source.display(), script.display());
        let _ = write_local_service_status(service_name, "failed", "本地服务资源检查失败", &error);
        return Err(error);
    }

    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "Windows LOCALAPPDATA 环境变量不可用".to_string())?;
    let log_dir = PathBuf::from(local_app_data).join("YutuGs").join("logs");
    std::fs::create_dir_all(&log_dir).map_err(|e| format!("创建本地服务日志目录失败：{e}"))?;
    let bootstrap_log = log_dir.join(format!("{service_name}-bootstrap-console.log"));
    let stdout = std::fs::OpenOptions::new().create(true).append(true).open(&bootstrap_log)
        .map_err(|e| format!("创建初始化日志失败：{e}"))?;
    let stderr = stdout.try_clone().map_err(|e| format!("准备初始化错误日志失败：{e}"))?;

    write_local_service_status(service_name, "starting", "已启动本地服务初始化程序，正在检查 Python 环境...", "")?;
    let mut command = Command::new("powershell.exe");
    command.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script).arg("-ServiceName").arg(service_name)
        .arg("-ServiceSource").arg(&source).arg("-Port").arg(port.to_string())
        .current_dir(&source)
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let message = format!("启动 {service_name} 自动初始化失败：{error}；详细日志：{}", bootstrap_log.display());
            let _ = write_local_service_status(service_name, "failed", "无法启动本地初始化进程", &message);
            return Err(message);
        }
    };
    let pid = child.id();
    app.state::<LocalServiceProcesses>().0.lock()
        .map_err(|_| "本地服务进程锁已损坏".to_string())?
        .push(pid);

    // Keep observing the detached bootstrap process. If PowerShell exits before the
    // API server is ready, surface the real exit code instead of leaving the UI
    // indefinitely on the initial "checking Python" message.
    let service = service_name.to_string();
    let log_path = bootstrap_log.to_string_lossy().into_owned();
    std::thread::spawn(move || {
        if let Ok(status) = child.wait() {
            if !status.success() {
                let error = format!("本地初始化进程意外退出，退出代码：{}。详细日志：{}", status.code().map_or_else(|| "未知".to_string(), |code| code.to_string()), log_path);
                let _ = write_local_service_status(&service, "failed", "本地服务初始化进程已退出", &error);
            }
        }
    });
    Ok(())
}

fn stop_local_services(app: &AppHandle) {
    if let Ok(mut pids) = app.state::<LocalServiceProcesses>().0.lock() {
        for pid in pids.drain(..) {
            let mut command = Command::new("taskkill");
            command.args(["/PID", &pid.to_string(), "/T", "/F"]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            let _ = command.status();
        }
    }
}

#[derive(Debug, Serialize)]
struct NativeEngineInfo {
    version: &'static str,
    document_model: &'static str,
    capabilities: Vec<&'static str>,
}

#[tauri::command]
fn get_native_engine_info() -> NativeEngineInfo {
    NativeEngineInfo {
        version: ygs_core::ENGINE_VERSION,
        document_model: "YGS2-main/YGS3-session",
        capabilities: vec!["document-validation", "layer-commands", "undo-redo", "json-serialization", "ygs3-session-registry", "ygs3-native-file-persistence"],
    }
}

/// Store cloud AI credentials encrypted with Windows DPAPI in the current user's app-data directory.
#[cfg(windows)]
fn protect_cloud_key(key: &str) -> Result<Vec<u8>, String> {
    use std::{ffi::c_void, ptr};
    #[repr(C)]
    struct DataBlob { cb_data: u32, pb_data: *mut u8 }
    #[link(name = "Crypt32")]
    extern "system" {
        fn CryptProtectData(input: *const DataBlob, description: *const u16, entropy: *const DataBlob, reserved: *mut c_void, prompt: *mut c_void, flags: u32, output: *mut DataBlob) -> i32;
    }
    #[link(name = "Kernel32")]
    extern "system" { fn LocalFree(memory: *mut c_void) -> *mut c_void; }
    let mut input_bytes = key.as_bytes().to_vec();
    let input = DataBlob { cb_data: input_bytes.len() as u32, pb_data: input_bytes.as_mut_ptr() };
    let mut output = DataBlob { cb_data: 0, pb_data: ptr::null_mut() };
    let description: Vec<u16> = "YutuGs cloud AI API key\0".encode_utf16().collect();
    let ok = unsafe { CryptProtectData(&input, description.as_ptr(), ptr::null(), ptr::null_mut(), ptr::null_mut(), 0, &mut output) };
    if ok == 0 { return Err(format!("Windows DPAPI 加密 API Key 失败：{}", std::io::Error::last_os_error())); }
    let encrypted = unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize).to_vec() };
    unsafe { LocalFree(output.pb_data.cast()); }
    Ok(encrypted)
}

#[cfg(windows)]
fn unprotect_cloud_key(encrypted: &[u8]) -> Result<String, String> {
    use std::{ffi::c_void, ptr};
    #[repr(C)]
    struct DataBlob { cb_data: u32, pb_data: *mut u8 }
    #[link(name = "Crypt32")]
    extern "system" {
        fn CryptUnprotectData(input: *const DataBlob, description: *mut *mut u16, entropy: *const DataBlob, reserved: *mut c_void, prompt: *mut c_void, flags: u32, output: *mut DataBlob) -> i32;
    }
    #[link(name = "Kernel32")]
    extern "system" { fn LocalFree(memory: *mut c_void) -> *mut c_void; }
    let mut input_bytes = encrypted.to_vec();
    let input = DataBlob { cb_data: input_bytes.len() as u32, pb_data: input_bytes.as_mut_ptr() };
    let mut output = DataBlob { cb_data: 0, pb_data: ptr::null_mut() };
    let ok = unsafe { CryptUnprotectData(&input, ptr::null_mut(), ptr::null(), ptr::null_mut(), ptr::null_mut(), 0, &mut output) };
    if ok == 0 { return Err(format!("Windows DPAPI 解密 API Key 失败：{}", std::io::Error::last_os_error())); }
    let bytes = unsafe { std::slice::from_raw_parts(output.pb_data, output.cb_data as usize).to_vec() };
    unsafe { LocalFree(output.pb_data.cast()); }
    String::from_utf8(bytes).map_err(|error| format!("解密后的 API Key 编码无效：{error}"))
}

#[tauri::command]
fn save_cloud_ai_api_key(app: AppHandle, provider: String, api_key: String) -> Result<(), String> {
    let provider = provider.trim();
    if provider.is_empty() || !provider.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("模型服务商标识无效".into());
    }
    if api_key.trim().is_empty() { return Err("API Key 不能为空".into()); }
    #[cfg(windows)]
    {
        let encrypted = protect_cloud_key(api_key.trim())?;
        let dir = app.path().app_data_dir().map_err(|e| format!("定位应用数据目录失败：{e}"))?.join("credentials");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建密钥存储目录失败：{e}"))?;
        let target = dir.join(format!("cloud-ai-{provider}.dpapi"));
        let temporary = dir.join(format!("cloud-ai-{provider}.tmp"));
        std::fs::write(&temporary, encrypted).map_err(|e| format!("保存加密 API Key 失败：{e}"))?;
        if target.exists() { std::fs::remove_file(&target).map_err(|e| format!("替换旧的加密 API Key 失败：{e}"))?; }
        std::fs::rename(&temporary, &target).map_err(|e| format!("更新加密 API Key 文件失败：{e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = (app, provider, api_key); Err("API Key 持久保存目前仅支持 Windows DPAPI 安全存储".into()) }
}

#[tauri::command]
fn load_cloud_ai_api_key(app: AppHandle, provider: String) -> Result<Option<String>, String> {
    let provider = provider.trim();
    if provider.is_empty() || !provider.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("模型服务商标识无效".into());
    }
    #[cfg(windows)]
    {
        let path = app.path().app_data_dir().map_err(|e| format!("定位应用数据目录失败：{e}"))?
            .join("credentials").join(format!("cloud-ai-{provider}.dpapi"));
        if !path.exists() { return Ok(None); }
        let encrypted = std::fs::read(path).map_err(|e| format!("读取加密 API Key 失败：{e}"))?;
        unprotect_cloud_key(&encrypted).map(Some)
    }
    #[cfg(not(windows))]
    { let _ = (app, provider); Ok(None) }
}

/// Test a user-supplied OpenAI-compatible API endpoint; the key is provided only for this request.
#[tauri::command]
async fn test_cloud_ai_connection(base_url: String, api_key: String) -> Result<String, String> {
    let root = base_url.trim().trim_end_matches('/');
    let url = if root.ends_with("/v1") { format!("{root}/models") } else { format!("{root}/v1/models") };
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(12)).timeout(Duration::from_secs(25)).build()
        .map_err(|error| format!("创建 API 连接客户端失败：{error}"))?;
    let response = client.get(&url).bearer_auth(api_key).send().await
        .map_err(|error| {
            let category = if error.is_timeout() { "连接超时" } else if error.is_connect() { "无法建立网络连接（请检查网络、DNS、代理或 TLS）" } else { "HTTP 请求发送失败" };
            format!("API 连接失败：{category}；请求地址：{url}；详细原因：{error}")
        })?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(format!("API 返回 HTTP {status}：{}", detail.chars().take(500).collect::<String>()));
    }
    Ok("API 连接正常（模型列表接口可访问）".into())
}

/// Send image requests through native HTTP to avoid browser CORS restrictions. Keys are stored separately using Windows DPAPI.
#[tauri::command]
async fn request_cloud_ai_image(base_url: String, api_key: String, model: String, provider: String, task: String, prompt: String, negative_prompt: String, width: u32, height: u32, scale: u32, image_bytes: Vec<u8>, image_name: String, mask_bytes: Vec<u8>, mask_name: String) -> Result<Vec<u8>, String> {
    use reqwest::multipart::{Form, Part};
    let base = base_url.trim().trim_end_matches('/');
    let root = if base.ends_with("/v1") { base.to_string() } else { format!("{base}/v1") };
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(360)).build()
        .map_err(|error| format!("创建网络 AI 客户端失败：{error}"))?;
    let response = if provider == "agnes" {
        if !mask_bytes.is_empty() {
            return Err("Agnes AI 当前图像接口支持参考图编辑，但本接入版本不支持蒙版；请移除蒙版后重试。".into());
        }
        if task != "generate" && image_bytes.is_empty() {
            return Err("Agnes AI 图生图任务需要先选择参考图像。".into());
        }
        let task_prompt = if prompt.trim().is_empty() {
            match task.as_str() {
                "repair" => "Restore the image while preserving its original composition and details.",
                "remove" => "Remove the unwanted object and naturally reconstruct the background.",
                "expand" => "Extend the image naturally beyond its current borders.",
                "upscale" => "Enhance image clarity and fine details while preserving its appearance.",
                _ => "Generate a high quality image.",
            }.to_string()
        } else { prompt.clone() };
        let final_prompt = if negative_prompt.trim().is_empty() { task_prompt } else { format!("{task_prompt} Avoid: {negative_prompt}") };
        let aspect = width as f64 / height.max(1) as f64;
        let ratio = if aspect >= 1.6 { "16:9" } else if aspect >= 1.2 { "4:3" } else if aspect <= 0.625 { "9:16" } else if aspect <= 0.85 { "3:4" } else { "1:1" };
        let longest = width.max(height);
        let size = if longest <= 1024 { "1K" } else if longest <= 2048 { "2K" } else if longest <= 3072 { "3K" } else { "4K" };
        let mut extra_body = serde_json::json!({"ratio":ratio,"response_format":"b64_json"});
        if !image_bytes.is_empty() {
            use base64::Engine;
            let mime = if image_name.to_ascii_lowercase().ends_with(".png") { "image/png" } else if image_name.to_ascii_lowercase().ends_with(".webp") { "image/webp" } else { "image/jpeg" };
            let encoded = base64::engine::general_purpose::STANDARD.encode(&image_bytes);
            extra_body["image"] = serde_json::json!([format!("data:{mime};base64,{encoded}")]);
        }
        let body = serde_json::json!({"model":model,"prompt":final_prompt,"size":size,"n":1,"extra_body":extra_body});
        client.post(format!("{root}/images/generations")).bearer_auth(&api_key).json(&body).send().await
    } else if provider == "qwen" {
        if !mask_bytes.is_empty() {
            return Err("通义万相 OpenAI 兼容图像接口当前不支持蒙版；请移除蒙版后使用图生图，或切换支持蒙版的服务商。".into());
        }
        let prompt_text = if negative_prompt.trim().is_empty() { prompt.clone() } else { format!("{prompt}。避免出现：{negative_prompt}") };
        let mut body = serde_json::json!({"model":model,"prompt":prompt_text,"size":format!("{width}x{height}"),"n":1,"response_format":"b64_json"});
        if !image_bytes.is_empty() {
            use base64::Engine;
            let mime = if image_name.to_ascii_lowercase().ends_with(".png") { "image/png" } else if image_name.to_ascii_lowercase().ends_with(".webp") { "image/webp" } else { "image/jpeg" };
            let encoded = base64::engine::general_purpose::STANDARD.encode(&image_bytes);
            body["image"] = serde_json::Value::String(format!("data:{mime};base64,{encoded}"));
        }
        client.post(format!("{root}/images/generations")).bearer_auth(&api_key).json(&body).send().await
    } else if provider == "openrouter" {
        let mut body = serde_json::json!({"model":model,"prompt":prompt,"n":1,"size":format!("{width}x{height}")});
        if !image_bytes.is_empty() {
            use base64::Engine;
            let mime = if image_name.to_ascii_lowercase().ends_with(".png") { "image/png" } else if image_name.to_ascii_lowercase().ends_with(".webp") { "image/webp" } else { "image/jpeg" };
            let encoded = base64::engine::general_purpose::STANDARD.encode(&image_bytes);
            body["input_references"] = serde_json::json!([format!("data:{mime};base64,{encoded}")]);
        }
        client.post(format!("{root}/images")).bearer_auth(&api_key).json(&body).send().await
    } else if task == "generate" {
        client.post(format!("{root}/images/generations")).bearer_auth(&api_key).json(&serde_json::json!({
            "model": model, "prompt": prompt, "size": format!("{width}x{height}"), "n": 1
        })).send().await
    } else {
        if image_bytes.is_empty() { return Err("网络 AI 图像编辑任务需要原始图像。".into()); }
        let task_prompt = if prompt.trim().is_empty() {
            match task.as_str() {
                "repair" => "Restore the damaged image while preserving its original composition and details.",
                "remove" => "Remove the masked object and seamlessly reconstruct the background.",
                "expand" => "Extend the image naturally beyond its current borders.",
                "upscale" => "Upscale and enhance fine details while preserving the original appearance.",
                _ => return Err("不支持的网络 AI 任务。".into())
            }.to_string()
        } else { prompt.clone() };
        let final_prompt = if negative_prompt.trim().is_empty() { task_prompt } else { format!("{task_prompt} Avoid: {negative_prompt}") };
        let image_mime = if image_name.to_ascii_lowercase().ends_with(".png") { "image/png" } else if image_name.to_ascii_lowercase().ends_with(".webp") { "image/webp" } else { "image/jpeg" };
        let image = Part::bytes(image_bytes).file_name(image_name).mime_str(image_mime).map_err(|e| e.to_string())?;
        let mut form = Form::new().text("model", model).text("prompt", final_prompt).text("size", format!("{width}x{height}")).part("image", image);
        if !mask_bytes.is_empty() && (task == "repair" || task == "remove") {
            let mask_mime = if mask_name.to_ascii_lowercase().ends_with(".png") { "image/png" } else if mask_name.to_ascii_lowercase().ends_with(".webp") { "image/webp" } else { "image/jpeg" };
            let mask = Part::bytes(mask_bytes).file_name(mask_name).mime_str(mask_mime).map_err(|e| e.to_string())?;
            form = form.part("mask", mask);
        }
        if task == "upscale" { form = form.text("scale", scale.to_string()); }
        client.post(format!("{root}/images/edits")).bearer_auth(&api_key).multipart(form).send().await
    }.map_err(|error| format!("网络 AI 请求失败：{error}"))?;
    let status = response.status();
    let body = response.bytes().await.map_err(|error| format!("读取网络 AI 响应失败：{error}"))?;
    if !status.is_success() {
        let detail = String::from_utf8_lossy(&body);
        return Err(format!("网络 AI 返回 HTTP {status}：{}", detail.chars().take(800).collect::<String>()));
    }
    let payload: serde_json::Value = serde_json::from_slice(&body).map_err(|error| format!("网络 AI 响应不是有效 JSON：{error}"))?;
    if let Some(encoded) = payload["data"][0]["b64_json"].as_str() {
        use base64::Engine;
        return base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|error| format!("解码 AI 图像失败：{error}"));
    }
    if let Some(image_url) = payload["data"][0]["url"].as_str() {
        let image_response = client.get(image_url).send().await.map_err(|error| format!("下载 AI 结果图像失败：{error}"))?;
        if !image_response.status().is_success() { return Err(format!("下载 AI 结果图像失败：HTTP {}", image_response.status())); }
        return image_response.bytes().await.map(|bytes| bytes.to_vec()).map_err(|error| format!("读取 AI 结果图像失败：{error}"));
    }
    Err("服务未返回图像数据；请确认模型支持 OpenAI 兼容 Images API。".into())
}

/// Start the local AI service only after the user explicitly selects local deployment.
#[tauri::command]
fn start_local_ai_service(app: AppHandle) -> Result<(), String> {
    launch_local_service(&app, "local-ai-service", 8766)
}

/// Start the ICC-managed local print color engine on its dedicated loopback port.
#[tauri::command]
fn start_local_print_service(app: AppHandle) -> Result<(), String> {
    launch_local_service(&app, "local-print-service", 8767)
}

/// Report whether the local print color engine is accepting connections.
#[tauri::command]
fn get_local_print_service_status() -> bool {
    let address: SocketAddr = "127.0.0.1:8767".parse().expect("valid loopback address");
    TcpStream::connect_timeout(&address, Duration::from_millis(400)).is_ok()
}

/// Read the current print-engine bootstrap stage so the export dialog can show real progress or failure details.
#[tauri::command]
fn get_local_print_bootstrap_status() -> Result<Option<String>, String> {
    let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") else {
        return Err("Windows LOCALAPPDATA 环境变量不可用".into());
    };
    let status_path = PathBuf::from(local_app_data)
        .join("YutuGs")
        .join("status")
        .join("local-print-service.json");
    if !status_path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(status_path)
        .map(Some)
        .map_err(|error| format!("读取 CMYK 色彩引擎初始化状态失败：{error}"))
}

/// Read the current local AI bootstrap stage written by the PowerShell service launcher.
#[tauri::command]
fn get_local_ai_bootstrap_status() -> Result<Option<String>, String> {
    let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") else {
        return Err("Windows LOCALAPPDATA 环境变量不可用".into());
    };
    let status_path = PathBuf::from(local_app_data)
        .join("YutuGs")
        .join("status")
        .join("local-ai-service.json");
    if !status_path.exists() {
        return Ok(None);
    }
    std::fs::read_to_string(status_path)
        .map(Some)
        .map_err(|error| format!("读取本地 AI 初始化状态失败：{error}"))
}


/// Update the Windows notification-area icon while the packaging audit or AI workspace is open.
/// The application icon is reused; its grayscale variant indicates a disconnected local service.
#[tauri::command]
fn update_workspace_tray(app: AppHandle, workspaces: Vec<String>) -> Result<bool, String> {
    let mut ports = Vec::new();
    for workspace in &workspaces {
        match workspace.as_str() {
            "packaging-audit" => ports.push(8765_u16),
            "ai-workspace" => ports.push(8766_u16),
            "ai-workspace-cloud" => {},
            _ => return Err(format!("未知工作台：{workspace}")),
        }
    }

    let Some(tray) = app.tray_by_id("workspace-network-status") else {
        return Err("系统任务栏状态图标尚未初始化".into());
    };

    if workspaces.is_empty() {
        tray.set_visible(false).map_err(|error| error.to_string())?;
        return Ok(false);
    }

    let online = ports.iter().all(|port| {
        let address: SocketAddr = format!("127.0.0.1:{port}").parse().expect("valid loopback address");
        TcpStream::connect_timeout(&address, Duration::from_millis(500)).is_ok()
    });

    let base_icon = app.default_window_icon()
        .ok_or_else(|| "未找到 YutuGs-Visual Communication 软件图标".to_string())?;
    let icon = if online {
        base_icon.clone()
    } else {
        let mut rgba = base_icon.rgba().to_vec();
        for pixel in rgba.chunks_exact_mut(4) {
            let gray = ((u16::from(pixel[0]) * 299
                + u16::from(pixel[1]) * 587
                + u16::from(pixel[2]) * 114) / 1000) as u8;
            pixel[0] = gray;
            pixel[1] = gray;
            pixel[2] = gray;
        }
        tauri::image::Image::new_owned(rgba, base_icon.width(), base_icon.height())
    };

    tray.set_icon(Some(icon)).map_err(|error| error.to_string())?;
    let tooltip = if online {
        "YutuGs-Visual Communication｜本地服务连接正常"
    } else {
        "YutuGs-Visual Communication｜本地服务未连接"
    };
    tray.set_tooltip(Some(tooltip)).map_err(|error| error.to_string())?;
    tray.set_visible(true).map_err(|error| error.to_string())?;
    Ok(online)
}

/// Enumerate installed font families through the native font discovery library.
/// This avoids spawning PowerShell, cmd.exe, or a console window on Windows.
#[tauri::command]
fn list_installed_fonts() -> Result<Vec<String>, String> {
    let mut fonts = SystemSource::new()
        .all_families()
        .map_err(|error| format!("读取系统字体失败：{error:?}"))?;
    fonts.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    fonts.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    if fonts.is_empty() {
        return Err("操作系统未返回可用字体".into());
    }
    Ok(fonts)
}

/// Exit the native desktop process after the frontend has completed its save/discard flow.
/// This intentionally bypasses Window.close() to avoid re-entering onCloseRequested.
#[tauri::command]
fn exit_application(app: AppHandle) {
    app.exit(0);
}

/// Open the native Save As dialog and write the generated SVG to the selected path.
#[tauri::command]
fn save_secondary_print_svg(contents: String) -> Result<Option<String>, String> {
    let Some(path) = rfd::FileDialog::new()
        .set_title("保存包装二次印刷 SVG 矢量文件")
        .set_file_name("包装二次印刷-矢量制版.svg")
        .add_filter("SVG 矢量图", &["svg"])
        .save_file() else { return Ok(None); };
    std::fs::write(&path, contents.as_bytes())
        .map_err(|error| format!("保存 SVG 文件失败：{error}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[derive(Debug, Serialize)]
struct DroppedFile {
    name: String,
    bytes: Vec<u8>,
}

/// Show a native Save As dialog and persist the complete YGS document bytes.
/// Returning None means the user cancelled; callers must not close the app.
#[tauri::command]
fn save_document_file(file_name: String, bytes: Vec<u8>) -> Result<Option<String>, String> {
    // Preserve the requested native document format instead of forcing every save to legacy .ygs.
    let requested_extension = std::path::Path::new(&file_name)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("ygs")
        .to_ascii_lowercase();
    let (filter_name, allowed_extensions, enforced_extension) = if requested_extension == "ygs3" {
        ("YGS3 原生设计文档", &["ygs3"][..], "ygs3")
    } else {
        ("YGS 兼容设计文档", &["ygs"][..], "ygs")
    };
    let Some(mut path) = rfd::FileDialog::new()
        .set_title("保存 YutuGs 设计文档")
        .set_file_name(&file_name)
        .add_filter(filter_name, allowed_extensions)
        .save_file() else { return Ok(None); };

    if !path.extension().and_then(|value| value.to_str()).is_some_and(|value| value.eq_ignore_ascii_case(enforced_extension)) {
        path.set_extension(enforced_extension);
    }

    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(&path)
        .map_err(|error| format!("无法创建保存文件：{error}"))?;
    file.write_all(&bytes)
        .map_err(|error| format!("写入设计文档失败：{error}"))?;
    file.sync_all()
        .map_err(|error| format!("同步设计文档到磁盘失败：{error}"))?;
    let saved_len = std::fs::metadata(&path)
        .map_err(|error| format!("验证保存文件失败：{error}"))?
        .len();
    if saved_len != bytes.len() as u64 {
        return Err(format!("文件保存校验失败：预期 {} 字节，实际 {} 字节", bytes.len(), saved_len));
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Save a generated export through the native Windows Save As dialog.
#[tauri::command]
fn save_export_file(file_name: String, extension: String, bytes: Vec<u8>) -> Result<Option<String>, String> {
    let extension = extension.trim().trim_start_matches('.').to_ascii_lowercase();
    let (title, label) = match extension.as_str() {
        "jpg" => ("导出 JPEG 文件", "JPEG 图像"),
        "png" => ("导出 PNG 文件", "PNG 图像"),
        "svg" => ("导出 SVG 文件", "SVG 矢量图"),
        "psd" => ("导出 Photoshop 文件", "Photoshop PSD"),
        "pdf" => ("导出 PDF 文件", "PDF 文档"),
        "eps" => ("导出 EPS 文件", "EPS 文件"),
        "cdr" => ("导出 CorelDRAW CDR 文件", "CorelDRAW CDR 文件"),
        "tif" | "tiff" => ("导出 TIFF 文件", "TIFF 图像"),
        _ => return Err(format!("不支持的导出扩展名：{extension}")),
    };
    let selected_path = match extension.as_str() {
        "jpg" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["jpg", "jpeg"]).save_file(),
        "png" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["png"]).save_file(),
        "svg" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["svg"]).save_file(),
        "psd" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["psd"]).save_file(),
        "pdf" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["pdf"]).save_file(),
        "eps" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["eps"]).save_file(),
        "cdr" => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["cdr"]).save_file(),
        _ => rfd::FileDialog::new().set_title(title).set_file_name(format!("{file_name}.{extension}")).add_filter(label, &["tif", "tiff"]).save_file(),
    };
    let Some(mut path) = selected_path else { return Ok(None); };
    if !path.extension().and_then(|value| value.to_str()).is_some_and(|value| value.eq_ignore_ascii_case(&extension)) {
        path.set_extension(&extension);
    }
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new().create(true).truncate(true).write(true).open(&path)
        .map_err(|error| format!("无法创建导出文件：{error}"))?;
    file.write_all(&bytes).map_err(|error| format!("写入导出文件失败：{error}"))?;
    file.sync_all().map_err(|error| format!("同步导出文件失败：{error}"))?;
    let saved_len = std::fs::metadata(&path).map_err(|error| format!("验证导出文件失败：{error}"))?.len();
    if saved_len != bytes.len() as u64 {
        return Err(format!("导出文件校验失败：预期 {} 字节，实际 {} 字节", bytes.len(), saved_len));
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Read a file explicitly dropped onto the desktop window.
#[tauri::command]
fn read_dropped_file(path: String) -> Result<DroppedFile, String> {
    let file_path = std::path::PathBuf::from(&path);
    let name = file_path.file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("dropped-file")
        .to_string();
    let bytes = std::fs::read(&file_path)
        .map_err(|error| format!("读取拖入文件失败：{error}"))?;
    Ok(DroppedFile { name, bytes })
}

/// Parse a CDR binary file with the native CDR engine and return its structural audit.
#[tauri::command]
fn inspect_cdr_bytes(bytes: Vec<u8>, file_name: String) -> Result<serde_json::Value, String> {
    let (_document, report) = ygs_io::parse_cdr_bytes(&bytes, &file_name)?;
    Ok(serde_json::json!({
        "formatVersion": report.format_version,
        "pages": report.pages,
        "layers": report.layers,
        "shapes": report.shapes,
        "skippedObjects": report.skipped_objects,
        "bitmapEffectsOmitted": report.bitmap_effects_omitted,
        "warnings": report.warnings,
    }))
}

/// Convert the current YGS3 document to CDR bytes using the selected native CDR version.
#[tauri::command]
fn export_native_document_v3_to_cdr(document: ygs_core::NativeDocumentV3, version: u16) -> Result<Vec<u8>, String> {
    ygs_io::export_ygs3_to_cdr_bytes(&document, version)
}

/// Parse CDR, convert it to validated YGS3, and create the document's long-lived Rust session.
#[tauri::command]
fn import_cdr_to_native_document_v3_session(
    state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>,
    session_id: String,
    bytes: Vec<u8>,
    file_name: String,
) -> Result<serde_json::Value, String> {
    let imported = ygs_io::import_cdr_to_ygs3(&bytes, &file_name)?;
    let report = imported.report;
    let snapshot = state.create(session_id, imported.document)
        .map_err(|error| error.to_string())?;
    Ok(serde_json::json!({
        "session": snapshot,
        "report": {
            "pages": report.pages,
            "layers": report.layers,
            "editableObjects": report.editable_objects,
            "preservedUnknownObjects": report.preserved_unknown_objects,
            "warnings": report.warnings,
        }
    }))
}

/// Import SVG source into editable native YGS3 objects without rasterizing the page.
#[tauri::command]
fn import_svg_to_native_document_v3(source: String, file_name: Option<String>) -> Result<serde_json::Value, String> {
    let report = ygs_io::import_svg(
        &source,
        ygs_io::ImportOptions {
            document_name: file_name,
            layer_name: Some("Imported SVG".into()),
        },
    ).map_err(|error| error.to_string())?;
    Ok(serde_json::json!({
        "document": report.document,
        "warnings": report.warnings,
        "importedObjects": report.imported_objects,
    }))
}

/// Validate a document using the versioned YGS3 native document model.
#[tauri::command]
fn validate_native_document_v3(document: ygs_core::NativeDocumentV3) -> Result<(), String> {
    document.validate()
}

/// Apply one validated native YGS3 edit command and return the updated document.
/// The frontend owns session lifetime/history until the full editor-state migration is complete.
#[tauri::command]
fn apply_native_document_v3_command(
    document: ygs_core::NativeDocumentV3,
    command: ygs_core::EditCommandV3,
) -> Result<ygs_core::NativeDocumentV3, String> {
    let mut session = ygs_core::EditorSessionV3::new(document).map_err(|error| error.to_string())?;
    session.apply(command).map_err(|error| error.to_string())?;
    Ok(session.document().clone())
}

/// Create one long-lived Rust-owned YGS3 session for a document tab.
#[tauri::command]
fn create_native_document_v3_session(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String, document: ygs_core::NativeDocumentV3) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.create(session_id, document).map_err(|error| error.to_string())
}
#[tauri::command]
fn apply_native_document_v3_session_command(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String, command: ygs_core::EditCommandV3) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.apply(&session_id, command).map_err(|error| error.to_string())
}
#[tauri::command]
fn select_native_document_v3_session_objects(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String, object_ids: Vec<String>) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.select_objects(&session_id, object_ids).map_err(|error| error.to_string())
}
#[tauri::command]
fn apply_native_document_v3_session_commands(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String, commands: Vec<ygs_core::EditCommandV3>) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.apply_batch(&session_id, commands).map_err(|error| error.to_string())
}
#[tauri::command]
fn undo_native_document_v3_session(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.undo(&session_id).map_err(|error| error.to_string())
}
#[tauri::command]
fn redo_native_document_v3_session(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.redo(&session_id).map_err(|error| error.to_string())
}
#[tauri::command]
fn mark_native_document_v3_session_saved(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.mark_saved(&session_id).map_err(|error| error.to_string())
}
#[tauri::command]
fn snapshot_native_document_v3_session(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.snapshot(&session_id).map_err(|error| error.to_string())
}
#[tauri::command]
fn replace_native_document_v3_session_document(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String, document: ygs_core::NativeDocumentV3) -> Result<ygs_core::NativeSessionSnapshotV3, String> {
    state.replace(&session_id, document).map_err(|error| error.to_string())
}
#[tauri::command]
fn close_native_document_v3_session(state: tauri::State<'_, ygs_core::NativeSessionRegistryV3>, session_id: String) -> Result<bool, String> {
    state.close(&session_id).map_err(|error| error.to_string())
}

/// Validate a document using the native Rust document model.
#[tauri::command]
fn validate_native_document(document: ygs_core::Document) -> Result<(), String> {
    document.validate().map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(LocalServiceProcesses::default())
        .manage(ygs_core::NativeSessionRegistryV3::default())
        .invoke_handler(tauri::generate_handler![
            get_native_engine_info,
            get_local_ai_bootstrap_status,
            start_local_ai_service,
            start_local_print_service,
            get_local_print_service_status,
            get_local_print_bootstrap_status,
            test_cloud_ai_connection,
            save_cloud_ai_api_key,
            load_cloud_ai_api_key,
            request_cloud_ai_image,
            update_workspace_tray,
            exit_application,
            list_installed_fonts,
            save_secondary_print_svg,
            save_document_file,
            save_export_file,
            read_dropped_file,
            inspect_cdr_bytes,
            export_native_document_v3_to_cdr,
            import_cdr_to_native_document_v3_session,
            validate_native_document,
            validate_native_document_v3,
            apply_native_document_v3_command,
            create_native_document_v3_session,
            apply_native_document_v3_session_command,
            apply_native_document_v3_session_commands,
            select_native_document_v3_session_objects,
            undo_native_document_v3_session,
            redo_native_document_v3_session,
            snapshot_native_document_v3_session,
            mark_native_document_v3_session_saved,
            replace_native_document_v3_session_document,
            close_native_document_v3_session,
            import_svg_to_native_document_v3
        ])
        .setup(|app| {
            let app_icon = app.default_window_icon()
                .cloned()
                .ok_or("未找到 YutuGs-Visual Communication 软件图标")?;
            let tray = tauri::tray::TrayIconBuilder::with_id("workspace-network-status")
                .icon(app_icon)
                .tooltip("YutuGs-Visual Communication｜工作台未打开")
                .build(app)?;
            tray.set_visible(false)?;

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(900));
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
                if let Some(splash) = handle.get_webview_window("splash") {
                    let _ = splash.close();
                }
                // Launch both local APIs silently. Each bootstrapper provisions Python and dependencies on first run.
                for (name, port) in [("packaging-audit-service", 8765_u16)] {
                    if let Err(error) = launch_local_service(&handle, name, port) {
                        eprintln!("启动本地服务 {name} 失败：{error}");
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building YutuGs-Photo")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                stop_local_services(app_handle);
            }
        });
}


#[cfg(test)]
mod cdr_session_integration_tests {
    use super::*;

    #[test]
    fn real_cdr_fixture_converts_and_enters_a_rust_owned_ygs3_session() {
        let bytes = include_bytes!("../crates/ygs-io/tests/fixtures/gaussian-blur.cdr");
        let imported = ygs_io::import_cdr_to_ygs3(bytes, "gaussian-blur.cdr")
            .expect("CDR fixture should parse and convert into YGS3");
        assert_eq!(imported.report.pages, 1);
        assert_eq!(imported.document.magic, "YGS3");
        assert_eq!(imported.document.objects.len(), 2);
        imported.document.validate().expect("converted YGS3 document should validate");

        let registry = ygs_core::NativeSessionRegistryV3::default();
        let snapshot = registry.create("cdr-fixture-session".into(), imported.document)
            .expect("converted CDR document should create a native session");
        assert_eq!(snapshot.document.name, "gaussian-blur.cdr");
        assert_eq!(snapshot.document.artboards.len(), 1);
        assert_eq!(snapshot.document.objects.len(), 2);
        assert!(!snapshot.is_dirty);
        assert_eq!(registry.snapshot("cdr-fixture-session").unwrap(), snapshot);
    }
}
