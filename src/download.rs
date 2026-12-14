use crate::{
    AppEvent, Proxy, data_dir,
    media::{Media, kind, safe_name},
};
use anyhow::{Context, Result, bail, ensure};
use percent_encoding::percent_decode_str;
use reqwest::{
    Client, StatusCode,
    header::{self, HeaderValue},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{runtime::Handle, sync::oneshot};
use uuid::Uuid;

const PARALLEL: usize = 3;
const LIMIT: usize = 150;
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Job {
    pub id: String,
    name: String,
    kind: String,
    pub source: String,
    state: String,
    done: u64,
    total: u64,
    started: u64,
    error: String,
    resumable: bool,
    reveal: bool,
    pub path: Option<PathBuf>,
    #[serde(skip)]
    speed: u64,
    #[serde(skip)]
    sample: Option<(Instant, u64)>,
    #[serde(skip)]
    local: Option<Task>,
    #[serde(skip)]
    cancel: Option<oneshot::Sender<()>>,
    #[serde(skip)]
    worker: bool,
}
impl Job {
    fn active(&self) -> bool {
        matches!(self.state.as_str(), "running" | "paused" | "queued")
    }
    fn update(&mut self, done: u64, total: u64) {
        let now = Instant::now();
        if self.state != "running" {
            self.sample = None;
            self.speed = 0;
        } else if let Some((prev, bytes)) = self.sample {
            if prev.elapsed() >= Duration::from_millis(550) {
                self.speed =
                    (done.saturating_sub(bytes) as f64 / prev.elapsed().as_secs_f64()) as u64;
                self.sample = Some((now, done));
            }
        } else {
            self.sample = Some((now, done));
        }
        self.done = done;
        self.total = total;
    }
}

#[derive(Clone)]
struct Task {
    id: String,
    file: Media,
    folder: PathBuf,
    part: PathBuf,
    validator: Option<HeaderValue>,
}
impl Task {
    fn discard(&mut self) {
        self.validator = None;
        let _ = fs::remove_file(&self.part);
        if !self.file.format.is_empty() {
            let _ = fs::remove_dir_all(self.part.with_extension("video"));
        }
    }
}

pub enum Update {
    Started {
        name: String,
        validator: Option<HeaderValue>,
        done: u64,
        total: u64,
    },
    Progress(u64, u64),
    Ended(Result<Option<(PathBuf, u64)>>),
}
pub struct Queue {
    jobs: Vec<Job>,
    http: Client,
    runtime: Handle,
    proxy: Proxy,
}
impl Queue {
    pub fn new(runtime: Handle, proxy: Proxy) -> Result<Self> {
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(18))
            .read_timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::limited(8))
            .user_agent(concat!(
                "DownloadEverything/",
                env!("CARGO_PKG_VERSION"),
                " (Windows)"
            ))
            .build()?;
        let mut jobs: Vec<Job> = fs::read(history())
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok())
            .unwrap_or_default();
        // The browser only accepts "show" for IDs held by the live extension.
        for j in &mut jobs {
            if j.source == "firefox" {
                j.reveal = false;
            }
        }
        Ok(Self {
            jobs,
            http,
            runtime,
            proxy,
        })
    }
    pub fn busy(&self) -> bool {
        self.jobs
            .iter()
            .any(|j| j.local.is_some() && (j.active() || j.worker))
    }
    pub fn get(&self, id: &str) -> Option<&Job> {
        self.jobs.iter().find(|j| j.id == id)
    }
    pub fn snapshot(&self) -> Value {
        let rows: Vec<_> = self
            .jobs
            .iter()
            .map(|j| {
                let mut row = json!(j);
                row["speed"] = j.speed.into();
                row.as_object_mut().unwrap().remove("path");
                row
            })
            .collect();
        json!({"type":"queue","jobs":rows})
    }
    fn save(&self) -> Result<()> {
        // Only completed records. Task (including URL and validator) is never serialized.
        let records: Vec<_> = self
            .jobs
            .iter()
            .filter(|j| j.state == "done")
            .take(LIMIT)
            .collect();
        let tmp = history().with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec(&records)?)?;
        fs::rename(&tmp, history()).context("Não foi possível atualizar o histórico local.")?;
        Ok(())
    }
    pub fn clear(&mut self) -> Result<()> {
        self.jobs.retain(|j| j.active() || j.worker);
        self.save()
    }
    pub fn offline(&mut self) {
        for j in &mut self.jobs {
            if j.source == "firefox" && j.active() {
                j.state = "disconnected".into();
                j.speed = 0;
                j.error = "Confira o estado no Firefox.".into();
            }
        }
    }
    pub fn browser(&mut self, msg: &Value) -> Result<()> {
        let id = msg["id"].as_str().unwrap_or_default();
        ensure!(
            id.starts_with("ff-") && id.len() < 60,
            "Identificador inválido."
        );
        if msg["type"] == "erase" {
            self.jobs.retain(|j| j.id != id);
            return self.save();
        }
        if self.get(id).is_none() {
            self.jobs.insert(
                0,
                Job {
                    id: id.into(),
                    started: now(),
                    source: "firefox".into(),
                    ..Default::default()
                },
            );
        }
        let j = self.jobs.iter_mut().find(|j| j.id == id).unwrap();
        let previous = j.state.clone();
        j.state = msg["state"].as_str().unwrap_or("error").into();
        j.name = safe_name(msg["name"].as_str().unwrap_or("Download"));
        j.kind = kind(&j.name).into();
        j.resumable = msg["resumable"].as_bool().unwrap_or(false);
        j.error = if j.state == "error" {
            format!(
                "Interrompido pelo Firefox. {}",
                msg["error"].as_str().unwrap_or("")
            )
        } else {
            String::new()
        };
        j.reveal = j.state == "done";
        j.update(
            msg["done"].as_u64().unwrap_or(0),
            msg["total"].as_u64().unwrap_or(0),
        );
        if j.state == "done" && previous != "done" {
            self.save()?;
        }
        Ok(())
    }

    pub fn add(&mut self, files: Vec<Media>, destination: &Path) -> Result<()> {
        let mut n = 0;
        for file in files {
            if self.jobs.iter().any(|j| {
                j.active()
                    && j.local
                        .as_ref()
                        .is_some_and(|t| t.file.url == file.url && t.file.format == file.format)
            }) {
                continue;
            }
            let folder = destination.join(file.folder());
            let id = Uuid::new_v4().simple().to_string();
            let job = Job {
                id: id.clone(),
                name: file.name.clone(),
                kind: file.kind.clone(),
                source: "windows".into(),
                state: "queued".into(),
                started: now(),
                local: Some(Task {
                    part: folder.join(format!(".de-{id}.part")),
                    id,
                    file,
                    folder,
                    validator: None,
                }),
                ..Default::default()
            };
            self.jobs.insert(0, job);
            n += 1;
        }
        ensure!(n > 0, "Estes arquivos já estão na fila.");
        self.dispatch();
        Ok(())
    }
    pub fn control(&mut self, id: &str, cmd: &str) {
        let Some(job) = self
            .jobs
            .iter_mut()
            .find(|j| j.id == id && j.local.is_some())
        else {
            return;
        };
        if matches!(cmd, "pause" | "cancel") && job.active() {
            job.state = if cmd == "pause" { "paused" } else { "canceled" }.into();
            job.speed = 0;
            job.sample = None;
            if let Some(stop) = job.cancel.take() {
                let _ = stop.send(());
            } else if !job.worker && cmd == "cancel" {
                job.local.as_mut().unwrap().discard();
                job.done = 0;
            }
        } else if cmd == "resume" && matches!(job.state.as_str(), "paused" | "error" | "canceled") {
            job.state = "queued".into();
            job.error.clear();
        }
        self.dispatch();
    }
    fn dispatch(&mut self) {
        let slots = PARALLEL.saturating_sub(self.jobs.iter().filter(|j| j.worker).count());
        for j in self
            .jobs
            .iter_mut()
            .rev()
            .filter(|j| !j.worker && j.state == "queued" && j.local.is_some())
            .take(slots)
        {
            let (tx, mut stop) = oneshot::channel();
            j.worker = true;
            j.state = "running".into();
            j.cancel = Some(tx);
            let task = j.local.clone().unwrap();
            let http = self.http.clone();
            let proxy = self.proxy.clone();
            self.runtime.spawn(async move {
                let run = transfer(&task, &http, &proxy);
                let result = tokio::select! {
                    biased;
                    _ = &mut stop => Ok(None),
                    out = run => out.map(Some)
                };
                let _ = proxy.send_event(AppEvent::Download(task.id, Update::Ended(result)));
            });
        }
    }
    pub fn update(&mut self, id: &str, event: Update) -> Result<()> {
        let Some(j) = self.jobs.iter_mut().find(|j| j.id == id) else {
            return Ok(());
        };
        match event {
            Update::Started {
                name,
                validator,
                done,
                total,
            } => {
                j.name = name;
                j.local.as_mut().unwrap().validator = validator;
                j.update(done, total);
            }
            Update::Progress(done, total) => j.update(done, total),
            Update::Ended(outcome) => {
                j.worker = false;
                j.cancel = None;
                j.speed = 0;
                j.sample = None;
                match outcome {
                    Ok(Some((path, bytes))) => {
                        if let Some(name) = path.file_name() {
                            j.name = name.to_string_lossy().into();
                        }
                        j.path = Some(path);
                        j.state = "done".into();
                        j.reveal = true;
                        j.done = bytes;
                        j.total = bytes;
                        j.local = None;
                    }
                    Ok(None) => {}
                    Err(e) => {
                        j.state = "error".into();
                        j.error = e.to_string();
                    }
                }
                if matches!(j.state.as_str(), "error" | "canceled") {
                    j.local.as_mut().unwrap().discard();
                    j.done = 0;
                }
                let finished = j.state == "done";
                self.dispatch();
                if finished {
                    self.save()?;
                }
            }
        }
        Ok(())
    }
}
fn history() -> PathBuf {
    data_dir().join("historico.json")
}

