//! Resolve a page to explicit audio/video choices, keeping temporary stream URLs out of the UI.
use crate::media::{Media, Scan, safe_name, web_url};
use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    env, fs, io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::{Child, Command},
    time::timeout,
};
use windows_sys::Win32::System::{
    JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    },
    Threading::CREATE_NO_WINDOW,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    url: String,
    provider: &'static str,
    player_id: String,
    full: bool,
}

fn canonical(input: &str, stream: bool) -> Option<Source> {
    let mut u = web_url(input)?;
    let h = u.domain().unwrap_or_default();
    let site = |d: &str| h == d || h.strip_suffix(d).is_some_and(|s| s.ends_with('.'));
    let path = u.path().trim_matches('/');
    if site("youtube.com") || site("youtube-nocookie.com") || site("youtu.be") {
        let id = if site("youtu.be") {
            path.split('/').next()?.to_owned()
        } else if path == "watch" {
            u.query_pairs().find(|(key, _)| key == "v")?.1.into_owned()
        } else {
            let (mode, tail) = path.split_once('/')?;
            if !matches!(mode, "embed" | "shorts" | "live" | "v") {
                return None;
            }
            tail.split('/').next()?.to_owned()
        };
        if id.len() != 11
            || !id
                .bytes()
                .all(|v| v.is_ascii_alphanumeric() || matches!(v, b'_' | b'-'))
        {
            return None;
        }
        return Some(Source {
            player_id: String::new(),
            full: false,
            url: format!("https://www.youtube.com/watch?v={id}"),
            provider: "YouTube",
        });
    }
    if site("vimeo.com")
        && path
            .trim_start_matches("video/")
            .split('/')
            .next()
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
    {
        return Some(Source {
            player_id: String::new(),
            full: false,
            url: u.into(),
            provider: "Vimeo",
        });
    }
    let first = path.split('/').next().unwrap_or_default();
    let starts = |modes: &[&str]| {
        modes.contains(&first) && path.split_once('/').is_some_and(|(_, id)| !id.is_empty())
    };
    let param = |key: &str| u.query_pairs().any(|(k, v)| k == key && !v.is_empty());
    let named = if (site("dailymotion.com") && starts(&["video", "embed", "player"]))
        || (site("dai.ly") && !path.is_empty())
    {
        Some("Dailymotion")
    } else if (site("wistia.net") || site("wistia.com")) && starts(&["medias", "embed"]) {
        Some("Wistia")
    } else if h == "w.soundcloud.com" && param("url")
        || (site("soundcloud.com")
            && path.split('/').count() == 2
            && !matches!(
                first,
                "you"
                    | "discover"
                    | "search"
                    | "settings"
                    | "charts"
                    | "upload"
                    | "pages"
                    | "terms"
            ))
    {
        Some("SoundCloud")
    } else if site("bandcamp.com") && starts(&["track", "EmbeddedPlayer"]) {
        Some("Bandcamp")
    } else if site("tiktok.com") && (path.contains("/video/") || starts(&["embed", "v", "t"])) {
        Some("TikTok")
    } else if site("twitch.tv")
        && (starts(&["videos"])
            || path.contains("/clip/")
            || (h == "clips.twitch.tv" && !path.is_empty())
            || (h == "player.twitch.tv" && param("video")))
    {
        Some("Twitch")
    } else if site("instagram.com") && starts(&["p", "reel", "tv"]) {
        Some("Instagram")
    } else if site("facebook.com")
        && ((first == "watch" && param("v")) || path.contains("/videos/") || starts(&["reel"]))
    {
        Some("Facebook")
    } else if (site("x.com") || site("twitter.com")) && path.contains("/status/") {
        Some("X")
    } else if (site("reddit.com") && path.contains("/comments/"))
        || (site("redd.it") && !path.is_empty())
    {
        Some("Reddit")
    } else if site("streamable.com")
        && (starts(&["e"])
            || (!path.is_empty()
                && !path.contains('/')
                && !matches!(first, "login" | "signup" | "upload")))
    {
        Some("Streamable")
    } else if site("loom.com") && starts(&["share", "embed"]) {
        Some("Loom")
    } else if site("ted.com") && starts(&["talks"]) {
        Some("TED")
    } else if site("bilibili.com") && starts(&["video"]) {
        Some("Bilibili")
    } else if site("mixcloud.com")
        && path.contains('/')
        && !matches!(first, "discover" | "settings" | "categories")
    {
        Some("Mixcloud")
    } else if site("rumble.com") && (path.ends_with(".html") || starts(&["embed"])) {
        Some("Rumble")
    } else if h == "players.brightcove.net" && (param("videoId") || param("videoid")) {
        Some("Brightcove")
    } else if h == "play.vidyard.com" && !path.is_empty() {
        Some("Vidyard")
    } else {
        None
    };
    if let Some(provider) = named {
        u.set_fragment(None);
        return Some(Source {
            player_id: String::new(),
            full: false,
            url: u.into(),
            provider,
        });
    }
    let path = path.to_ascii_lowercase();
    let provider = if path.ends_with(".m3u8") {
        "HLS"
    } else if path.ends_with(".mpd") {
        "DASH"
    } else if stream {
        "Streaming"
    } else {
        return None;
    };
    u.set_fragment(None);
    Some(Source {
        player_id: String::new(),
        full: false,
        url: u.into(),
        provider,
    })
}

