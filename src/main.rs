#![windows_subsystem = "windows"]

mod bridge;
mod discovery;
mod download;
mod media;
mod origin;
#[cfg(feature = "probe")]
#[path = "../tests/support/probe.rs"]
mod probe;
mod responses;
mod site_search;
mod video;
mod views;

use anyhow::{Context, Result, bail, ensure};
use bridge::Browser;
use media::Scan;
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    env, fs,
    io::Cursor,
    path::{Path, PathBuf},
    process::Command,
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    platform::windows::WindowExtWindows,
    window::{Icon, Window, WindowBuilder},
};
use tokio::runtime::Handle;
use windows::{
    Win32::{
        Foundation::HWND,
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
        UI::Shell::{
            FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
            SIGDN_FILESYSPATH,
        },
    },
    core::HSTRING,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
use wry::WebView;

type Proxy = EventLoopProxy<AppEvent>;
enum AppEvent {
    Ui(Value),
    Browser(Value),
    Connection(Option<Browser>),
    Reveal,
    Loaded(u64, bool, i32),
    Inspect(u64),
    ReaderUpdate(Box<views::ReaderUpdate>),
    ReaderDirty(u64),
    ReaderEnd(u64),
    Scan(u64, Result<Box<Scan>, String>),
    Download(String, download::Update),
    Formats(u64, video::Resolved),
    Versions(u64, usize, Vec<media::Media>),
    Extra(String, Vec<media::Media>),
    SiteProgress(String, site_search::Progress, Vec<media::Media>),
    RefreshQueue,
    #[cfg(feature = "probe")]
    Probe,
}

fn data_dir() -> PathBuf {
    #[cfg(feature = "probe")]
    {
        env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .join("de-integration")
    }
    #[cfg(not(feature = "probe"))]
    {
        dirs::data_local_dir()
            .expect("LOCALAPPDATA")
            .join("DownloadEverything")
    }
}

fn main() {
    if let Err(e) = start() {
        #[cfg(feature = "probe")]
        let _ = fs::write(data_dir().join("fatal.txt"), format!("{e:#}"));
        if env::args_os().len() == 1 && !cfg!(feature = "probe") {
            let message: Vec<u16> = format!("Não foi possível iniciar o aplicativo.\n\n{e:#}")
                .encode_utf16()
                .chain([0])
                .collect();
            let title: Vec<u16> = "Download Everything".encode_utf16().chain([0]).collect();
            // SAFETY: both buffers are NUL-terminated and remain alive throughout the dialog.
            unsafe {
                MessageBoxW(
                    std::ptr::null_mut(),
                    message.as_ptr(),
                    title.as_ptr(),
                    MB_ICONERROR,
                );
            }
        }
        std::process::exit(1);
    }
}
fn start() -> Result<()> {
    let args: Vec<_> = env::args_os().collect();
    if bridge::called_by_firefox(&args) {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let _ = rt.block_on(bridge::host());
        return Ok(());
    }
    if let Some(arg) = args.get(1) {
        match arg.to_str() {
            Some("--register") => return bridge::register(true),
            Some("--unregister") => return bridge::register(false),
            Some("--extract-extension") => return bridge::unpack(),
            _ => bail!("Argumento desconhecido."),
        }
    }
    fs::create_dir_all(data_dir())?;
    let events = EventLoopBuilder::<AppEvent>::with_user_event().build();
    let proxy = events.create_proxy();
    if !bridge::single_instance(proxy.clone())? {
        return Ok(());
    }
    let mut startup_error = None;
    let integration = if bridge::opted_out() {
        bridge::unpack()
    } else {
        bridge::register(true)
    };
    if let Err(e) = integration {
        startup_error = Some(format!("Falha ao registrar o conector. {e}"));
    }
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(3)
        .enable_all()
        .build()?;
    let rt = runtime.handle().clone();
    let directory = ico::IconDir::read(Cursor::new(include_bytes!("../assets/icon.ico")))?;
    let icon = directory.entries().last().unwrap().decode()?;
    let icon = Icon::from_rgba(icon.rgba_data().to_vec(), icon.width(), icon.height())?;
    let builder = WindowBuilder::new()
        .with_title(concat!("Download Everything · ", env!("CARGO_PKG_VERSION")))
        .with_window_icon(Some(icon))
        .with_visible(false)
        .with_inner_size(LogicalSize::new(1190., 755.))
        .with_min_inner_size(LogicalSize::new(836., 525.));
    #[cfg(feature = "probe")]
    use tao::platform::windows::WindowBuilderExtWindows;
    #[cfg(feature = "probe")]
    let builder = builder
        .with_position(tao::dpi::LogicalPosition::new(-4000., 50.))
        .with_skip_taskbar(true);
    let window = builder.build(&events)?;
    if let Some(screen) = window.current_monitor() {
        let size = screen.size().to_logical::<f64>(window.scale_factor());
        if size.width < 1200. || size.height < 835. {
            window.set_inner_size(LogicalSize::new(
                1190f64.min(size.width - 32.),
                755f64.min(size.height - 90.),
            ));
        }
    }
    let panel = views::panel(&window, proxy.clone())
        .context("Confira a instalação do Microsoft Edge WebView2 Runtime.")?;
    let queue = download::Queue::new(rt.clone(), proxy.clone())?;
    let folder = fs::read_to_string(data_dir().join("destino.txt"))
        .ok()
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| {
            dirs::download_dir()
                .unwrap_or_else(data_dir)
                .join("Download Everything")
        });
    let mut app = Manager {
        panel,
        reader: None,
        window,
        rt,
        proxy: proxy.clone(),
        folder,
        queue,
        firefox: None,
        firefox_version: String::new(),
        ready: false,
        pending: Vec::new(),
        epoch: 0,
        gallery: None,
        selection: String::new(),
        first: true,
        following: false,
        playback: None,
        refresh_pending: false,
        requested: String::new(),
        lookup: None,
        matcher: None,
        extra: None,
        resolver: None,
        video_epoch: 0,
        video_message: String::new(),
    };
    #[cfg(feature = "probe")]
    {
        app.folder = data_dir().join("downloads");
    }
    if let Some(msg) = startup_error {
        app.error(msg);
    }
    runtime.spawn(bridge::serve(proxy));
    events.run(move |event,_,control|{
        *control=ControlFlow::Wait;
        match event {
            Event::WindowEvent{event:WindowEvent::CloseRequested,..}=>{
                if app.queue.busy() {
                    app.window.set_minimized(true);
                    app.post(json!({"type":"note","message":"O app foi minimizado para manter a fila. Conclua ou cancele os downloads locais antes de sair."}));
                } else {*control=ControlFlow::Exit;}
            }
            Event::UserEvent(e)=>{
                if let Err(err)=app.event(e) {app.error(err.to_string());}
            }
            _=>{}
        }
    })
}

