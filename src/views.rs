use crate::{
    AppEvent, Proxy, data_dir,
    media::{Scan, web_url},
};
use anyhow::Result;
use serde_json::Value;
use std::{borrow::Cow, cell::RefCell, rc::Rc, time::Duration};
use tao::{
    dpi::{LogicalPosition, LogicalSize},
    window::Window,
};
use webview2_com::{
    BasicAuthenticationRequestedEventHandler, ClientCertificateRequestedEventHandler,
    LaunchingExternalUriSchemeEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler,
};
use windows::core::{HSTRING, Interface};
use wry::{
    NewWindowResponse, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder,
    WebViewBuilderExtWindows, WebViewExtWindows, http::Response,
};

const APP_URL: &str = "http://everything.localhost/index.html";
const SCRIPT: &str = concat!(
    include_str!("../firefox/file-types.js"),
    "\n",
    include_str!("../firefox/limits.js"),
    "\n",
    include_str!("../firefox/scan.js")
);

fn common(context: &mut WebContext) -> WebViewBuilder<'_> {
    WebViewBuilder::new_with_web_context(context)
        .with_devtools(false)
        .with_default_context_menus(false)
        .with_browser_accelerator_keys(false)
        .with_general_autofill_enabled(false)
        .with_autoplay(false)
        .with_additional_browser_args("--autoplay-policy=user-gesture-required")
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_new_window_req_handler(|_, _| NewWindowResponse::Deny)
}

