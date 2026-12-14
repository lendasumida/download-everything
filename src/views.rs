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
    DownloadStartingEventHandler, LaunchingExternalUriSchemeEventHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler,
    NavigationStartingEventHandler, WebResourceResponseReceivedEventHandler, take_pwstr,
};
use windows::core::{HSTRING, Interface, PCWSTR, PWSTR, w};
use wry::{
    NewWindowResponse, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder,
    WebViewBuilderExtWindows, WebViewExtWindows, http::Response,
};

const APP_URL: &str = "http://everything.localhost/index.html";
const CHECK: &str = include_str!("../ui/reader.js");
const SCRIPT: &str = concat!(
    include_str!("../ui/reader.js"),
    "\n",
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
pub struct Reader {
    view: WebView,
    net: Rc<RefCell<crate::responses::Responses>>,
    starting: i64,
    completed: i64,
    download: i64,
    response: i64,
    revision: u32,
    pub page: Option<String>,
    pub in_flight: bool,
}

pub struct ReaderUpdate {
    pub epoch: u64,
    pub revision: u32,
    pub scan: Result<Option<Scan>, String>,
}

impl Drop for Reader {
    fn drop(&mut self) {
        // SAFETY: the owner and all event handlers live on the UI STA.
        unsafe {
            let web = self.view.webview();
            let _ = web.remove_NavigationStarting(self.starting);
            let _ = web.remove_NavigationCompleted(self.completed);
            if let Ok(extended) = web.cast::<ICoreWebView2_4>() {
                let _ = extended.remove_DownloadStarting(self.download);
            }
            if let Ok(extended) = web.cast::<ICoreWebView2_2>() {
                let _ = extended.remove_WebResourceResponseReceived(self.response);
            }
            let _ = web.Stop();
        }
    }
}

fn retain_response(
    args: &ICoreWebView2WebResourceResponseReceivedEventArgs,
    store: &RefCell<crate::responses::Responses>,
) -> windows::core::Result<()> {
    // SAFETY: COM owns these arguments only until this callback returns.
    // take_pwstr consumes each CoTaskMem allocation once.
    unsafe {
        let response = args.Response()?;
        let mut status = 0;
        response.StatusCode(&mut status)?;
        if !matches!(status, 200 | 206) {
            return Ok(());
        }
        let request = args.Request()?;
        let mut method = PWSTR::null();
        request.Method(&mut method)?;
        if take_pwstr(method) != "GET" {
            return Ok(());
        }
        let mut uri = PWSTR::null();
        request.Uri(&mut uri)?;
        let url = take_pwstr(uri);
        let headers = response.Headers()?;
        let header = |name: PCWSTR| {
            let mut value = PWSTR::null();
            let _ = headers.GetHeader(name, &mut value);
            if value.is_null() {
                String::new()
            } else {
                take_pwstr(value)
            }
        };
        let mime = header(w!("Content-Type"));
        let disposition = header(w!("Content-Disposition"));
        store.borrow_mut().observe(&url, &mime, &disposition);
    }
    Ok(())
}

impl Reader {
    pub fn accept(&mut self, update: &mut ReaderUpdate) -> bool {
        if update.revision != self.revision {
            return false;
        }
        self.in_flight = false;
        if let Ok(Some(scan)) = &mut update.scan {
            if self.page.as_ref().is_some_and(|url| *url != scan.url) {
                return false;
            }
            self.net.borrow().reconcile(scan);
            scan.revision = update.revision;
        }
        true
    }
    pub fn inspect(&mut self, epoch: u64, proxy: Proxy) -> Result<()> {
        if self.in_flight {
            return Ok(());
        }
        let url = self.view.url()?;
        if self.page.as_ref().is_some_and(|page| *page != url) {
            let _ = proxy.send_event(AppEvent::ReaderEnd(epoch));
            return Ok(());
        }
        self.in_flight = true;
        self.revision += 1;
        let revision = self.revision;
        let dirty = std::mem::take(&mut self.net.borrow_mut().dirty);
        // The common path evaluates only a small dirty flag check on a quiet page.
        let script = if dirty || self.page.is_none() {
            SCRIPT
        } else {
            CHECK
        };
        self.view
            .evaluate_script_with_callback(script, move |text| {
                if text == r#""changed""# {
                    let _ = proxy.send_event(AppEvent::ReaderEnd(epoch));
                    return;
                }
                if text == r#""changedDOM""# || text == r#""first""# {
                    let _ = proxy.send_event(AppEvent::ReaderDirty(epoch));
                    return;
                }
                let scan = if text == r#""idle""# {
                    Ok(None)
                } else if text.len() <= 16 * 1024 * 1024 {
                    serde_json::from_str::<Scan>(&text).map(Some).map_err(|_| {
                        "Não consegui ler esta página. Use a extensão do Firefox.".to_string()
                    })
                } else {
                    Err("Página muito grande. Tente pela aba do Firefox.".into())
                };
                let _ = proxy.send_event(AppEvent::ReaderUpdate(Box::new(ReaderUpdate {
                    epoch,
                    revision,
                    scan,
                })));
            })?;
        Ok(())
    }
    pub fn dirty(&mut self) {
        self.in_flight = false;
        self.net.borrow_mut().dirty = true;
    }
}