struct Manager {
    panel: WebView,
    reader: Option<views::Reader>,
    window: Window,
    rt: Handle,
    proxy: Proxy,
    folder: PathBuf,
    queue: download::Queue,
    firefox: Option<Browser>,
    firefox_version: String,
    ready: bool,
    pending: Vec<Value>,
    epoch: u64,
    gallery: Option<Scan>,
    selection: String,
    first: bool,
    following: bool,
    playback: Option<String>,
    refresh_pending: bool,
    requested: String,
    lookup: Option<usize>,
    matcher: Option<tokio::task::JoinHandle<()>>,
    extra: Option<(String, tokio::task::JoinHandle<()>)>,
    resolver: Option<tokio::task::JoinHandle<()>>,
    video_epoch: u64,
    video_message: String,
}

impl Manager {
    fn post(&mut self, msg: Value) {
        if self.ready {
            let _ = views::post(&self.panel, &msg);
        } else {
            self.pending.push(msg);
        }
    }
    fn error(&mut self, text: String) {
        self.post(json!({"type":"error","message":text}));
    }
    fn settings(&mut self) {
        self.post(json!({"type":"settings","enabled":bridge::registered(),"connected":self.firefox.is_some(),
            "version":env!("CARGO_PKG_VERSION"), "firefoxVersion":self.firefox_version,
            "following":self.following,"folder":self.folder,"extensionPath":bridge::extension()}));
    }
    fn show_queue(&mut self) {
        // Coalesce updates from simultaneous downloads into one UI frame.
        if self.ready && !self.refresh_pending {
            self.refresh_pending = true;
            views::later(&self.rt, self.proxy.clone(), 95, AppEvent::RefreshQueue);
        }
    }
    fn reveal(&self) {
        if !cfg!(feature = "probe") {
            self.window.set_visible(true);
            if self.window.is_minimized() {
                self.window.set_minimized(false);
            }
            self.window.set_focus();
        }
    }
    fn send(&self, data: Value) -> Result<()> {
        let err = "O Firefox está desconectado. Use a extensão na aba e tente de novo.";
        self.firefox
            .as_ref()
            .context(err)?
            .send(data)
            .map_err(|_| anyhow::anyhow!(err))
    }
    fn finish_reader(&mut self) {
        if self.reader.as_ref().is_some_and(|r| r.page.is_some()) {
            self.epoch += 1;
            self.reader.take();
            self.post(json!({"type":"readerEnd","selectionId":self.selection}));
        }
    }
    fn stop_scan(&mut self) {
        self.finish_reader();
        self.epoch += 1;
        self.lookup = None;
        let matching = self.matcher.take();
        if let Some(task) = matching.as_ref() {
            task.abort();
        }
        if self.reader.take().is_some() || matching.is_some() {
            self.post(json!({"type":"loading","active":false}));
        }
    }
    fn cancel_video(&mut self) {
        self.video_epoch += 1;
        if let Some(task) = self.resolver.take() {
            task.abort();
        }
        self.video_message.clear();
    }
    fn cancel_extra(&mut self) {
        if let Some((_, worker)) = self.extra.take() {
            worker.abort();
            self.post(json!({"type":"expanding","active":false,"selectionId":self.selection}));
        }
    }
    fn more(&mut self, msg: &Value) -> Result<()> {
        ensure!(
            msg["selectionId"] == self.selection,
            "A página mudou. Tente a busca novamente."
        );
        if self.extra.is_some() {
            return Ok(());
        }
        let scan = self
            .gallery
            .as_ref()
            .context("Analise uma página primeiro.")?;
        let scope = msg
            .get("scope")
            .map(|value| serde_json::from_value::<site_search::SearchScope>(value.clone()))
            .transpose()?;
        if let Some(request) = &scope {
            request.validate(scan)?;
        } else {
            ensure!(
                discovery::eligible(scan),
                "Busca ampliada indisponível para esta página."
            );
        }
        ensure!(
            scan.items.len() < 4000,
            "A galeria chegou ao limite de arquivos."
        );
        let page = scan.url.clone();
        let include_player =
            !scan.items.iter().any(|f| !f.format.is_empty()) && self.resolver.is_none();
        self.finish_reader();
        // Keep the user's requested page stable while the public probes run.
        self.stop_playback();
        self.stop_following();
        let id = uuid::Uuid::new_v4().to_string();
        let proxy = self.proxy.clone();
        let tag = id.clone();
        let site = scope.is_some();
        let worker = self.rt.spawn(async move {
            if let Some(scope) = scope {
                site_search::run(scope, |state, items| {
                    let _ = proxy.send_event(AppEvent::SiteProgress(tag.clone(), state, items));
                })
                .await;
            } else {
                let found = discovery::search(page, include_player).await;
                let _ = proxy.send_event(AppEvent::Extra(tag, found));
            }
        });
        self.extra = Some((id, worker));
        self.post(
            json!({"type":"expanding","active":true,"selectionId":self.selection,"site":site}),
        );
        Ok(())
    }
    fn display(&mut self, mut scan: Scan, browser: bool, automatic: bool) -> Result<()> {
        self.cancel_extra();
        let reading = !browser && scan.revision > 0 && self.reader.is_some();
        if !reading {
            self.stop_scan();
        }
        if !browser {
            scan.scan_id = None;
        }
        scan.clean()?;
        if browser {
            ensure!(
                scan.scan_id.is_some(),
                "Faça uma nova análise pelo Firefox."
            );
            if !automatic {
                self.reveal();
            }
        }
        let prior = self
            .gallery
            .as_ref()
            .filter(|old| automatic && (browser || reading) && old.same_document(&scan));
        if let Some(old) = prior {
            scan.inherit_restrictions(old);
            if reading {
                discovery::preserve_images(old, &mut scan);
            }
        }
        let continuing = prior.is_some();
        let targets = video::sources(&scan);
        let reuse = continuing
            && !targets.is_empty()
            && prior.is_some_and(|old| targets == video::sources(old));
        if reuse {
            let prior = self.gallery.as_ref().unwrap();
            for p in &mut scan.players {
                if let Some(old) = prior
                    .players
                    .iter()
                    .find(|old| old.id == p.id && old.sources == p.sources)
                {
                    p.outcome.clone_from(&old.outcome);
                }
            }
            scan.items.extend(
                prior
                    .items
                    .iter()
                    .filter(|item| !item.format.is_empty())
                    .cloned(),
            );
        } else {
            self.cancel_video();
            if !targets.is_empty() {
                let epoch = self.video_epoch;
                let proxy = self.proxy.clone();
                self.resolver = Some(self.rt.spawn(async move {
                    video::resolve(targets, |result| {
                        let _ = proxy.send_event(AppEvent::Formats(epoch, result));
                    })
                    .await;
                }));
            } else {
                self.video_message = video::notice(&scan).into();
            }
        }
        let updating = self.playback.is_some() && scan.scan_id == self.playback && continuing;
        let previous = (updating || reading && continuing).then(|| self.selection.clone());
        if !updating {
            self.stop_playback();
        }
        if !reading || !continuing {
            self.selection = uuid::Uuid::new_v4().to_string();
        }
        self.post(json!({"type":"gallery","url":scan.url,"title":scan.title,"browser":browser,"selectionId":self.selection,
            "previousSelection":previous,"continuing":continuing,"revision":scan.revision,"readerActive":reading,"login":scan.login,"automatic":automatic,"items":scan.items,"blocked":scan.blocked,"limited":scan.limited,"limits":scan.limits,
            "actions":scan.actions,"context":scan.context,"hotmart":scan.hotmart,"protectedMedia":scan.protected_media,"players":scan.players,"lessonPanel":scan.lesson_panel,
            "canExpand":discovery::eligible(&scan),"sitePreview":site_search::preview(&scan),
            "searching":self.resolver.is_some(),"videoMessage":self.video_message}));
        if !browser {
            self.forget_firefox_scan();
        }
        self.gallery = Some(scan);
        Ok(())
    }
    fn analyze(&mut self, s: &str) -> Result<()> {
        let url = media::normalize(s)?;
        self.stop_playback();
        self.cancel_extra();
        self.stop_following();
        self.stop_scan();
        self.requested = url.clone();
        if media::web_url(&url).is_some_and(|u| {
            u.path().to_lowercase().ends_with(".m3u8") || u.path().to_lowercase().ends_with(".mpd")
        }) {
            return self.display(
                Scan {
                    url,
                    ..Default::default()
                },
                false,
                false,
            );
        }
        self.post(json!({"type":"loading","active":true}));
        match views::reader(&self.window, &url, self.epoch, self.proxy.clone()) {
            Ok(reader) => self.reader = Some(reader),
            Err(e) => {
                self.post(json!({"type":"loading","active":false}));
                bail!("Falha ao carregar a página. {e}");
            }
        }
        views::later(
            &self.rt,
            self.proxy.clone(),
            25000,
            AppEvent::Scan(
                self.epoch,
                Err("A página demorou para responder. Tente pela aba do Firefox.".into()),
            ),
        );
        Ok(())
    }
    fn origin(&mut self, msg: &Value) -> Result<()> {
        ensure!(msg["selectionId"] == self.selection, "Atualize a seleção.");
        let index = msg["index"].as_u64().context("Imagem inválida.")? as usize;
        let scan = self.gallery.as_ref().context("Selecione uma foto.")?;
        ensure!(!scan.expired, "Analise a aba novamente.");
        let img = scan.items.get(index).context("Foto indisponível.")?;
        let url = scan
            .items
            .iter()
            .find(|f| f.kind == "image" && f.family == img.family && !f.origin.is_empty())
            .context("A página não indicou a origem da foto.")?
            .origin
            .clone();
        ensure!(
            !video::standalone(&url) && url != scan.url,
            "Nenhuma outra página para consultar."
        );
        self.analyze(&url)?;
        self.lookup = Some(index);
        Ok(())
    }
    fn compare(&mut self, id: u64, index: usize, mut data: Scan) -> Result<()> {
        if data.clean().is_err() {
            self.stop_scan();
            bail!("Não consegui ler a página de origem.");
        }
        self.reader.take();
        let scan = self.gallery.as_ref().context("Nenhuma foto selecionada.")?;
        let image = &scan.items[index];
        let mut known = vec![image.url.clone()];
        known.extend(
            scan.items
                .iter()
                .filter(|f| f.kind == "image" && f.family == image.family && f.url != image.url)
                .map(|f| f.url.clone()),
        );
        let proxy = self.proxy.clone();
        self.matcher = Some(self.rt.spawn(async move {
            let matches = origin::find(known, data.items).await;
            let _ = proxy.send_event(AppEvent::Versions(id, index, matches));
        }));
        Ok(())
    }
    fn merge_versions(&mut self, index: usize, files: Vec<media::Media>) -> Result<()> {
        self.stop_scan();
        let scan = self.gallery.as_mut().context("Nenhuma foto selecionada.")?;
        let image = scan.items[index].clone();
        let before = scan.items.len();
        for mut file in files {
            if let Some(existing) = scan.items.iter_mut().find(|f| f.url == file.url) {
                if existing.kind == "image"
                    && existing.family == image.family
                    && file.width >= existing.width
                {
                    existing.width = file.width;
                    existing.height = file.height;
                }
            } else if scan.items.len() < 4000 && !file.url.starts_with("data:") {
                file.local = true;
                file.family = image.family.clone();
                file.focus = image.focus;
                file.label = image.label.clone();
                file.source = "Site de origem".into();
                scan.items.push(file);
            }
        }
        let msg = json!({"type":"versions","selectionId":self.selection,"items":scan.items,"index":index,
            "added":scan.items.len()-before});
        self.post(msg);
        Ok(())
    }
    fn add(&mut self, msg: &Value) -> Result<()> {
        ensure!(
            msg["selectionId"] == self.selection,
            "Selecione os arquivos novamente."
        );
        let scan = self
            .gallery
            .as_ref()
            .context("Analise uma página primeiro.")?;
        ensure!(
            !scan.expired
                && msg["revision"].as_u64().unwrap_or_default() == u64::from(scan.revision),
            "A página mudou. Atualize a análise antes de baixar."
        );
        let mut dedup = HashSet::new();
        let files: Vec<_> = msg["indexes"]
            .as_array()
            .context("Seleção vazia.")?
            .iter()
            .filter_map(Value::as_u64)
            .filter(|i| dedup.insert(*i))
            .filter_map(|i| scan.items.get(i as usize))
            .cloned()
            .collect();
        ensure!(!files.is_empty(), "Selecione um arquivo.");
        let (local, remote): (Vec<_>, Vec<_>) = files.into_iter().partition(|f| {
            scan.scan_id.is_none() || f.local || !f.format.is_empty() || f.url.starts_with("data:")
        });
        if !remote.is_empty() {
            self.send(json!({"cmd":"download","scanId":scan.scan_id,"revision":scan.revision,"indexes":remote.iter().map(|f|f.index).collect::<Vec<_>>()}))?;
        }
        let lesson = remote.iter().any(|f| f.button);
        if !local.is_empty() {
            self.queue.add(local, &self.folder)?;
        }
        self.post(json!({"type":"accepted","selectionId":self.selection,
            "indexes":msg["indexes"],"lesson":lesson,"browser":!remote.is_empty()}));
        self.show_queue();
        Ok(())
    }
    fn browser(&mut self, msg: Value) -> Result<()> {
        if self.firefox.is_none() {
            return Ok(());
        }
        match msg["type"].as_str().unwrap_or("") {
            "startingLesson" => {
                self.reveal();
                self.post(json!({"type":"note","message":"Procurando os materiais da aula…"}));
            }
            "lateMaterials" => {
                let offset = msg["offset"]
                    .as_u64()
                    .context("Índice de materiais ausente.")? as usize;
                if let Some(scan) = self.gallery.as_mut()
                    && scan.append_materials(serde_json::from_value(msg)?, offset)?
                {
                    let result = json!({"type":"lateMaterials","selectionId":self.selection,
                        "lessonPanel":scan.lesson_panel,"items":scan.items});
                    self.post(result);
                }
            }
            "expired" => {
                if self.gallery.as_ref().is_some_and(|s| {
                    s.scan_id.is_some() && s.scan_id.as_deref() == msg["scanId"].as_str()
                }) {
                    self.expire_gallery();
                }
            }
            "playbackStatus" => {
                if self.playback.is_some() && msg["scanId"].as_str() == self.playback.as_deref() {
                    let state = msg["state"].as_str().unwrap_or("stopped");
                    if state == "changed" {
                        self.expire_gallery();
                        return Ok(());
                    }
                    if !matches!(state, "permission" | "watching") {
                        self.playback = None;
                    }
                    self.post(
                        json!({"type":"playbackStatus","state":state,"selectionId":self.selection}),
                    );
                }
            }
            "playbackUpdate" => {
                let next: Scan = serde_json::from_value(msg)?;
                if self.playback.is_some()
                    && self.playback == next.scan_id
                    && self
                        .gallery
                        .as_ref()
                        .is_some_and(|prev| prev.accepts_update(&next))
                {
                    self.display(next, true, true)?;
                }
            }
            "scan" => {
                let automatic = msg["automatic"] == true;
                if !automatic || self.following {
                    self.display(serde_json::from_value(msg)?, true, automatic)?;
                }
            }
            "follow" => {
                if let Some(version) = msg["version"].as_str() {
                    self.firefox_version = version
                        .chars()
                        .filter(|c| c.is_ascii_digit() || *c == '.')
                        .take(30)
                        .collect();
                }
                self.following = msg["active"] == true;
                self.settings();
            }
            "error" => {
                if self.playback.is_some() && msg["playback"] == true {
                    self.stop_playback();
                }
                self.reveal();
                self.error(
                    msg["message"]
                        .as_str()
                        .unwrap_or("Falha no Firefox.")
                        .into(),
                );
            }
            "erase" | "transfer" => {
                self.queue.browser(&msg)?;
                if self.first && msg["first"] == true {
                    self.first = false;
                    if self.gallery.is_none() && self.reader.is_none() {
                        self.post(json!({"type":"open","page":"downloads"}));
                    }
                }
                self.show_queue();
            }
            _ => {}
        }
        Ok(())
    }
    fn expire_gallery(&mut self) {
        let Some(scan) = self.gallery.as_mut() else {
            return;
        };
        if scan.expired || scan.scan_id.is_none() {
            return;
        }
        scan.expired = true;
        self.playback = None;
        self.cancel_video();
        self.cancel_extra();
        if self.lookup.is_some() || self.matcher.is_some() {
            self.stop_scan();
        }
        self.post(json!({"type":"playbackStatus","state":"changed","selectionId":self.selection}));
    }
    fn forget_firefox_scan(&self) {
        if self.firefox_version != env!("CARGO_PKG_VERSION") {
            return;
        }
        if let Some(id) = self.gallery.as_ref().and_then(|scan| scan.scan_id.as_ref()) {
            let _ = self.send(json!({"cmd":"forget", "scanId":id}));
        }
    }
    fn stop_playback(&mut self) {
        if let Some(id) = self.playback.take() {
            let _ = self.send(json!({"cmd":"observePlayback","active":false,"scanId":id}));
            self.post(
                json!({"type":"playbackStatus","state":"stopped","selectionId":self.selection}),
            );
        }
    }
    fn stop_following(&mut self) {
        if self.following {
            self.following = false;
            let _ = self.send(json!({"cmd":"follow","active":false}));
            self.settings();
        }
    }
    fn ui(&mut self, msg: Value) -> Result<()> {
        let command = msg["cmd"].as_str().unwrap_or("");
        match command {
            "ready" => {
                self.ready = true;
                self.settings();
                self.show_queue();
                for data in std::mem::take(&mut self.pending) {
                    self.post(data);
                }
                self.reveal();
                #[cfg(feature = "probe")]
                views::later(&self.rt, self.proxy.clone(), 300, AppEvent::Probe);
            }
            #[cfg(feature = "probe")]
            "probe" => probe::step(self, &msg)?,
            "follow" => {
                if msg["active"] == true {
                    self.send(json!({"cmd":"follow","active":true}))?;
                    self.post(json!({"type":"note","message":"Confirme a leitura automática na aba que abriu no Firefox."}));
                } else {
                    self.stop_following();
                }
            }
            "analyze" => self.analyze(msg["url"].as_str().unwrap_or(""))?,
            "theme" => {
                use tao::window::Theme;
                self.window.set_theme(match msg["tone"].as_str() {
                    Some("light") => Some(Theme::Light),
                    Some("dark") => Some(Theme::Dark),
                    _ => None,
                });
            }
            "scanActive" => {
                ensure!(
                    self.firefox_version == env!("CARGO_PKG_VERSION"),
                    "Use Alt + Shift + D na página do Firefox ou recarregue a extensão."
                );
                self.send(json!({"cmd":"scanActive"}))?;
            }
            "showAction" => {
                let scan = self.gallery.as_ref().context("Abra a página no Firefox.")?;
                let index = msg["index"].as_u64().context("Ação inválida.")? as usize;
                ensure!(
                    msg["selectionId"] == self.selection
                        && msg["revision"] == scan.revision
                        && !scan.expired
                        && scan.scan_id.is_some()
                        && index < scan.actions.len(),
                    "O botão não pertence à análise atual."
                );
                self.send(json!({"cmd":"showAction","scanId":scan.scan_id,"revision":scan.revision,"index":index}))?;
            }
            "observePlayback" => {
                ensure!(
                    msg["selectionId"] == self.selection,
                    "A página mudou. Atualize a análise."
                );
                if msg["active"] == true {
                    ensure!(
                        !self.following && self.firefox_version == env!("CARGO_PKG_VERSION"),
                        "Atualize a extensão ou pare de acompanhar a aba."
                    );
                    let id = self
                        .gallery
                        .as_ref()
                        .filter(|s| !s.expired)
                        .and_then(|s| s.scan_id.clone())
                        .context("Use a extensão do Firefox.")?;
                    self.send(json!({"cmd":"observePlayback","active":true,"scanId":id}))?;
                    self.playback = Some(id);
                } else {
                    self.stop_playback();
                }
            }
            "retryLesson" => {
                let scan = self.gallery.as_ref().context("Abra a aula no Firefox.")?;
                ensure!(
                    msg["selectionId"] == self.selection
                        && !scan.expired
                        && scan.lesson_panel.is_some()
                        && scan.scan_id.is_some(),
                    "A análise mudou. Use Alt + Shift + D na aula."
                );
                self.send(json!({"cmd":"retryLesson","scanId":scan.scan_id}))?;
            }
            "expand" => self.more(&msg)?,
            "stopExpand" if msg["selectionId"] == self.selection => self.cancel_extra(),
            "stop" => self.stop_scan(),
            "finishReader" if msg["selectionId"] == self.selection => self.finish_reader(),
            "clearGallery" => {
                self.forget_firefox_scan();
                self.stop_playback();
                self.stop_following();
                self.stop_scan();
                self.cancel_video();
                self.cancel_extra();
                self.gallery = None;
                self.selection.clear();
            }
            "origin" => self.origin(&msg)?,
            "download" => self.add(&msg)?,
            "pause" | "resume" | "cancel" | "show" => {
                let id = msg["id"].as_str().unwrap_or("");
                let job = self.queue.get(id).context("Download indisponível.")?;
                if job.source == "firefox" {
                    self.send(json!({"cmd":command,"id":id}))?;
                } else if command == "show" {
                    explore(job.path.as_deref().context("Arquivo indisponível.")?, true)?;
                } else {
                    self.queue.control(id, command);
                    self.show_queue();
                }
            }
            "clear" => {
                self.queue.clear()?;
                self.show_queue();
            }
            "folder" => {
                fs::create_dir_all(&self.folder)?;
                explore(&self.folder, false)?;
            }
            "zip" => explore(&bridge::extension(), true)?,
            "diagnostic" | "copyDiagnostic" => {
                ensure!(msg["selectionId"] == self.selection, "A análise mudou.");
                let scan = self
                    .gallery
                    .as_ref()
                    .context("Analise uma página primeiro.")?;
                let focus = msg["player"].as_str();
                ensure!(
                    focus.is_none_or(|id| scan.players.iter().any(|p| p.id == id)),
                    "O vídeo mudou. Atualize a análise."
                );
                let report = scan.diagnostic(&self.firefox_version, focus);
                if command == "copyDiagnostic" {
                    copy(&report)?;
                    self.post(json!({"type":"note","message":"Diagnóstico copiado."}));
                } else {
                    self.post(
                        json!({"type":"diagnostic","selectionId":self.selection,"report":report,"player":focus}),
                    );
                }
            }
            "copyDebug" => copy("about:debugging#/runtime/this-firefox")?,
            "copyZip" => copy(&bridge::extension().to_string_lossy())?,
            "copyLibrary" => copy("https://play.hotmart.com/library")?,
            "choose" => {
                if let Some(folder) = pick(&self.window)? {
                    fs::write(
                        data_dir().join("destino.txt"),
                        folder.to_string_lossy().as_bytes(),
                    )?;
                    self.folder = folder;
                    self.settings();
                }
            }
            "integration" => {
                let enable = msg["enabled"].as_bool().context("Opção inválida.")?;
                bridge::register(enable)?;
                if !enable {
                    self.stop_following();
                    self.expire_gallery();
                    let _ = self.send(json!({"cmd":"off"}));
                    self.firefox = None;
                    self.queue.offline();
                    self.show_queue();
                }
                self.settings();
            }
            _ => {}
        }
        Ok(())
    }
    fn reader_update(&mut self, mut update: views::ReaderUpdate) -> Result<()> {
        let id = update.epoch;
        let Some(reader) = self.reader.as_mut() else {
            return Ok(());
        };
        if !reader.accept(&mut update) {
            self.finish_reader();
            return Ok(());
        }
        let automatic = reader.page.is_some();
        match update.scan {
            Ok(Some(mut scan)) => {
                if let Some(index) = self.lookup {
                    return self.compare(id, index, scan);
                }
                if video::standalone(&self.requested) && !video::standalone(&scan.url) {
                    scan.streams.insert(0, self.requested.clone());
                }
                let done = scan.login;
                let url = scan.url.clone();
                if let Err(err) = self.display(scan, false, automatic) {
                    self.stop_scan();
                    return Err(err);
                }
                if let Some(reader) = &mut self.reader {
                    reader.page = Some(url);
                }
                if done {
                    self.finish_reader();
                    return Ok(());
                }
            }
            Ok(None) => {}
            Err(_) if automatic => {
                self.finish_reader();
                return Ok(());
            }
            Err(err) => return self.event(AppEvent::Scan(id, Err(err))),
        }
        views::later(&self.rt, self.proxy.clone(), 500, AppEvent::Inspect(id));
        Ok(())
    }