/// An embedded provider returns HTML by design. A playlist returning HTML
/// instead of HLS/DASH is not a provider page.
pub fn player_page(url: &str) -> bool {
    canonical(url, false).is_some_and(|source| !matches!(source.provider, "HLS" | "DASH"))
}

pub fn standalone(url: &str) -> bool {
    canonical(url, false).is_some()
}
pub fn sources(scan: &Scan) -> Vec<Source> {
    if scan.expired || scan.login {
        return vec![];
    }
    let mut known = HashSet::new();
    let mut sources = Vec::new();
    for (raw, stream) in std::iter::once((&scan.url, false))
        .filter(|_| scan.context.is_empty())
        .chain(scan.streams.iter().map(|u| (u, true)))
    {
        let Some(mut source) = canonical(raw, stream) else {
            continue;
        };
        let Ok(owner) = scan.owner(raw) else {
            continue;
        };
        if let Some(p) = owner {
            source.player_id = p.id.clone();
            source.full = p.access == "full";
        }
        let priority = match owner {
            Some(p) if p.playing => 0,
            Some(p) if p.access == "full" => 1,
            _ => 2,
        };
        sources.push((priority, source));
    }
    // Resolve equivalent watch and embed links once, using the best owner.
    sources.sort_by_key(|(priority, _)| *priority);
    sources
        .into_iter()
        .map(|(_, source)| source)
        .filter(|s| known.insert(s.url.clone()))
        .collect()
}

pub fn notice(scan: &Scan) -> &'static str {
    if !scan.players.is_empty() {
        return "";
    }
    if scan.hotmart && (scan.protected_media || !scan.items.iter().any(|item| item.kind == "video"))
    {
        // The panel handles the Hotmart notice using current connection state, which
        // may change without any new gallery items being sent by the browser.
        ""
    } else if scan.protected_media {
        "O player indicou mídia protegida. Use o modo offline da plataforma quando disponível."
    } else if scan.blocked > 0
        && !scan
            .items
            .iter()
            .any(|i| i.kind == "video" || i.kind == "audio")
    {
        "O player usa um endereço temporário. Nenhum arquivo de mídia direto foi identificado."
    } else {
        ""
    }
}

fn command() -> Result<Command> {
    let dir = env::current_exe()?
        .parent()
        .context("Pasta do app indisponível")?
        .join("video");
    let exe = dir.join("yt-dlp.exe");
    ensure!(
        exe.is_file() && dir.join("ffmpeg.exe").is_file() && dir.join("ffprobe.exe").is_file(),
        "Para obter qualidades de vídeo, mantenha a pasta video do pacote ao lado do aplicativo."
    );
    let mut cmd = Command::new(exe);
    cmd.creation_flags(CREATE_NO_WINDOW)
        .current_dir(&dir)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .args([
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-playlist",
            "--playlist-items",
            "1",
            "--no-cache-dir",
            "--no-warnings",
            "--no-remote-components",
            "--no-js-runtimes",
            "--socket-timeout",
            "12",
            "--retries",
            "1",
            "--fragment-retries",
            "2",
            "--abort-on-unavailable-fragments",
            "--encoding",
            "utf-8",
            "--ffmpeg-location",
        ])
        .arg(&dir);
    let node = dir.join("node.exe");
    let node = if node.is_file() {
        node
    } else {
        PathBuf::from(env::var_os("ProgramFiles").unwrap_or_default()).join("nodejs/node.exe")
    };
    if node.is_file() {
        cmd.arg("--js-runtimes")
            .arg(format!("node:{}", node.display()));
    }
    Ok(cmd)
}

