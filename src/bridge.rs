//! Firefox starts a lightweight instance of this executable in Native Messaging mode.
//! Messages travel locally over a private Windows pipe. No HTTP listener or secret in JavaScript.
use crate::{AppEvent, Proxy, data_dir};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    env,
    ffi::OsString,
    fs,
    io::{self, Read, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        io::AsRawHandle,
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::windows::named_pipe::{ClientOptions, ServerOptions},
    sync::mpsc,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, WAIT_OBJECT_0},
    Storage::FileSystem::ReplaceFileW,
    System::{
        Pipes::{GetNamedPipeClientProcessId, GetNamedPipeServerProcessId},
        Threading::{
            CREATE_BREAKAWAY_FROM_JOB, CREATE_NO_WINDOW, CreateEventW, OpenProcess,
            PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW, SetEvent,
            WaitForSingleObject,
        },
    },
};
use winreg::{RegKey, enums::HKEY_CURRENT_USER};

#[cfg(not(feature = "probe"))]
const HOST: &str = "br.download_everything.firefox";
#[cfg(feature = "probe")]
const HOST: &str = "br.download_everything.test";
const ADDON: &str = "download-everything@local.app";
const MAX_WIRE: usize = 16 * 1024 * 1024;
const MAX_REPLY: usize = 1024 * 1024;
pub type Browser = mpsc::UnboundedSender<Value>;

fn key() -> String {
    format!(r"Software\Mozilla\NativeMessagingHosts\{HOST}")
}
fn manifest() -> PathBuf {
    data_dir().join(format!("{HOST}.json"))
}
const ADDON_ZIP: &str = "Download-Everything.zip";
static INSTALLED_ZIP: Mutex<Option<PathBuf>> = Mutex::new(None);
pub fn extension() -> PathBuf {
    INSTALLED_ZIP
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| data_dir().join("Firefox").join(ADDON_ZIP))
}
fn channel() -> String {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    data_dir().hash(&mut hash);
    format!("{HOST}.{:x}", hash.finish())
}
fn pipe_name() -> String {
    format!(r"\\.\pipe\{}", channel())
}
pub fn opted_out() -> bool {
    data_dir().join("sem-integracao").exists()
}

