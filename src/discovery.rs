//! User-requested, bounded discovery of public gallery and player media.
use crate::{
    media::{Media, Scan, extension, safe_name, web_url},
    video,
};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{collections::HashMap, env, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

const MAX_PHOTOS: usize = 80;
fn site(host: &str, domain: &str) -> bool {
    host == domain || host.strip_suffix(domain).is_some_and(|x| x.ends_with('.'))
}
fn public_host(url: &url::Url) -> bool {
    url.domain().is_some_and(|h| {
        h.contains('.')
            && !["local", "localhost", "lan", "home.arpa", "internal"]
                .iter()
                .any(|s| site(h, s))
    })
}
pub fn eligible(scan: &Scan) -> bool {
    scan.context.is_empty()
        && !scan.protected_media
        && !scan.login
        && !scan.expired
        && !scan.players.iter().any(|p| p.unavailable())
        && !scan.hotmart
        && web_url(&scan.url).is_some_and(|u| {
            let h = u.domain().unwrap_or_default();
            public_host(&u)
                && !site(h, "hotmart.com")
                && !site(h, "hotmart.com.br")
                && !site(h, "hotmartplayer.com")
                && !u.query_pairs().any(|(k, _)| {
                    matches!(
                        k.to_ascii_lowercase().as_str(),
                        "access_token"
                            | "token"
                            | "auth"
                            | "authorization"
                            | "session"
                            | "sessionid"
                            | "password"
                            | "key"
                            | "x-amz-signature"
                            | "signature"
                            | "sig"
                    )
                })
                && !u.path().to_ascii_lowercase().ends_with(".m3u8")
                && !u.path().to_ascii_lowercase().ends_with(".mpd")
        })
}

fn photos(data: &Value) -> Vec<Media> {
    data.as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| {
            // gallery-dl URL messages are [3, URL, metadata]. Never follow a queue,
            // directory, or child-extractor message from this JSON.
            if row[0] != 3 {
                return None;
            }
            let mut url = web_url(row[1].as_str()?)?;
            if !public_host(&url) {
                return None;
            }
            url.set_fragment(None);
            let meta = &row[2];
            let path = url.path_segments()?.next_back().unwrap_or_default();
            let ext = meta["extension"]
                .as_str()
                .map(str::to_ascii_lowercase)
                .unwrap_or_else(|| extension(path));
            if !matches!(
                ext.as_str(),
                "jpg"
                    | "jpeg"
                    | "png"
                    | "avif"
                    | "webp"
                    | "bmp"
                    | "gif"
                    | "tiff"
                    | "tif"
                    | "heic"
                    | "heif"
                    | "jxl"
            ) || (matches!(
                extension(path).as_str(),
                "exe" | "msi" | "scr" | "com" | "bat" | "cmd" | "ps1" | "js" | "html" | "zip"
            )) {
                return None;
            }
            let raw = meta["filename"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| path.rsplit_once('.').map_or(path, |(base, _)| base));
            let name = safe_name(&format!("{}.{}", safe_name(raw), ext));
            let label = meta["title"]
                .as_str()
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_control())
                .take(130)
                .collect();
            let size = |key: &str| meta[key].as_u64().unwrap_or(0).min(200000) as u32;
            Some(Media {
                url: url.into(),
                name,
                label,
                kind: "image".into(),
                ext,
                source: "Galeria pública".into(),
                width: size("width"),
                height: size("height"),
                local: true,
                original: true,
                ..Default::default()
            })
        })
        .take(MAX_PHOTOS)
        .collect()
}

async fn gallery(page: &str) -> Result<Vec<Media>> {
    let dir = env::current_exe()?
        .parent()
        .context("Pasta do app indisponível")?
        .join("video");
    let mut cmd = Command::new(dir.join("gallery-dl.exe"));
    cmd.current_dir(&dir)
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .args([
            "--config-ignore",
            "--no-input",
            "--no-colors",
            "--cache-file",
            ":memory:",
            "--no-postprocessors",
            "--no-download",
            "--dump-json",
            "--range",
            "1-80",
            "--post-range",
            "1-80",
            "--child-range",
            "1",
            "--retries",
            "1",
            "--http-timeout",
            "10",
            "--",
            page,
        ]);
    let (mut child, _job) = video::spawn(&mut cmd)?;
    let mut reader = child
        .stdout
        .take()
        .context("Saída da galeria ausente")?
        .take(12 * 1024 * 1024);
    let mut bytes = Vec::new();
    reader.read_to_end(&mut bytes).await?;
    ensure!(
        reader.limit() > 0 && child.wait().await?.success(),
        "Galeria indisponível"
    );
    Ok(photos(&serde_json::from_slice(&bytes)?))
}