// Closing the last job handle also stops subprocesses (Node or FFmpeg) on cancel/exit.
pub(crate) fn spawn(cmd: &mut Command) -> Result<(Child, OwnedHandle)> {
    // SAFETY: no inherited handles or name, and the returned job has a single owner.
    let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if handle.is_null() {
        return Err(io::Error::last_os_error().into());
    }
    // SAFETY: CreateJobObjectW succeeded. All pointers below refer to live handles and
    // the limits structure remains in scope until the synchronous call returns.
    let job = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if unsafe {
        SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error().into());
    }
    let child = cmd
        .spawn()
        .context("Não foi possível iniciar o suporte de vídeo.")?;
    let process = child
        .raw_handle()
        .context("O processo de vídeo terminou antes da leitura.")?;
    // SAFETY: both handles are owned by live objects for the duration of the call.
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), process) } == 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok((child, job))
}

async fn probe(input: &Source) -> Result<Value> {
    let mut cmd = command()?;
    cmd.args(["--skip-download", "--dump-single-json", "--", &input.url]);
    let (mut child, _job) = spawn(&mut cmd)?;
    let mut bytes = Vec::new();
    let mut out = child
        .stdout
        .take()
        .context("Saída ausente")?
        .take(16 * 1024 * 1024);
    out.read_to_end(&mut bytes).await?;
    ensure!(
        out.limit() > 0 && child.wait().await?.success(),
        "Mídia indisponível."
    );
    Ok(serde_json::from_slice(&bytes)?)
}

/// Extra discovery is explicitly requested for the current public page.
/// Never replace a playlist request with a batch download.
pub(crate) async fn discover(page: &str) -> Vec<Media> {
    if standalone(page) {
        return Vec::new();
    }
    let source = Source {
        player_id: String::new(),
        full: false,
        url: page.into(),
        provider: "Player da página",
    };
    let Ok(Ok(meta)) = timeout(Duration::from_secs(32), probe(&source)).await else {
        return Vec::new();
    };
    let (_, mut result) = classify(&meta, &source, usize::MAX);
    for file in &mut result {
        file.family = "expanded-player".into();
        file.local = true;
    }
    result
}

fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn num(v: &Value, k: &str) -> u32 {
    v[k].as_f64().unwrap_or_default().round() as u32
}
fn usable(f: &Value) -> bool {
    let id = text(f, "format_id");
    !id.is_empty()
        && id.len() < 100
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
        && (f["has_drm"].is_null() || f["has_drm"] == false)
        && matches!(
            text(f, "protocol"),
            "https" | "http" | "m3u8_native" | "m3u8" | "http_dash_segments"
        )
        && matches!(
            text(f, "ext"),
            "mp4" | "webm" | "m4a" | "mkv" | "mp3" | "ogg" | "opus" | "aac" | "mov"
        )
}
fn formats(meta: &Value, input: &Source, group: usize) -> Vec<Media> {
    if meta["is_live"] == true || meta["has_drm"] == true || text(meta, "_type") == "playlist" {
        return vec![];
    }
    let Some(raw) = meta["formats"].as_array() else {
        return vec![];
    };
    let list = raw
        .iter()
        .take(700)
        .filter(|f| usable(f))
        .collect::<Vec<_>>();
    let audio: Vec<_> = list
        .iter()
        .copied()
        .filter(|f| text(f, "vcodec") == "none" && text(f, "acodec") != "none")
        .collect();
    let title = match text(meta, "title") {
        "" => input.provider,
        t => t,
    };
    let clean_title = title
        .chars()
        .filter(|c| !c.is_control())
        .take(84)
        .collect::<String>();
    let poster = web_url(text(meta, "thumbnail"))
        .map(String::from)
        .unwrap_or_default();
    let mut choices = HashMap::new();
    for f in list {
        let (acodec, vcodec, ext, id) = (
            text(f, "acodec"),
            text(f, "vcodec"),
            text(f, "ext"),
            text(f, "format_id"),
        );
        let is_audio = vcodec == "none" || matches!(ext, "m4a" | "mp3" | "opus" | "ogg" | "aac");
        if is_audio
            && (acodec == "none" || (acodec.is_empty() && num(f, "abr") == 0 && num(f, "tbr") == 0))
        {
            continue;
        }
        let mut format = id.to_string();
        let (mut width, mut height) = (num(f, "width"), num(f, "height"));
        let br = num(f, "abr").max(if is_audio { num(f, "tbr") } else { 0 });
        let mut out_ext = ext;
        let (kind, quality) = if is_audio {
            width = 0;
            height = 0;
            (
                "audio",
                if br > 0 {
                    format!("{br} kbps")
                } else {
                    "Áudio".into()
                },
            )
        } else {
            if acodec == "none" {
                let Some(track) = audio.iter().copied().max_by_key(|a| {
                    let ext_match = if ext == "mp4" { "m4a" } else { ext };
                    (
                        text(a, "ext") == ext_match,
                        text(a, "acodec").starts_with("mp4a") || text(a, "acodec") == "opus",
                        num(a, "audio_channels") <= 2,
                        !text(a, "format_id").contains("drc"),
                        num(a, "abr"),
                    )
                }) else {
                    continue;
                };
                if text(track, "ext") != ext && !(ext == "mp4" && text(track, "ext") == "m4a") {
                    out_ext = "mkv";
                }
                format.push('+');
                format.push_str(text(track, "format_id"));
            }
            if height == 0 {
                height = num(meta, "height");
                width = num(meta, "width");
            }
            let resolution = if width > 0 { width.min(height) } else { height };
            (
                "video",
                if resolution > 0 {
                    format!("{resolution}p")
                } else {
                    "Qualidade original".into()
                },
            )
        };
        let score = (
            text(f, "protocol") == "https" || text(f, "protocol") == "http",
            vcodec.starts_with("avc1") || acodec.starts_with("mp4a"),
            num(f, "fps"),
            num(f, "tbr"),
            !id.contains("drc"),
        );
        let key = (kind, out_ext, width, height, if is_audio { br } else { 0 });
        if choices.get(&key).is_some_and(|(old, _)| old >= &score) {
            continue;
        }
        let media = Media {
            name: safe_name(&format!("{clean_title} - {quality}.{out_ext}")),
            kind: kind.into(),
            source: input.provider.into(),
            ext: out_ext.into(),
            url: input.url.clone(),
            label: clean_title.clone(),
            player_id: input.player_id.clone(),
            family: if input.player_id.is_empty() {
                format!("player-{group}")
            } else {
                format!("player-{}", input.player_id)
            },
            format,
            quality,
            width,
            height,
            bitrate: br,
            poster: poster.clone(),
            ..Default::default()
        };
        choices.insert(key, (score, media));
    }
    let mut out: Vec<_> = choices.into_values().map(|(_, f)| f).collect();
    out.sort_by_key(|f| {
        (
            f.kind != "video",
            std::cmp::Reverse(f.height),
            std::cmp::Reverse(f.bitrate),
            f.ext != "mp4",
            f.ext.clone(),
        )
    });
    out
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ResolveOutcome {
    Ready,
    ProtectedSignal,
    AccessDenied,
    Unsupported,
    TimedOut,
    ToolUnavailable,
    Unknown,
}
impl ResolveOutcome {
    pub fn restricts(self) -> bool {
        matches!(self, Self::ProtectedSignal | Self::AccessDenied)
    }
    pub fn code(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::ProtectedSignal => "protectedSignal",
            Self::AccessDenied => "accessDenied",
            Self::Unsupported => "unsupported",
            Self::TimedOut => "timedOut",
            Self::ToolUnavailable => "toolUnavailable",
            Self::Unknown => "unknown",
        }
    }
    pub fn message(self) -> &'static str {
        match self {
            Self::Ready => "",
            Self::ProtectedSignal => "O player indicou proteção. Consulte as opções da plataforma.",
            Self::AccessDenied => {
                "Acesso recusado pelo site. Verifique as opções disponíveis na página."
            }
            Self::Unsupported => "Formato ou transmissão ao vivo sem suporte para download.",
            Self::TimedOut => "O tempo de consulta do vídeo acabou. Tente atualizar a análise.",
            Self::ToolUnavailable => {
                "Mantenha a pasta video do pacote ao lado do aplicativo para consultar as qualidades."
            }
            Self::Unknown => {
                "Não foi possível confirmar uma qualidade disponível para este player."
            }
        }
    }
}

