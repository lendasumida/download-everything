//! Only for the isolated native integration build.
use crate::{Manager, data_dir};
use anyhow::Result;
use serde_json::Value;
use std::{fs, io::Write};
use webview2_com::{
    CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::{
    Win32::{
        System::Com::{STGM_CREATE, STGM_SHARE_EXCLUSIVE, STGM_WRITE},
        UI::Shell::SHCreateStreamOnFileW,
    },
    core::HSTRING,
};
use wry::WebViewExtWindows;

pub fn tick(app: &Manager) -> Result<()> {
    let dir = data_dir();
    let url = fs::read_to_string(dir.join("url.txt"))?;
    let phase = fs::read_to_string(dir.join("phase.txt"))?;
    app.panel.evaluate_script(&format!(
        "({})({},{})",
        include_str!("probe.js"),
        serde_json::to_string(&url)?,
        serde_json::to_string(&phase)?
    ))?;
    Ok(())
}
pub fn step(app: &Manager, msg: &Value) -> Result<()> {
    let name = msg["name"].as_str().unwrap_or_default();
    match msg["action"].as_str().unwrap_or_default() {
        "log" => writeln!(
            fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(data_dir().join("checks.txt"))?,
            "{name}"
        )?,
        "shot" if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') => {
            let file = HSTRING::from(data_dir().join(format!("{name}.png")).as_path());
            // SAFETY: file and COM stream stay alive while WebView2 starts the capture.
            unsafe {
                let stream = SHCreateStreamOnFileW(
                    &file,
                    (STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE).0,
                )?;
                app.panel.webview().CapturePreview(
                    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                    &stream,
                    &CapturePreviewCompletedHandler::create(Box::new(|result| result)),
                )?;
            }
        }
        "compact" => app
            .window
            .set_inner_size(tao::dpi::LogicalSize::new(845., 550.)),
        "minimum" => app
            .window
            .set_inner_size(tao::dpi::LogicalSize::new(836., 525.)),
        "large" => app
            .window
            .set_inner_size(tao::dpi::LogicalSize::new(1920., 1080.)),
        "normal" => app
            .window
            .set_inner_size(tao::dpi::LogicalSize::new(1190., 755.)),
        "exit" => std::process::exit(0),
        _ => {}
    }
    Ok(())
}