fn registry_value() -> Option<PathBuf> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(key()).ok()?;
    let name: OsString = key.get_value("").ok()?;
    Some(name.into())
}
pub fn registered() -> bool {
    registry_value().as_ref() == Some(&manifest()) && manifest().is_file()
}
pub fn unpack() -> Result<()> {
    let embedded = include_bytes!(concat!(env!("OUT_DIR"), "/firefox.zip"));
    let path = install_addon(&data_dir().join("Firefox"), embedded)
        .context("Não foi possível preparar a extensão do Firefox.")?;
    *INSTALLED_ZIP.lock().unwrap() = Some(path);
    Ok(())
}
fn install_addon(dir: &Path, bytes: &[u8]) -> Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let primary = dir.join(ADDON_ZIP);
    if publish_addon(&primary, bytes).is_ok() {
        return Ok(primary);
    }
    // Some readers deny even a rename. Keep the loaded file intact and point
    // the app's installation instructions at a separate, verified copy.
    let alternate = dir.join(concat!(
        "Download-Everything-",
        env!("CARGO_PKG_VERSION"),
        ".zip"
    ));
    publish_addon(&alternate, bytes)?;
    Ok(alternate)
}
fn publish_addon(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if fs::read(path).ok().as_deref() == Some(bytes) {
        return Ok(());
    }
    let stage = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let mut file = fs::File::create_new(&stage)?;
    let result = (|| {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        if !path.try_exists()? {
            return fs::rename(&stage, path);
        }
        // Firefox can memory-map the ZIP until reload. Keep that mapping on
        // the old file while publishing the fully written ZIP at the same path.
        let backup = path.with_extension("zip.bak");
        if let Err(error) = replace_addon(path, &stage, &backup) {
            if !backup.try_exists()? || !path.try_exists()? || !stage.try_exists()? {
                return Err(error);
            }
            // Firefox may still hold the first backup across a second upgrade.
            // Do not overwrite the mapping or divert Reload to a stale ZIP.
            let temporary = stage.with_extension("bak");
            replace_addon(path, &stage, &temporary)?;
            let _ = fs::remove_file(temporary);
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result
}
fn replace_addon(path: &Path, stage: &Path, backup: &Path) -> io::Result<()> {
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (to, from, previous) = (wide(path), wide(stage), wide(backup));
    // SAFETY: the three UTF-16 buffers are terminated and live through the call.
    let ok = unsafe {
        ReplaceFileW(
            to.as_ptr(),
            from.as_ptr(),
            previous.as_ptr(),
            0,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if ok == 0 {
        let error = io::Error::last_os_error();
        if !path.try_exists()? && backup.try_exists()? {
            let _ = fs::rename(backup, path);
        }
        return Err(error);
    }
    Ok(())
}
pub fn register(enable: bool) -> Result<()> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let optout = data_dir().join("sem-integracao");
    fs::create_dir_all(data_dir())?;
    if !enable {
        if registry_value().as_ref() == Some(&manifest()) {
            root.delete_subkey(key())?;
        }
        if manifest().exists() {
            fs::remove_file(manifest())?;
        }
        fs::write(optout, b"")?;
        return Ok(());
    }
    ensure!(
        registry_value().is_none_or(|v| v == manifest()),
        "Outra instalação já registrou este conector."
    );
    unpack()?;
    let info = json!({"name":HOST, "description":"Download Everything", "path":env::current_exe()?,
        "type":"stdio", "allowed_extensions":[ADDON]});
    let text = serde_json::to_vec_pretty(&info)?;
    if fs::read(manifest()).ok().as_ref() != Some(&text) {
        fs::write(manifest(), text)?;
    }
    let (k, _) = root.create_subkey(key())?;
    k.set_value("", &manifest().into_os_string())?;
    if optout.exists() {
        fs::remove_file(optout)?;
    }
    Ok(())
}
pub fn called_by_firefox(args: &[OsString]) -> bool {
    args.len() >= 3 && args[2] == ADDON && args[1] == manifest()
}

pub fn single_instance(proxy: Proxy) -> Result<bool> {
    let name: Vec<u16> = format!(r"Local\{}.activate", channel())
        .encode_utf16()
        .chain([0])
        .collect();
    // SAFETY: name is NUL-terminated. Exactly one thread owns the event until process exit.
    unsafe {
        let handle = CreateEventW(std::ptr::null(), 0, 0, name.as_ptr());
        let exists = GetLastError() == ERROR_ALREADY_EXISTS;
        ensure!(
            !handle.is_null(),
            "Não foi possível abrir o sinal da janela."
        );
        if exists {
            SetEvent(handle);
            CloseHandle(handle);
            return Ok(false);
        }
        let raw = handle as usize;
        thread::spawn(move || {
            while WaitForSingleObject(raw as _, u32::MAX) == WAIT_OBJECT_0 {
                if proxy.send_event(AppEvent::Reveal).is_err() {
                    break;
                }
            }
            CloseHandle(raw as _);
        });
    }
    Ok(true)
}

fn check_peer(peer: &impl AsRawHandle, server_side: bool) -> Result<()> {
    let mut pid = 0;
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    // SAFETY: the open pipe outlives this check. Only the handle returned by OpenProcess is closed here.
    unsafe {
        let ok = if server_side {
            GetNamedPipeClientProcessId(peer.as_raw_handle(), &mut pid)
        } else {
            GetNamedPipeServerProcessId(peer.as_raw_handle(), &mut pid)
        };
        ensure!(ok != 0, "Processo do conector ausente.");
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        ensure!(!handle.is_null(), "Conector indisponível.");
        let ok = QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        ensure!(ok != 0, "Falha ao identificar o conector.");
    }
    let peer = PathBuf::from(OsString::from_wide(&path[..len as usize]));
    ensure!(
        peer.canonicalize()? == env::current_exe()?.canonicalize()?,
        "Conector inesperado."
    );
    Ok(())
}

async fn read_frame(input: &mut (impl AsyncReadExt + Unpin), limit: usize) -> Result<Vec<u8>> {
    let size = input.read_u32_le().await? as usize;
    ensure!((2..=limit).contains(&size), "Tamanho inválido");
    let mut packet = vec![0u8; size];
    input.read_exact(&mut packet).await?;
    Ok(packet)
}
async fn send_frame(output: &mut (impl AsyncWriteExt + Unpin), packet: &[u8]) -> Result<()> {
    output.write_u32_le(packet.len() as u32).await?;
    output.write_all(packet).await?;
    Ok(())
}

pub async fn serve(proxy: Proxy) {
    loop {
        if !registered() {
            tokio::time::sleep(Duration::from_secs(1)).await;
            continue;
        }
        let outcome = serve_one(&proxy).await;
        if proxy.send_event(AppEvent::Connection(None)).is_err() {
            break;
        }
        if outcome.is_err() {
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }
}
async fn serve_one(proxy: &Proxy) -> Result<()> {
    let server = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(pipe_name())?;
    server.connect().await?;
    check_peer(&server, true)?;
    ensure!(registered(), "Integração desativada.");
    let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
    tx.send(json!({"cmd":"sync"}))?;
    let _ = proxy.send_event(AppEvent::Connection(Some(tx)));
    let (mut reader, mut writer) = tokio::io::split(server);
    let receive = async {
        loop {
            let data = read_frame(&mut reader, MAX_WIRE).await?;
            let msg: Value = serde_json::from_slice(&data)?;
            if proxy.send_event(AppEvent::Browser(msg)).is_err() {
                return Ok::<(), anyhow::Error>(());
            }
        }
    };
    let send = async {
        while let Some(message) = rx.recv().await {
            let data = serde_json::to_vec(&message)?;
            ensure!(data.len() < MAX_REPLY, "Mensagem longa demais");
            send_frame(&mut writer, &data).await?;
        }
        Ok::<(), anyhow::Error>(())
    };
    tokio::select! { out = receive => out, out = send => out }
}

fn read_stdin(mut input: impl Read) -> io::Result<Vec<u8>> {
    let mut head = [0u8; 4];
    input.read_exact(&mut head)?;
    let n = u32::from_le_bytes(head) as usize;
    if !(2..=MAX_WIRE).contains(&n) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut data = vec![0u8; n];
    input.read_exact(&mut data)?;
    Ok(data)
}

fn launch() -> Result<()> {
    // Firefox kills its native host on disconnect. Detach the manager so its
    // own Windows transfers keep running even when the browser is closed.
    Command::new(env::current_exe()?)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_BREAKAWAY_FROM_JOB | CREATE_NO_WINDOW)
        .spawn()
        .context("Abra o aplicativo no Windows.")?;
    Ok(())
}
pub async fn host() -> Result<()> {
    let (tx, mut rx) = mpsc::channel(32);
    thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Ok(packet) = read_stdin(&mut input) {
            if tx.blocking_send(packet).is_err() {
                break;
            }
        }
    });
    let mut started = None;
    let mut pending = Vec::new();
    let client = loop {
        if let Ok(pipe) = ClientOptions::new().open(pipe_name()) {
            break pipe;
        }
        if started.is_some_and(|at: Instant| at.elapsed() > Duration::from_secs(20)) {
            bail!("Janela indisponível.");
        }
        tokio::select! {
            incoming = rx.recv(), if pending.len() < 10 => {
                let Some(data) = incoming else { return Ok(()); };
                let wake = data.len() < 256 && serde_json::from_slice::<Value>(&data)?["type"] == "wake";
                if wake && started.is_none() {
                    launch()?;
                    started = Some(Instant::now());
                }
                pending.push(data);
            }
            _ = tokio::time::sleep(Duration::from_millis(240)) => {}
        }
    };
    check_peer(&client, false)?;
    let (mut reader, mut writer) = tokio::io::split(client);
    let out = async {
        loop {
            let bytes = read_frame(&mut reader, MAX_REPLY).await?;
            let mut output = io::stdout().lock();
            output.write_all(&(bytes.len() as u32).to_le_bytes())?;
            output.write_all(&bytes)?;
            output.flush()?;
            if bytes.is_empty() {
                return Ok::<(), anyhow::Error>(());
            }
        }
    };
    let inbound = async {
        for msg in pending {
            send_frame(&mut writer, &msg).await?;
        }
        while let Some(msg) = rx.recv().await {
            send_frame(&mut writer, &msg).await?;
        }
        Ok::<(), anyhow::Error>(())
    };
    tokio::select! { res = out => res, res = inbound => res }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ};

    #[test]
    fn addon_upgrade_preserves_open_reader() {
        let folder = tempfile::tempdir().unwrap();
        let path = install_addon(folder.path(), b"old").unwrap();
        let mut browser = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
            .open(&path)
            .unwrap();
        let updated = install_addon(folder.path(), b"updated zip").unwrap();
        assert_eq!(path, updated);
        assert_eq!(fs::read(updated).unwrap(), b"updated zip");
        let mut old = Vec::new();
        browser.read_to_end(&mut old).unwrap();
        assert_eq!(old, b"old");
    }
    #[test]
    fn addon_upgrade_uses_new_path_for_exclusive_reader() {
        let folder = tempfile::tempdir().unwrap();
        let path = install_addon(folder.path(), b"old").unwrap();
        let _exclusive = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&path)
            .unwrap();
        let updated = install_addon(folder.path(), b"updated zip").unwrap();
        assert_ne!(path, updated);
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(fs::read(&updated).unwrap(), b"updated zip");
        assert_eq!(
            install_addon(folder.path(), b"updated zip").unwrap(),
            updated
        );
    }
    #[test]
    fn rejects_bad_native_frames() {
        let mut packet = vec![2, 0, 0, 0, b'{', b'}'];
        assert_eq!(read_stdin(&packet[..]).unwrap(), b"{}");
        packet.pop();
        assert!(read_stdin(&packet[..]).is_err());
        assert!(read_stdin(&[255u8; 4][..]).is_err());
    }
    #[test]
    fn extension_is_packaged() {
        let data = include_bytes!(concat!(env!("OUT_DIR"), "/firefox.zip"));
        assert!(data.starts_with(b"PK"));
        assert!(data.windows(HOST.len()).any(|s| s == HOST.as_bytes()));
    }
}