pub struct Resolved {
    pub items: Vec<Media>,
    pub player_id: String,
    pub outcome: ResolveOutcome,
    pub pending: bool,
}

impl Resolved {
    pub fn apply(self, scan: &mut Scan) {
        let restricted = self.outcome.restricts();
        if self.player_id.is_empty() {
            if restricted {
                if scan.unbound_restriction != "protectedSignal" {
                    scan.unbound_restriction = self.outcome.code().into();
                }
            } else if scan.restricted() {
                return;
            }
        } else {
            let Some(index) = scan.players.iter().position(|p| p.id == self.player_id) else {
                return;
            };
            if !restricted && !scan.player_allowed(&scan.players[index]) {
                return;
            }
            let player = &mut scan.players[index];
            if !player.protected() && (restricted || player.outcome != "ready") {
                player.outcome = self.outcome.code().into();
            }
        }
        if restricted {
            scan.apply_restrictions();
        } else {
            scan.items.extend(self.items);
        }
    }
}

fn classify(meta: &Value, source: &Source, index: usize) -> (ResolveOutcome, Vec<Media>) {
    use ResolveOutcome::*;
    let rows = meta["formats"].as_array();
    let state = if meta["has_drm"] == true
        || rows.is_some_and(|r| !r.is_empty() && r.iter().all(|f| f["has_drm"] == true))
    {
        ProtectedSignal
    } else if matches!(
        text(meta, "availability"),
        "private" | "needs_auth" | "subscriber_only" | "premium_only"
    ) {
        AccessDenied
    } else if meta["is_live"] == true
        || text(meta, "_type") == "playlist"
        || matches!(text(meta, "live_status"), "is_live" | "is_upcoming")
    {
        Unsupported
    } else if rows.is_some() {
        let choices = formats(meta, source, index);
        if !choices.is_empty() {
            return (Ready, choices);
        }
        Unsupported
    } else {
        Unknown
    };
    (state, vec![])
}

pub async fn resolve(sources: Vec<Source>, emit: impl FnMut(Resolved)) {
    let available = command().is_ok();
    resolve_with(sources, emit, move |idx, s| async move {
        if !available {
            return (ResolveOutcome::ToolUnavailable, vec![]);
        }
        match timeout(Duration::from_secs(38), probe(&s)).await {
            Ok(Ok(data)) => classify(&data, &s, idx),
            Ok(Err(_)) => (ResolveOutcome::Unknown, vec![]),
            Err(_) => (ResolveOutcome::TimedOut, vec![]),
        }
    })
    .await
}

async fn resolve_with<F>(
    sources: Vec<Source>,
    mut emit: impl FnMut(Resolved),
    run: impl Fn(usize, Source) -> F,
) where
    F: Future<Output = (ResolveOutcome, Vec<Media>)> + Send + 'static,
{
    let mut tasks = tokio::task::JoinSet::new();
    let mut active = HashMap::new();
    let mut queue: VecDeque<_> = sources.into_iter().enumerate().collect();
    loop {
        while tasks.len() < 2 {
            let Some((idx, s)) = queue.pop_front() else {
                break;
            };
            let (owner, full) = (s.player_id.clone(), s.full);
            let handle = tasks.spawn(run(idx, s));
            active.insert(handle.id(), (owner, full, handle));
        }
        let Some(next) = tasks.join_next_with_id().await else {
            break;
        };
        let (id, (outcome, items)) = match next {
            Ok(row) => row,
            Err(err) => (err.id(), (ResolveOutcome::Unknown, vec![])),
        };
        // A canceled task may already have placed a result in the JoinSet.
        let Some((player_id, _, _)) = active.remove(&id) else {
            continue;
        };
        if outcome.restricts() {
            let keep = |full: bool, owner: &str| {
                full && owner != player_id
                    && !(outcome == ResolveOutcome::ProtectedSignal && player_id.is_empty())
            };
            queue.retain(|(_, s)| keep(s.full, &s.player_id));
            active.retain(|_, (owner, full, task)| {
                if keep(*full, owner) {
                    return true;
                }
                task.abort();
                false
            });
        }
        emit(Resolved {
            items,
            player_id,
            outcome,
            pending: !active.is_empty() || !queue.is_empty(),
        });
    }
}