fn restrict(view: &WebView, reader: bool) -> Result<()> {
    let web = view.webview();
    // SAFETY: these COM interfaces are only used on the window's owning STA.
    // Attach restrictions before any page can navigate or ask for permissions.
    unsafe {
        let prefs = web.Settings()?;
        prefs.SetAreHostObjectsAllowed(false)?;
        prefs.SetAreDefaultScriptDialogsEnabled(false)?;
        prefs.SetIsWebMessageEnabled(!reader)?;
        prefs
            .cast::<ICoreWebView2Settings4>()?
            .SetIsPasswordAutosaveEnabled(false)?;
        web.cast::<ICoreWebView2_8>()?.SetIsMuted(reader)?;
        let mut token = 0;
        web.cast::<ICoreWebView2_10>()?
            .add_BasicAuthenticationRequested(
                &BasicAuthenticationRequestedEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        web.cast::<ICoreWebView2_5>()?
            .add_ClientCertificateRequested(
                &ClientCertificateRequestedEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                        args.SetHandled(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        web.cast::<ICoreWebView2_18>()?
            .add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
    }
    Ok(())
}

pub fn panel(window: &Window, proxy: Proxy) -> Result<WebView> {
    let mut context = WebContext::new(Some(data_dir().join("Painel")));
    let panel = common(&mut context)
        .with_background_color((246, 249, 251, 255))
        .with_custom_protocol("everything".into(), |_, req| {
            let (mime, bytes): (&str, &'static [u8]) = match req.uri().path() {
                "/index.html" => (
                    "text/html; charset=utf-8",
                    include_bytes!("../ui/index.html"),
                ),
                "/app.js" => (
                    "text/javascript; charset=utf-8",
                    include_bytes!("../ui/app.js"),
                ),
                "/water.js" => (
                    "text/javascript; charset=utf-8",
                    include_bytes!("../ui/water.js"),
                ),
                "/style.css" => ("text/css", include_bytes!("../ui/style.css")),
                "/icons.svg" => ("image/svg+xml", include_bytes!("../ui/icons.svg")),
                "/Lucide-LICENSE.txt" => ("text/plain", include_bytes!("../ui/Lucide-LICENSE.txt")),
                "/icon.svg" => ("image/svg+xml", include_bytes!("../assets/icon.svg")),
                "/arte/Inicio.png" => ("image/png", include_bytes!("../ui/arte/Inicio.png")),
                "/arte/Sal.png" => ("image/png", include_bytes!("../ui/arte/Sal.png")),
                "/arte/Bruma.png" => ("image/png", include_bytes!("../ui/arte/Bruma.png")),
                _ => {
                    return Response::builder()
                        .status(404)
                        .body(Cow::Borrowed(&[][..]))
                        .unwrap();
                }
            };
            Response::builder()
                .header("Content-Type", mime)
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .body(Cow::Borrowed(bytes))
                .unwrap()
        })
        .with_navigation_handler(|url| url == APP_URL)
        .with_ipc_handler(move |req| {
            if req.uri() == APP_URL
                && req.body().len() < 100_000
                && let Ok(msg) = serde_json::from_str(req.body())
            {
                let _ = proxy.send_event(AppEvent::Ui(msg));
            }
        })
        .with_download_started_handler(|_, _| false)
        .build(window)?;
    restrict(&panel, false)?;
    panel.load_url(APP_URL)?;
    Ok(panel)
}

pub fn post(view: &WebView, msg: &Value) -> Result<()> {
    let json = HSTRING::from(msg.to_string());
    // SAFETY: the message is serialized as data rather than executed as JavaScript.
    unsafe {
        view.webview().PostWebMessageAsJson(&json)?;
    }
    Ok(())
}

// A different, disposable in-private WebView loads manual links. There is no
// IPC channel, injected global API, or custom protocol in this window.
pub fn reader(window: &Window, url: &str, epoch: u64, proxy: Proxy) -> Result<WebView> {
    let mut context = WebContext::new(Some(data_dir().join("Leitor")));
    let current = Rc::new(RefCell::new(url.to_owned()));
    let tracked = Rc::clone(&current);
    let on_file = proxy.clone();
    let view = common(&mut context)
        .with_incognito(true)
        .with_visible(false)
        .with_focused(false)
        .with_bounds(Rect {
            position: LogicalPosition::new(-1600., 0.).into(),
            size: LogicalSize::new(1366., 868.).into(),
        })
        .with_navigation_handler(move |url| {
            if web_url(&url).is_none() {
                return false;
            }
            tracked.replace(url);
            true
        })
        .with_download_started_handler(move |uri, path| {
            if *current.borrow() == uri {
                let name = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default();
                let result = Scan::direct(&uri, name).map_err(|e| e.to_string());
                let _ = on_file.send_event(AppEvent::Scan(epoch, result));
            }
            false
        })
        .build_as_child(window)?;
    restrict(&view, true)?;
    // SAFETY: WebView2 invokes navigation callbacks on the UI thread. Only
    // values are passed to the event loop. The view is destroyed outside the callback.
    unsafe {
        let mut token = 0;
        view.webview().add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut ok = windows::core::BOOL::default();
                    args.IsSuccess(&mut ok)?;
                    let mut status = 0;
                    args.cast::<ICoreWebView2NavigationCompletedEventArgs2>()?
                        .HttpStatusCode(&mut status)?;
                    let _ = proxy.send_event(AppEvent::Loaded(epoch, ok.as_bool(), status));
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    view.load_url(url)?;
    Ok(view)
}

pub fn inspect(view: &WebView, epoch: u64, proxy: Proxy) -> Result<()> {
    let url = view.url()?;
    if web_url(&url).is_some_and(|u| u.path().to_ascii_lowercase().ends_with(".pdf")) {
        let result = Scan::direct(&url, "").map_err(|e| e.to_string());
        let _ = proxy.send_event(AppEvent::Scan(epoch, result));
        return Ok(());
    }
    view.evaluate_script_with_callback(SCRIPT, move |text| {
        let data = if text.len() <= 16 * 1024 * 1024 {
            serde_json::from_str::<Scan>(&text)
                .map_err(|_| "Não consegui ler esta página. Use a extensão do Firefox.".to_owned())
        } else {
            Err("Página muito grande. Tente pela aba do Firefox.".into())
        };
        let _ = proxy.send_event(AppEvent::Scan(epoch, data));
    })?;
    Ok(())
}
pub fn later(handle: &tokio::runtime::Handle, proxy: Proxy, ms: u64, event: AppEvent) {
    handle.spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        let _ = proxy.send_event(event);
    });
}