    fn event(&mut self, event: AppEvent) -> Result<()> {
        match event {
            AppEvent::Ui(m) => self.ui(m)?,
            AppEvent::Browser(m) => self.browser(m)?,
            AppEvent::Connection(out) => {
                self.firefox_version.clear();
                self.firefox = out;
                if self.firefox.is_none() {
                    self.expire_gallery();
                    self.following = false;
                    self.queue.offline();
                    self.show_queue();
                }
                self.settings();
            }
            AppEvent::Reveal => self.reveal(),
            AppEvent::RefreshQueue => {
                self.refresh_pending = false;
                self.post(self.queue.snapshot());
            }
            AppEvent::Loaded(id, ok, status) if id == self.epoch => {
                if !ok || status >= 400 {
                    let message = if status >= 400 {
                        format!("O site respondeu HTTP {status}. Tente a aba do Firefox.")
                    } else {
                        "Não foi possível abrir o link. Tente pela aba no Firefox.".into()
                    };
                    // DownloadStarting may arrive just after a cancelled navigation.
                    views::later(
                        &self.rt,
                        self.proxy.clone(),
                        650,
                        AppEvent::Scan(id, Err(message)),
                    );
                } else {
                    let delay = if self.lookup.is_some() { 1450 } else { 550 };
                    views::later(&self.rt, self.proxy.clone(), delay, AppEvent::Inspect(id));
                    views::later(&self.rt, self.proxy.clone(), 8000, AppEvent::ReaderEnd(id));
                }
            }
            AppEvent::Inspect(id) | AppEvent::ReaderDirty(id) if id == self.epoch => {
                if let Some(reader) = &mut self.reader {
                    if matches!(event, AppEvent::ReaderDirty(_)) {
                        reader.dirty();
                    }
                    if let Err(err) = reader.inspect(id, self.proxy.clone()) {
                        self.stop_scan();
                        return Err(err);
                    }
                }
            }
            AppEvent::ReaderUpdate(update) if update.epoch == self.epoch => {
                self.reader_update(*update)?
            }
            AppEvent::ReaderEnd(id) if id == self.epoch && self.reader.is_some() => {
                if self.reader.as_ref().is_some_and(|r| r.page.is_some()) {
                    self.finish_reader();
                } else {
                    self.event(AppEvent::Scan(
                        id,
                        Err(
                            "A página mudou antes de concluir a leitura. Use a aba do Firefox."
                                .into(),
                        ),
                    ))?;
                }
            }
            AppEvent::Scan(id, result) if id == self.epoch && self.reader.is_some() => match result
            {
                Ok(data) if self.lookup.is_some() => {
                    self.compare(id, self.lookup.unwrap(), *data)?
                }
                Ok(mut data) => {
                    if video::standalone(&self.requested) && !video::standalone(&data.url) {
                        data.streams.insert(0, self.requested.clone());
                    }
                    self.display(*data, false, false)?;
                }
                Err(_) if video::standalone(&self.requested) => self.display(
                    Scan {
                        url: self.requested.clone(),
                        ..Default::default()
                    },
                    false,
                    false,
                )?,
                Err(text) => {
                    self.stop_scan();
                    self.error(text);
                }
            },
            AppEvent::Versions(id, index, files) if id == self.epoch => {
                self.merge_versions(index, files)?
            }
            AppEvent::SiteProgress(id, mut progress, mut files)
                if self.extra.as_ref().is_some_and(|(tag, _)| tag == &id) =>
            {
                if let Some(scan) = self.gallery.as_mut() {
                    let start = scan.items.len();
                    // Send only the newly appended rows. Existing selections and Firefox
                    // download indices remain valid even if a player finishes in parallel.
                    let known: HashSet<_> = scan
                        .items
                        .iter()
                        .filter(|f| f.format.is_empty())
                        .map(|f| f.url.as_str())
                        .collect();
                    files.retain(|f| !known.contains(f.url.as_str()));
                    if start + files.len() > 4000 {
                        progress.limited = true;
                        files.truncate(4000usize.saturating_sub(start));
                    }
                    scan.items.extend(files);
                    let done = progress.limited || progress.visited == progress.total;
                    let update = json!({"type":"siteProgress","selectionId":self.selection,"progress":progress,
                        "done":done,"items":&scan.items[start..]});
                    if done && let Some((_, worker)) = self.extra.take() {
                        worker.abort();
                    }
                    self.post(update);
                }
            }
            AppEvent::Extra(id, files)
                if self.extra.as_ref().is_some_and(|(tag, _)| tag == &id) =>
            {
                self.extra.take();
                if let Some(scan) = self.gallery.as_mut() {
                    let (added, updated) = discovery::merge(&mut scan.items, files);
                    let result = json!({"type":"extra","selectionId":self.selection,"items":scan.items,
                        "added":added,"updated":updated});
                    self.post(result);
                }
            }
            AppEvent::Formats(epoch, result) if epoch == self.video_epoch => {
                if !result.pending {
                    self.resolver = None;
                }
                let retract = result.outcome.restricts();
                if retract {
                    self.cancel_extra();
                    if self.lookup.is_some() || self.matcher.is_some() {
                        self.stop_scan();
                    }
                }
                if let Some(scan) = self.gallery.as_mut() {
                    let start = scan.items.len();
                    if result.player_id.is_empty()
                        && result.outcome != video::ResolveOutcome::Ready
                        && scan.unbound_restriction.is_empty()
                    {
                        self.video_message = result.outcome.message().into();
                    }
                    let pending = result.pending;
                    result.apply(scan);
                    // Deleting rows shifts local indexes. Invalidate all clicks
                    // issued against the previous snapshot before replacing it.
                    let old_id = retract.then(|| {
                        std::mem::replace(&mut self.selection, uuid::Uuid::new_v4().to_string())
                    });
                    let msg = json!({"type":"formats","selectionId":old_id.as_ref().unwrap_or(&self.selection),
                        "replaceWith":old_id.as_ref().map(|_|&self.selection),"protectedMedia":scan.protected_media,
                        "items":&scan.items[if retract {0} else {start}..],
                        "players":scan.players,"message":self.video_message,"searching":pending});
                    self.post(msg);
                }
            }
            AppEvent::Download(id, update) => {
                self.queue.update(&id, update)?;
                self.show_queue();
            }
            #[cfg(feature = "probe")]
            AppEvent::Probe => probe::tick(self)?,
            _ => {}
        }
        Ok(())
    }
}
fn copy(text: &str) -> Result<()> {
    clipboard_win::set_clipboard_string(text)
        .map_err(|_| anyhow::anyhow!("Não foi possível copiar para a área de transferência."))
}
fn explore(path: &Path, select: bool) -> Result<()> {
    ensure!(
        path.is_absolute() && path.exists(),
        "O arquivo ou pasta foi movido."
    );
    let exe = PathBuf::from(env::var_os("SystemRoot").context("Windows não encontrado.")?)
        .join("explorer.exe");
    let mut command = Command::new(exe);
    if select {
        command.arg("/select,");
    }
    command.arg(path).spawn()?;
    Ok(())
}
fn pick(window: &Window) -> Result<Option<PathBuf>> {
    // SAFETY: the owning window is alive on the current COM thread. GetDisplayName
    // returns a CoTaskMem-allocated string, released by take_pwstr.
    unsafe {
        let picker: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        picker.SetOptions(picker.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
        picker.SetTitle(&HSTRING::from("Destino dos downloads por link"))?;
        if picker.Show(Some(HWND(window.hwnd() as _))).is_err() {
            return Ok(None);
        }
        let path = picker.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        Ok(Some(webview2_com::take_pwstr(path).into()))
    }
}