pub fn reader(window: &Window, url: &str, epoch: u64, proxy: Proxy) -> Result<Reader> {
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
        .build_as_child(window)?;
    restrict(&view, true)?;
    let net = Rc::new(RefCell::new(crate::responses::Responses::default()));
    let mut reader = Reader {
        view,
        net: net.clone(),
        starting: 0,
        completed: 0,
        download: 0,
        response: 0,
        revision: 0,
        page: None,
        in_flight: false,
    };
    let nav = Rc::new(std::cell::Cell::new(None));
    let entering = nav.clone();
    let on_change = proxy.clone();
    // SAFETY: all registration and removal occurs on the owning UI thread.
    unsafe {
        let web = reader.view.webview();
        web.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                // This view only inspects metadata. Always cancel before any
                // fallible property read, including for downloads from frames.
                args.SetCancel(true)?;
                args.SetHandled(true)?;
                let operation = args.DownloadOperation()?;
                let mut raw = PWSTR::null();
                operation.Uri(&mut raw)?;
                let uri = take_pwstr(raw);
                if *current.borrow() != uri {
                    return Ok(());
                }
                operation.MimeType(&mut raw)?;
                let mime = take_pwstr(raw);
                operation.ContentDisposition(&mut raw)?;
                let disposition = take_pwstr(raw);
                let result =
                    crate::responses::direct(&uri, &mime, &disposition).map_err(|e| e.to_string());
                let _ = on_file.send_event(AppEvent::Scan(epoch, result.map(Box::new)));
                Ok(())
            })),
            &mut reader.download,
        )?;
        web.cast::<ICoreWebView2_2>()?
            .add_WebResourceResponseReceived(
                &WebResourceResponseReceivedEventHandler::create(Box::new(move |_, args| {
                    if let Some(args) = args {
                        let _ = retain_response(&args, &net);
                    }
                    Ok(())
                })),
                &mut reader.response,
            )?;
        web.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut id = 0;
                    args.NavigationId(&mut id)?;
                    if entering.get().is_some_and(|prior| prior != id) {
                        args.SetCancel(true)?;
                        let _ = on_change.send_event(AppEvent::ReaderEnd(epoch));
                    } else {
                        entering.set(Some(id));
                    }
                }
                Ok(())
            })),
            &mut reader.starting,
        )?;
        web.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut id = 0;
                    args.NavigationId(&mut id)?;
                    if nav.get() != Some(id) {
                        return Ok(());
                    }
                    let mut ok = windows::core::BOOL::default();
                    args.IsSuccess(&mut ok)?;
                    let mut status = 0;
                    args.cast::<ICoreWebView2NavigationCompletedEventArgs2>()?
                        .HttpStatusCode(&mut status)?;
                    let _ = proxy.send_event(AppEvent::Loaded(epoch, ok.as_bool(), status));
                }
                Ok(())
            })),
            &mut reader.completed,
        )?;
    }
    reader.view.load_url(url)?;
    Ok(reader)
}

pub fn later(handle: &tokio::runtime::Handle, proxy: Proxy, ms: u64, event: AppEvent) {
    handle.spawn(async move {
        tokio::time::sleep(Duration::from_millis(ms)).await;
        let _ = proxy.send_event(event);
    });
}