pub async fn search(page: String, include_player: bool) -> Vec<Media> {
    let (gallery, mut items) =
        tokio::join!(timeout(Duration::from_secs(30), gallery(&page)), async {
            if include_player {
                video::discover(&page).await
            } else {
                Vec::new()
            }
        });
    if let Ok(Ok(photos)) = gallery {
        items.extend(photos);
    }
    items
}

/// Keep a confirmed higher resolution when a responsive image switches
/// back to its thumbnail. Use the current DOM as authority for removals.
pub fn preserve_images(previous: &Scan, next: &mut Scan) {
    let old: HashMap<_, _> = previous
        .items
        .iter()
        .filter(|f| f.kind == "image")
        .map(|f| (f.url.as_str(), f))
        .collect();
    for f in next.items.iter_mut().filter(|f| f.kind == "image") {
        if let Some(prior) = old.get(f.url.as_str())
            && prior.width > f.width
            && prior.height > 0
        {
            f.width = prior.width;
            f.height = prior.height;
            f.original |= prior.original;
        }
    }
}

pub fn merge(existing: &mut Vec<Media>, files: Vec<Media>) -> (usize, usize) {
    let mut known: HashMap<_, _> = existing
        .iter()
        .enumerate()
        .map(|(i, f)| ((f.url.clone(), f.format.clone()), i))
        .collect();
    let before = existing.len();
    let mut updated = 0;
    for mut item in files {
        let key = (item.url.clone(), item.format.clone());
        if let Some(&index) = known.get(&key) {
            let prior = &mut existing[index];
            if prior.kind == "image"
                && item.kind == "image"
                && item.width > prior.width
                && item.height > 0
            {
                prior.width = item.width;
                prior.height = item.height;
                prior.original = true;
                prior.expanded = true;
                updated += 1;
            }
        } else if existing.len() < 4000 {
            item.expanded = true;
            known.insert(key, existing.len());
            existing.push(item);
        }
    }
    (existing.len() - before, updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_public_pages_without_protection() {
        let mut s = Scan {
            url: "https://www.flickr.com/photos/nasacommons/9460188482".into(),
            ..Default::default()
        };
        assert!(eligible(&s));
        s.protected_media = true;
        assert!(!eligible(&s));
        s.protected_media = false;
        for bad in [
            "http://localhost/test",
            "https://10.0.0.1",
            "http://[::1]/",
            "https://private.test/page?access_token=123",
            "https://example.org/a?X-Amz-Signature=x",
            "https://hotmart.com/pt-BR/club/test",
            "file:///file",
        ] {
            s.url = bad.into();
            assert!(!eligible(&s), "{bad}");
        }
    }

    #[test]
    fn external_items_are_bounded_and_do_not_change_browser_indices() {
        let data = json!([
            [2,{"directory":"private"}],
            [3,"https://i.example.org/1.jpg",{"width":2700,"height":2700,"filename":"../file","extension":"jpg"}],
            [3,"https://i.example.org/1.jpg",{}],
            [3,"https://i.example.org/2.png",{"filename":"Amostra","title":"Imagem dois","extension":"png"}],
            [3,"https://127.0.0.1/pic.jpg",{}],
            [3,"file:///private.png",{}],
            [3,"https://i.example.org/app.exe",{}],
            [6,"https://other.example.org/album/",{}]
        ]);
        let mut existing = vec![Media {
            url: "https://i.example.org/1.jpg".into(),
            name: "original.jpg".into(),
            kind: "image".into(),
            index: 41,
            ..Default::default()
        }];
        let (added, updated) = merge(&mut existing, photos(&data));
        assert_eq!((added, updated), (1, 1));
        assert_eq!(existing[0].index, 41);
        assert_eq!(existing[0].height, 2700);
        assert!(!existing[0].local);
        assert_eq!(existing[1].label, "Imagem dois");
        assert!(existing[1].local);
        assert_eq!(existing.len(), 2);
        assert_eq!(merge(&mut existing, photos(&data)), (0, 0));
    }
}