pub async fn save(file: &Media, stage: &Path, progress: impl Fn(u64, u64)) -> Result<PathBuf> {
    ensure!(!file.format.is_empty(), "Escolha uma qualidade primeiro.");
    fs::create_dir_all(stage)?;
    ensure!(
        !fs::symlink_metadata(stage)?.is_symlink(),
        "Pasta de vídeo inválida."
    );
    let mut cmd = command()?;
    cmd.args(["--no-mtime","--continue","--no-overwrites","--newline","--progress","--progress-delta","0.3",
        "--progress-template","download:DE %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        "--no-color","--no-simulate","--format",&file.format,"--paths"]).arg(stage)
        .args(["-o","arquivo.%(ext)s"]);
    if file.format.contains('+') {
        cmd.args(["--merge-output-format", &file.ext]);
    }
    cmd.args(["--", &file.url]);
    let (mut child, _job) = spawn(&mut cmd)?;
    let mut lines = BufReader::new(child.stdout.take().context("Saída indisponível.")?).lines();
    let mut last = 0;
    let mut completed = 0;
    while let Some(line) = lines.next_line().await? {
        if let Some(data) = line.strip_prefix("DE ") {
            let mut bytes = data
                .split_ascii_whitespace()
                .map(|n| n.parse::<u64>().unwrap_or(0));
            let done = bytes.next().unwrap_or(0);
            let total = bytes.max().unwrap_or(0);
            if done < last {
                completed += last;
            }
            last = done;
            progress(
                completed + done,
                if total > 0 { completed + total } else { 0 },
            );
        }
    }
    if !child.wait().await?.success() {
        bail!(
            "O provedor não entregou esta qualidade. Atualize a análise ou escolha outra versão."
        );
    }
    let path = stage.join(format!("arquivo.{}", file.ext));
    ensure!(
        fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() > 0),
        "Não foi possível concluir a montagem do vídeo."
    );
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn mixed_page() -> Scan {
        let mut scan:Scan=serde_json::from_value(json!({
            "url":"https://club.hotmart.com/aula","protectedMedia":true,"scanId":"teste",
            "players":[
                {"id":"private","frameId":7,"access":"full","protection":"indicated","sources":["https://cdn.test/private.m3u8","https://cdn.test/private.mp4"]},
                {"id":"public","frameId":8,"access":"full","protection":"none","sources":["https://cdn.test/public.m3u8"]}
            ],
            "streams":["https://cdn.test/private.m3u8","https://cdn.test/public.m3u8","https://cdn.test/unknown.mpd"],
            "items":[{"url":"https://cdn.test/private.mp4","frameId":7,"kind":"video","source":"Rede"},
                {"url":"https://cdn.test/roteiro.pdf","kind":"document","name":"roteiro.pdf","material":true},
                {"url":"https://cdn.test/dialogo.mp3","kind":"audio","name":"dialogo.mp3","material":true},
                {"url":"https://cdn.test/other.mp4","frameId":7,"kind":"video","source":"Rede"}]
        })).unwrap();
        scan.clean().unwrap();
        scan
    }
    #[tokio::test]
    async fn late_restriction_stops_queued_and_inflight_siblings_of_the_same_player() {
        let mut scan = mixed_page();
        scan.players[0].protection = "none".into();
        scan.protected_media = false;
        let mut urls: Vec<_> = (1..=3)
            .map(|i| format!("https://cdn.test/private-{i}.m3u8"))
            .collect();
        scan.players[0].sources = urls.clone();
        urls.push("https://cdn.test/unbound.m3u8".into());
        urls.extend(scan.players[1].sources.clone());
        scan.streams = urls;
        let order = std::cell::RefCell::new(Vec::new());
        let mut events = Vec::new();
        resolve_with(
            sources(&scan),
            |r| events.push((r.player_id, r.pending)),
            |index, source| {
                order.borrow_mut().push(source.player_id);
                async move {
                    if index == 1 {
                        tokio::time::sleep(Duration::from_millis(30)).await;
                    }
                    (
                        if index == 0 {
                            ResolveOutcome::ProtectedSignal
                        } else {
                            ResolveOutcome::Ready
                        },
                        vec![],
                    )
                }
            },
        )
        .await;
        assert_eq!(
            order.into_inner(),
            ["private", "private", "public"],
            "no competing requests for the restricted player"
        );
        assert_eq!(
            events,
            [("private".to_string(), true), ("public".to_string(), false)]
        );
    }
    #[test]
    fn unbound_denial_blocks_expansion_and_late_formats() {
        let mut scan: Scan = serde_json::from_value(json!({"url":"https://media.test/a",
        "streams":["https://cdn.test/main.m3u8"],"items":[
            {"url":"https://cdn.test/clip.mp4","kind":"video","name":"clip.mp4"},
            {"url":"https://cdn.test/doc.pdf","kind":"document","name":"doc.pdf"}
        ]}))
        .unwrap();
        scan.clean().unwrap();
        assert!(crate::discovery::can_expand(&scan));
        let result = |outcome, items| Resolved {
            player_id: String::new(),
            outcome,
            items,
            pending: false,
        };
        result(ResolveOutcome::AccessDenied, vec![]).apply(&mut scan);
        result(
            ResolveOutcome::Ready,
            vec![Media {
                kind: "video".into(),
                format: "720p".into(),
                ..Default::default()
            }],
        )
        .apply(&mut scan);
        assert!(!crate::discovery::can_expand(&scan));
        assert!(!scan.protected_media);
        assert!(sources(&scan).is_empty());
        assert_eq!(scan.items.len(), 1);
        assert_eq!(scan.items[0].index, 1);
    }
    #[test]
    fn redirected_partial_is_not_independent() {
        let mut scan = mixed_page();
        let partial = "https://player.vimeo.com/video/401";
        scan.players[0]
            .sources
            .push(format!("{partial}?redirected=1"));
        scan.players.push(
            serde_json::from_value(
                json!({"id":"hint","access":"partial","protection":"none","sources":[partial]}),
            )
            .unwrap(),
        );
        scan.streams.push(partial.into());
        assert_eq!(
            sources(&scan)
                .iter()
                .map(|s| s.player_id.as_str())
                .collect::<Vec<_>>(),
            ["public"]
        );
    }
    #[test]
    fn canonical_alias_preserves_the_playing_owner() {
        let mut scan: Scan = serde_json::from_value(json!({
            "url":"https://www.youtube.com/watch?v=aqz-KE-bpKQ",
            "streams":["https://youtube.com/embed/aqz-KE-bpKQ"],
            "players":[{"id":"primary","playing":true,"access":"full","protection":"none",
                "sources":["https://youtube.com/embed/aqz-KE-bpKQ"]}]
        }))
        .unwrap();
        scan.clean().unwrap();
        let targets = sources(&scan);
        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].player_id, "primary");
    }
    #[test]
    fn playing_manifest_precedes_passive_candidates() {
        let mut scan = mixed_page();
        scan.players[0].protection = "none".into();
        scan.protected_media = false;
        scan.players[1].playing = true;
        scan.streams = vec![
            "https://cdn.test/private.m3u8".into(),
            "https://cdn.test/public.m3u8".into(),
        ];
        let targets = sources(&scan);
        assert_eq!(targets[0].player_id, "public");
        assert_eq!(targets[1].player_id, "private");
    }
    #[test]
    fn independent_sources_survive_protected_sibling() {
        let scan = mixed_page();
        let ready = sources(&scan);
        assert_eq!(ready.len(), 1);
        assert_eq!(ready[0].url, "https://cdn.test/public.m3u8");
        assert_eq!(
            scan.items.iter().map(|f| f.index).collect::<Vec<_>>(),
            [1, 2]
        );
        assert!(scan.items.iter().all(|f| f.material));
    }
    #[test]
    fn ambiguous_source_stays_unavailable() {
        let mut scan = mixed_page();
        scan.players[0]
            .sources
            .push("https://cdn.test/public.m3u8".into());
        assert!(sources(&scan).is_empty());
        scan.players.clear();
        assert!(sources(&scan).is_empty());
    }
    #[test]
    fn classifies_only_explicit_failure_signals() {
        let input = canonical("https://cdn.test/test.m3u8", false).unwrap();
        for (meta, expected) in [
            (json!({"has_drm":true}), ResolveOutcome::ProtectedSignal),
            (
                json!({"formats":[{"has_drm":true}]}),
                ResolveOutcome::ProtectedSignal,
            ),
            (json!({"is_live":true}), ResolveOutcome::Unsupported),
            (
                json!({"availability":"needs_auth"}),
                ResolveOutcome::AccessDenied,
            ),
            (json!({"formats":[]}), ResolveOutcome::Unsupported),
            (json!({}), ResolveOutcome::Unknown),
        ] {
            assert_eq!(classify(&meta, &input, 0).0, expected);
        }
    }
    #[test]
    fn providers() {
        for url in [
            "https://www.youtube.com/shorts/aqz-KE-bpKQ",
            "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?time=0",
            "https://youtu.be/aqz-KE-bpKQ?t=1",
        ] {
            assert_eq!(
                canonical(url, false).unwrap().url,
                "https://www.youtube.com/watch?v=aqz-KE-bpKQ"
            );
        }
        for url in [
            "https://evilyoutube.com/watch?v=aqz-KE-bpKQ",
            "https://youtube.com/watch?v=xx",
            "file:///fake.m3u8",
        ] {
            assert!(!standalone(url));
        }
        let scan = Scan {
            streams: vec!["https://example.test/player.m3u8".into()],
            protected_media: true,
            ..Default::default()
        };
        assert!(sources(&scan).is_empty());
    }
    #[test]
    fn recognizes_public_media_routes_not_homepages() {
        for (url, expected) in [
            ("https://youtube.com/watch?v=aqz-KE-bpKQ", "YouTube"),
            ("https://player.vimeo.com/video/12345", "Vimeo"),
            ("https://www.dailymotion.com/video/xabc", "Dailymotion"),
            ("https://dai.ly/xabc", "Dailymotion"),
            ("https://soundcloud.com/artista/musica", "SoundCloud"),
            ("https://artista.bandcamp.com/track/musica", "Bandcamp"),
            ("https://www.tiktok.com/@perfil/video/1234", "TikTok"),
            ("https://www.twitch.tv/videos/1234", "Twitch"),
            ("https://www.instagram.com/reel/abc/", "Instagram"),
            ("https://www.facebook.com/watch/?v=12345", "Facebook"),
            ("https://x.com/user/status/12345", "X"),
            ("https://www.reddit.com/r/demo/comments/abc", "Reddit"),
            ("https://streamable.com/abc", "Streamable"),
            ("https://www.loom.com/share/abc", "Loom"),
            ("https://fast.wistia.net/embed/iframe/abc", "Wistia"),
            ("https://www.ted.com/talks/ted_talk", "TED"),
            ("https://www.bilibili.com/video/BVabc/", "Bilibili"),
            ("https://www.mixcloud.com/dj/example/", "Mixcloud"),
            ("https://rumble.com/embed/example/", "Rumble"),
            (
                "https://players.brightcove.net/1/a/index.html?videoId=123",
                "Brightcove",
            ),
            ("https://play.vidyard.com/watch/example", "Vidyard"),
        ] {
            assert_eq!(
                canonical(url, false).map(|s| s.provider),
                Some(expected),
                "{url}"
            );
        }
        for url in [
            "https://example.net",
            "https://instagram.com/person",
            "https://notsoundcloud.com/a/b",
            "https://www.twitch.tv/",
            "https://www.tiktok.com/@perfil",
            "https://evil.com/?url=youtube.com",
            "https://soundcloud.com/discover",
            "https://www.mixcloud.com/discover/popular",
            "https://players.brightcove.net/1/a/index.html",
            "https://play.vidyard.com.example.net/watch/example",
            "https://vimeo.com/channels",
            "https://hotmart.com/pt-BR/club/aula",
        ] {
            assert!(!standalone(url), "{url}");
        }
    }
    #[test]
    fn builds_playable_choices_without_drm() {
        let meta = json!({"title":"Demo","formats":[
            {"format_id":"v","ext":"mp4","vcodec":"avc1","height":1080,"protocol":"https","acodec":"none"},
            {"format_id":"a","ext":"m4a","vcodec":"none","acodec":"mp4a","abr":128,"protocol":"https"},
            {"format_id":"s","ext":"mp4","height":360,"protocol":"m3u8_native"},
            {"format_id":"d","ext":"mp4","height":2160,"protocol":"https","has_drm":true},
            {"format_id":"unknown","ext":"m4a","protocol":"https"},
            {"format_id":"bad/invalid","ext":"mp4","height":2160,"protocol":"https"}
        ]});
        let input = canonical("https://example.test/v.m3u8", false).unwrap();
        let items = formats(&meta, &input, 0);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].format, "v+a");
        assert_eq!(items[1].quality, "360p");
        assert_eq!(items[2].kind, "audio");
    }
}