fn header_name(value: &str) -> Option<String> {
    let mut plain = None;
    for part in value.split(';').skip(1) {
        let Some((key, raw)) = part.trim().split_once('=') else {
            continue;
        };
        let value = raw.trim().trim_matches('"');
        if value.is_empty() {
            continue;
        }
        if key.eq_ignore_ascii_case("filename*")
            && let Some((_, s)) = value.split_once("''")
        {
            return Some(safe_name(&percent_decode_str(s).decode_utf8_lossy()));
        }
        if key.eq_ignore_ascii_case("filename") {
            plain = Some(safe_name(value));
        }
    }
    plain
}
fn range_total(header: &str, offset: u64) -> Option<u64> {
    let (range, length) = header.strip_prefix("bytes ")?.split_once('/')?;
    let (a, b) = range.split_once('-')?;
    let (start, end, total) = (
        a.parse::<u64>().ok()?,
        b.parse::<u64>().ok()?,
        length.parse::<u64>().ok()?,
    );
    (start == offset && end >= start && end.checked_add(1) == Some(total)).then_some(total)
}
async fn transfer(task: &Task, client: &Client, proxy: &Proxy) -> Result<(PathBuf, u64)> {
    fs::create_dir_all(&task.folder).context("Não foi possível criar a pasta de destino.")?;
    if !task.file.format.is_empty() {
        let stage = task.part.with_extension("video");
        let saved = crate::video::save(&task.file, &stage, |done, total| {
            let _ = proxy.send_event(AppEvent::Download(
                task.id.clone(),
                Update::Progress(done, total),
            ));
        })
        .await?;
        let bytes = fs::metadata(&saved)?.len();
        mark_origin(&saved)?;
        let path = publish(&saved, &task.folder, &task.file.name)?;
        let _ = fs::remove_dir_all(stage);
        return Ok((path, bytes));
    }
    if let Some((_, data)) = crate::media::embedded(&task.file.url) {
        fs::write(&task.part, &data)?;
        mark_origin(&task.part)?;
        return Ok((
            publish(&task.part, &task.folder, &task.file.name)?,
            data.len() as u64,
        ));
    }
    let offset = fs::metadata(&task.part).map(|m| m.len()).unwrap_or(0);
    let mut request = client.get(&task.file.url);
    let ranged = offset > 0 && task.validator.is_some();
    if let Some(tag) = task.validator.as_ref().filter(|_| ranged) {
        request = request
            .header(header::RANGE, format!("bytes={offset}-"))
            .header(header::IF_RANGE, tag);
    }
    let mut response = request.send().await.map_err(|_| {
        anyhow::anyhow!("Não foi possível conectar ao servidor. Tente pela extensão do Firefox.")
    })?;
    let status = response.status();
    ensure!(
        status.is_success(),
        "O site respondeu HTTP {}. Tente pela aba no Firefox.",
        status.as_u16()
    );
    let h = response.headers();
    let get = |key: &str| h.get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    let mime = get("content-type")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let disposition = get("content-disposition");
    if task.file.kind != "page"
        && matches!(mime.as_str(), "text/html" | "application/xhtml+xml")
        && !disposition.to_ascii_lowercase().starts_with("attachment")
    {
        bail!("O site enviou uma página em vez do arquivo. Tente pela extensão do Firefox.");
    }
    let append = status == StatusCode::PARTIAL_CONTENT;
    let expected = if append {
        ensure!(ranged, "Resposta parcial inesperada.");
        Some(
            range_total(get("content-range"), offset)
                .context("Ponto de retomada inválido. Tente novamente.")?,
        )
    } else {
        response.content_length()
    };
    let total = expected.unwrap_or(0);
    let mut done = if append { offset } else { 0 };
    let validator = h
        .get(header::ETAG)
        .filter(|v| v.as_bytes().starts_with(b"\""))
        .or_else(|| h.get(header::LAST_MODIFIED))
        .cloned();
    let mut name = header_name(disposition).unwrap_or_else(|| task.file.name.clone());
    if crate::media::extension(&name).is_empty() {
        let ext = match mime.as_str() {
            "image/jpeg" => "jpg",
            "image/png" => "png",
            "image/gif" => "gif",
            "image/webp" => "webp",
            "image/avif" => "avif",
            "image/svg+xml" => "svg",
            "video/webm" => "webm",
            "video/mp4" => "mp4",
            "audio/mpeg" => "mp3",
            "audio/mp4" => "m4a",
            "audio/ogg" => "ogg",
            "text/vtt" => "vtt",
            "application/pdf" => "pdf",
            "application/zip" => "zip",
            "text/css" => "css",
            "application/javascript" | "text/javascript" => "js",
            _ => "",
        };
        if !ext.is_empty() {
            name = safe_name(&format!("{name}.{ext}"));
        }
    }
    let mut output = OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(&task.part)
        .context("Não foi possível gravar nesta pasta. Altere a pasta em Preferências.")?;
    let send = |u| {
        let _ = proxy.send_event(AppEvent::Download(task.id.clone(), u));
    };
    send(Update::Started {
        name: name.clone(),
        validator,
        done,
        total,
    });
    let mut last = Instant::now();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| anyhow::anyhow!("A conexão foi interrompida. Tente novamente."))?
    {
        output
            .write_all(&chunk)
            .context("Falha na gravação. Verifique o espaço em disco.")?;
        done += chunk.len() as u64;
        if last.elapsed() >= Duration::from_millis(240) {
            send(Update::Progress(done, total));
            last = Instant::now();
        }
    }
    ensure!(
        expected.is_none_or(|size| done == size),
        "O arquivo chegou incompleto. Tente novamente."
    );
    output.sync_all()?;
    drop(output);
    mark_origin(&task.part)?;
    let path = publish(&task.part, &task.folder, &name)?;
    Ok((path, done))
}

