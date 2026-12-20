use font_kit::source::{Source, SystemSource};
use serde::Serialize;
use tauri::Manager;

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
            list_installed_fonts,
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
