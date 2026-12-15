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
pub fn step(app: &mut Manager, msg: &Value) -> Result<()> {
    let name = msg["name"].as_str().unwrap_or_default();
    match msg["action"].as_str().unwrap_or_default() {
        "fixture" => {
            use crate::{
                AppEvent,
                media::Media,
                video::{ResolveOutcome, Resolved},
            };
            use serde_json::json;
            match name {
                "first" | "reorder" | "new-button" | "reload" => {
                    let buttons = match name {
                        "first" => ["a", "b"],
                        "new-button" => ["b", "c"],
                        _ => ["b", "a"],
                    };
                    let mut items=buttons.map(|key|json!({"button":true,"material":true,
                        "actionId":key,"frameId":8,"kind":"document","name":"Guia.pdf","sizeLabel":"100 KB"})).to_vec();
                    for id in ["one", "two"] {
                        items.push(json!({"playerId":id,"name":format!("{id}.mp4"),"kind":"video",
                            "family":items.len().to_string(),"url":format!("https://cdn.test/{id}.mp4")}));
                    }
                    app.display(serde_json::from_value(json!({"scanId":name,"documentKey":if name=="reload"{"new"}else{"old"},
                        "url":"https://example.org/testing","items":items,"players":(["one","two"].map(|id|json!({
                            "id":id,"access":"full","protection":"none","sources":[format!("https://cdn.test/{id}.mp4")]})))}))?,
                        true,name!="first")?;
                }
                "ready" | "denied" | "signal" => {
                    let outcome = match name {
                        "ready" => ResolveOutcome::Ready,
                        "denied" => ResolveOutcome::AccessDenied,
                        _ => ResolveOutcome::ProtectedSignal,
                    };
                    let items = if name == "ready" {
                        vec![Media {
                            format: "hd".into(),
                            kind: "video".into(),
                            name: "one-hd.mp4".into(),
                            quality: "720p".into(),
                            url: "https://cdn.test/one.m3u8".into(),
                            family: "player-one".into(),
                            player_id: "one".into(),
                            height: 720,
                            ..Default::default()
                        }]
                    } else {
                        vec![]
                    };
                    app.event(AppEvent::Formats(
                        app.video_epoch,
                        Resolved {
                            player_id: "one".into(),
                            outcome,
                            items,
                            pending: false,
                        },
                    ))?;
                }
                "disconnect" => app.event(AppEvent::Connection(None))?,
                _ => anyhow::bail!("Cenário desconhecido"),
            }
            app.post(json!({"type":"fixtureDone","name":name}));
        }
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