fn mark_origin(path: &Path) -> Result<()> {
    let mut stream = path.as_os_str().to_owned();
    stream.push(":Zone.Identifier");
    match fs::write(stream, b"[ZoneTransfer]\r\nZoneId=3\r\n") {
        Ok(()) => Ok(()),
        Err(e) if matches!(e.raw_os_error(), Some(1 | 50 | 123)) => Ok(()), // FAT volumes without streams
        Err(e) => Err(e).context("Falha ao marcar a origem do arquivo no Windows."),
    }
}
fn publish(temp: &Path, folder: &Path, name: &str) -> Result<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileW;
    let wide = |s: &Path| s.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let from = wide(temp);
    let (stem, ext) = name
        .rsplit_once('.')
        .map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
    for n in 0..10000 {
        let path = if n == 0 {
            folder.join(name)
        } else {
            folder.join(format!("{stem} ({n}){ext}"))
        };
        let to = wide(&path);
        // SAFETY: both UTF-16 buffers are valid and NUL-terminated. MoveFileW never replaces another file.
        if unsafe { MoveFileW(from.as_ptr(), to.as_ptr()) } != 0 {
            return Ok(path);
        }
        let err = std::io::Error::last_os_error();
        if !matches!(err.raw_os_error(), Some(80 | 183)) {
            return Err(err).context("Não foi possível finalizar o arquivo.");
        }
    }
    bail!("Há muitos arquivos com o mesmo nome.");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn headers() {
        assert_eq!(
            header_name("attachment; filename=abc; filename*=UTF-8''a%C3%A7%C3%A3o.png").unwrap(),
            "ação.png"
        );
        assert_eq!(range_total("bytes 128-799/800", 128), Some(800));
        assert_eq!(range_total("bytes 12-799/800", 128), None);
        assert_eq!(range_total("bytes 128-700/800", 128), None);
    }
    #[test]
    fn same_name_never_overwrites() {
        let tmp = tempfile::tempdir().unwrap();
        let target = tmp.path().join("foto.jpg");
        let part = tmp.path().join("item.part");
        fs::write(&target, b"old").unwrap();
        fs::write(&part, b"new").unwrap();
        mark_origin(&part).unwrap();
        let out = publish(&part, tmp.path(), "foto.jpg").unwrap();
        assert_eq!(fs::read(target).unwrap(), b"old");
        assert_eq!(out.file_name().unwrap(), "foto (1).jpg");
        assert_eq!(fs::read(out).unwrap(), b"new");
    }
}
