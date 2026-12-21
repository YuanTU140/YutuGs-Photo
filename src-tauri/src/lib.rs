use font_kit::source::{Source, SystemSource};
use serde::Serialize;
use tauri::{AppHandle, Manager};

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
        document_model: "YGS2-Rust",
        capabilities: vec!["document-validation", "layer-commands", "undo-redo", "json-serialization"],
    }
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
    let Some(mut path) = rfd::FileDialog::new()
        .set_title("另存为 YGS 设计文档")
        .set_file_name(&file_name)
        .add_filter("YutuGs 设计文档", &["ygs"])
        .save_file() else { return Ok(None); };

    // Always persist with the native YGS document extension, even if the user edits the filename.
    if !path.extension().and_then(|value| value.to_str()).is_some_and(|value| value.eq_ignore_ascii_case("ygs")) {
        path.set_extension("ygs");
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

/// Validate a document using the native Rust document model.
#[tauri::command]
fn validate_native_document(document: ygs_core::Document) -> Result<(), String> {
    document.validate().map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_native_engine_info,
            exit_application,
            list_installed_fonts,
            save_secondary_print_svg,
            save_document_file,
            read_dropped_file,
            validate_native_document
        ])
        .setup(|app| {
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
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running YutuGs-Photo");
}
