//! Sanitized WebView2 metadata, scoped to a single invisible reader.
//! No cookies, request bodies, header collections or response bodies.
use crate::media::{self, Media, Scan, extension, file_kind, mime_ext, web_url};
use percent_encoding::percent_decode_str;
use std::collections::{HashMap, HashSet};

#[derive(Debug, PartialEq, Eq)]
enum Hint {
    Ignore,
    Html,
    Manifest,
    File {
        kind: &'static str,
        ext: String,
        name: String,
        attachment: bool,
    },
}
pub(crate) fn filename(disposition: &str) -> Option<String> {
    let mut simple = None;
    for part in disposition.split(';').skip(1) {
        let Some((key, value)) = part.split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
        if value.is_empty() {
            continue;
        }
        if key.trim().eq_ignore_ascii_case("filename*") {
            if let Some(v) = value.splitn(3, '\'').nth(2)
                && let Ok(name) = percent_decode_str(v).decode_utf8()
            {
                return Some(name.into_owned());
            }
        } else if key.trim().eq_ignore_ascii_case("filename") {
            simple = Some(value.to_owned());
        }
    }
    simple
}
/// A top-level attachment skips DOM inspection. The download callback
/// supplies the response type even when WebResourceResponseReceived did not.
pub fn direct(uri: &str, mime: &str, disposition: &str) -> anyhow::Result<Scan> {
    let parsed = web_url(uri).ok_or_else(|| anyhow::anyhow!("Link de arquivo inválido."))?;
    anyhow::ensure!(
        mime.len() <= 512 && disposition.len() <= 4096,
        "Cabeçalhos de arquivo inválidos."
    );
    let suggested = if disposition.is_empty() {
        "attachment"
    } else {
        disposition
    };
    match classify(&parsed, mime, suggested) {
        Some(Hint::File { name, .. }) => Scan::direct(uri, &name),
        Some(Hint::Manifest) => Ok(Scan {
            url: uri.into(),
            streams: vec![uri.into()],
            ..Default::default()
        }),
        Some(Hint::Html) => {
            anyhow::bail!("O site enviou uma página em vez do arquivo. Confira o link no Firefox.")
        }
        _ => anyhow::bail!(
            "O tipo de arquivo não corresponde à resposta do site. Confira o link no Firefox."
        ),
    }
}
fn classify(url: &url::Url, mime: &str, disposition: &str) -> Option<Hint> {
    let mime = mime.split(';').next()?.trim().to_ascii_lowercase();
    let path = url.path();
    let host = url.host_str()?;
    if host == "googlevideo.com"
        || host.ends_with(".googlevideo.com")
        || path.contains("/videoplayback")
        || media::fragment(path)
        || mime.contains("mp2t")
        || mime.contains("iso.segment")
    {
        return None;
    }
    if matches!(mime.as_str(), "text/html" | "application/xhtml+xml") {
        return Some(Hint::Html);
    }
    let by_mime = mime_ext(&mime).unwrap_or_default();
    if matches!(by_mime, "m3u8" | "mpd") || matches!(extension(path).as_str(), "m3u8" | "mpd") {
        return Some(Hint::Manifest);
    }
    let suggested = filename(disposition);
    let attachment =
        suggested.is_some() || disposition.to_ascii_lowercase().starts_with("attachment");
    let given = suggested.as_deref().map(extension).unwrap_or_default();
    if !given.is_empty()
        && !by_mime.is_empty()
        && media::canonical_ext(&given) != media::canonical_ext(by_mime)
    {
        return Some(Hint::Ignore);
    }
    let ext = if !given.is_empty() {
        given
    } else if by_mime.is_empty() && attachment {
        extension(path)
    } else {
        by_mime.to_owned()
    };
    let kind = file_kind(&ext).unwrap_or("other");
    if kind == "page"
        || !attachment && matches!(kind, "other" | "script" | "style" | "font" | "data")
    {
        return None;
    }
    let raw = path.rsplit('/').next().unwrap_or_default();
    let mut name =
        suggested.unwrap_or_else(|| percent_decode_str(raw).decode_utf8_lossy().into_owned());
    if name.is_empty() {
        name = "arquivo".to_string();
    }
    let name = media::response_name(name, &ext);
    Some(Hint::File {
        kind,
        ext,
        name,
        attachment,
    })
}
impl Hint {
    fn priority(&self) -> u8 {
        match self {
            Self::Ignore | Self::Html => 0,
            Self::Manifest
            | Self::File {
                attachment: true, ..
            } => 4,
            Self::File { kind: "image", .. } => 1,
            Self::File {
                kind: "video" | "audio",
                ..
            } => 3,
            Self::File { .. } => 2,
        }
    }
}
#[derive(Default)]
pub struct Responses {
    entries: Vec<(String, Hint)>,
    positions: HashMap<String, usize>,
    dropped: u32,
    pub dirty: bool,
}
impl Responses {
    pub fn observe(&mut self, url: &str, mime: &str, disposition: &str) {
        if mime.len() > 512 || disposition.len() > 4096 {
            return;
        }
        let Some(mut url) = web_url(url) else {
            return;
        };
        url.set_fragment(None);
        let Some(hint) = classify(&url, mime, disposition) else {
            return;
        };
        let url = String::from(url);
        if let Some(i) = self.positions.get(&url) {
            let prev = &mut self.entries[*i].1;
            if *prev == hint
                || matches!(prev, Hint::Manifest) && !matches!(hint, Hint::Ignore | Hint::Html)
            {
                return;
            }
            *prev = hint;
        } else {
            let i = if self.entries.len() >= 900 {
                self.dropped = self.dropped.saturating_add(1);
                let level = hint.priority();
                if level <= 1 {
                    return;
                }
                let Some((index, (_, prior))) = self
                    .entries
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, (_, h))| h.priority())
                else {
                    return;
                };
                if prior.priority() >= level {
                    return;
                }
                self.positions.remove(&self.entries[index].0);
                self.entries[index] = (url.clone(), hint);
                index
            } else {
                self.entries.push((url.clone(), hint));
                self.entries.len() - 1
            };
            self.positions.insert(url, i);
        }
        self.dirty = true;
    }

    pub fn reconcile(&self, scan: &mut Scan) {
        scan.limits.responses = self.dropped;
        // WebView2 supplies no frame ID for this callback. Never infer which
        // of several media elements owns an unrelated response.
        let excluded = |url: &str| {
            self.positions.get(url).is_some_and(|i| {
                matches!(
                    self.entries[*i].1,
                    Hint::Ignore | Hint::Html | Hint::Manifest
                )
            })
        };
        scan.items.retain(|f| f.kind == "page" || !excluded(&f.url));
        scan.streams.retain(|s| {
            !self
                .positions
                .get(s)
                .is_some_and(|i| match self.entries[*i].1 {
                    Hint::Ignore => true,
                    Hint::Html => !crate::video::player_page(s),
                    _ => false,
                })
        });
        let indexes: HashMap<_, _> = scan
            .items
            .iter()
            .enumerate()
            .map(|(i, f)| (f.url.as_str(), i))
            .collect();
        let mut added = Vec::new();
        let mut updates = Vec::new();
        let mut known: HashSet<_> = scan.streams.iter().map(String::as_str).collect();
        let mut manifests = Vec::new();
        let bound = |url: &str| {
            scan.owner(url)
                .is_ok_and(|p| p.is_some() || scan.players.is_empty())
        };
        for (url, hint) in &self.entries {
            match hint {
                Hint::Ignore | Hint::Html => (),
                Hint::Manifest => {
                    if bound(url) && known.insert(url.as_str()) {
                        manifests.push(url);
                    }
                }
                Hint::File {
                    kind,
                    ext,
                    name,
                    attachment,
                } => {
                    if let Some(&index) = indexes.get(url.as_str()) {
                        let row = &scan.items[index];
                        if row.kind != "page"
                            && (*attachment
                                || row.ext.is_empty()
                                || !ext.is_empty()
                                    && media::canonical_ext(ext) != media::canonical_ext(&row.ext)
                                || row.kind != *kind && *kind != "other")
                        {
                            updates.push((index, *kind, ext, name));
                        }
                        continue;
                    }
                    if !*attachment
                        && (matches!(*kind, "video" | "audio")
                            && !scan.players.is_empty()
                            && !bound(url)
                            || *kind == "image" && scan.items.len() >= 3900)
                    {
                        continue;
                    }
                    let owner = if *kind == "video" {
                        scan.owner(url).ok().flatten()
                    } else {
                        None
                    };
                    added.push(Media {
                        url: url.clone(),
                        kind: (*kind).into(),
                        player_id: owner.map(|p| p.id.clone()).unwrap_or_default(),
                        frame_id: owner.map(|p| p.frame_id).unwrap_or_default(),
                        name: name.clone(),
                        ext: ext.clone(),
                        source: "Rede".into(),
                        ..Default::default()
                    });
                }
            }
        }
        drop(indexes);
        if !manifests.is_empty() {
            // One stable ranking for DOM and network candidates. Use references
            // until the cut so hundreds of long URLs need not be cloned.
            let mut candidates: Vec<_> = scan
                .streams
                .iter()
                .chain(manifests)
                .filter_map(|url| {
                    let owner = scan.owner(url).ok()?;
                    let rank = match owner {
                        Some(p) if p.playing => 0,
                        Some(p) if p.access == "full" => 1,
                        _ if matches!(
                            self.positions.get(url).map(|i| &self.entries[*i].1),
                            Some(Hint::Manifest)
                        ) =>
                        {
                            2
                        }
                        _ => 3,
                    };
                    Some((rank, url))
                })
                .collect();
            candidates.sort_by_key(|(rank, _)| *rank);
            scan.limits.sources += candidates.len().saturating_sub(20) as u32;
            scan.streams = candidates
                .into_iter()
                .take(20)
                .map(|(_, s)| s.clone())
                .collect();
        }
        for (i, kind, ext, name) in updates {
            let f = &mut scan.items[i];
            f.kind = kind.into();
            f.name.clone_from(name);
            f.ext.clone_from(ext);
        }
        if scan.items.len() + added.len() > 4000 {
            added.sort_by_key(|item| item.kind == "image");
            let needed = (scan.items.len()
                + added.iter().take_while(|i| i.kind != "image").count())
            .saturating_sub(4000);
            let mut removed = 0;
            scan.items.retain(|f| {
                if removed < needed
                    && matches!(
                        f.kind.as_str(),
                        "image" | "font" | "script" | "style" | "data"
                    )
                    && !f.focus
                {
                    removed += 1;
                    return false;
                }
                true
            });
            scan.limits.items += removed as u32;
        }
        scan.items.extend(added);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn network_video_keeps_the_bound_player() {
        let mut net = Responses::default();
        let url = "https://cdn.test/play?asset=abc";
        let mut scan: Scan = serde_json::from_value(json!({"url":"https://films.test/",
            "players":[{"id":"p1","access":"full","protection":"none","sources":[url]}]}))
        .unwrap();
        net.observe(url, "video/mp4", "");
        net.reconcile(&mut scan);
        scan.clean().unwrap();
        assert_eq!(scan.items[0].player_id, "p1");
    }
    #[test]
    fn suggested_extension_must_match_format() {
        let url = web_url("https://doc.test/file").unwrap();
        for (mime, name) in [
            ("application/pdf", "x.docx"),
            ("video/webm", "a.mp4"),
            ("application/zip", "a.rar"),
        ] {
            assert_eq!(
                classify(&url, mime, &format!("attachment; filename={name}")),
                Some(Hint::Ignore)
            );
        }
        for (mime, name) in [
            ("image/jpeg", "a.jpeg"),
            ("video/mp4", "a.m4v"),
            ("application/octet-stream", "a.docx"),
        ] {
            assert!(matches!(
                classify(&url, mime, &format!("attachment; filename={name}")),
                Some(Hint::File { .. })
            ));
        }
    }
    fn player_manifest(protected: bool, embeds: usize) -> Scan {
        let url = "https://cdn.test/play?id=1";
        let mut scan:Scan=serde_json::from_value(json!({
            "url":"https://films.test/",
            "items":[{"kind":"video","name":"play.mp4","url":url,"playerId":"active"}],
            "players":[{"id":"active","access":"full","protection":"none","playing":true,"sources":[url]}]
        })).unwrap();
        for i in 0..embeds {
            scan.streams
                .push(format!("https://player.vimeo.com/video/{}", 2000 + i));
        }
        if protected {
            scan.protected_media = true;
            scan.players.push(serde_json::from_value(json!({"id":"blocked","access":"full","protection":"indicated","sources":["https://cdn.test/other"]})).unwrap());
        }
        let mut net = Responses::default();
        for address in [url, "https://cdn.test/other", "https://cdn.test/unbound"] {
            net.observe(address, "application/vnd.apple.mpegurl", "");
        }
        net.reconcile(&mut scan);
        scan.clean().unwrap();
        scan
    }
    #[test]
    fn main_manifest_has_priority_over_embeds() {
        let scan = player_manifest(false, 20);
        assert!(scan.items.is_empty());
        assert_eq!(scan.streams.len(), 20);
        assert_eq!(scan.limits.sources, 1);
        assert_eq!(scan.streams[0], "https://cdn.test/play?id=1");
        assert_eq!(crate::video::sources(&scan).len(), scan.streams.len());
    }
    #[test]
    fn main_manifest_survives_unrelated_protection() {
        let scan = player_manifest(true, 0);
        assert_eq!(scan.streams, ["https://cdn.test/play?id=1"]);
        assert_eq!(scan.streams[0], "https://cdn.test/play?id=1");
        assert_eq!(crate::video::sources(&scan).len(), scan.streams.len());
    }
    #[test]
    fn keep_player_html_as_a_source_but_never_as_a_direct_file() {
        let mut net = Responses::default();
        let embedded = "https://player.vimeo.com/video/76979871";
        let fake = "https://login.test/media.m3u8";
        let mut scan = Scan::default();
        for address in [embedded, fake] {
            net.observe(address, "text/html; charset=utf-8", "");
            scan.streams.push(address.to_string());
            scan.items.push(Media {
                kind: "video".into(),
                url: address.to_string(),
                ..Default::default()
            });
        }
        net.reconcile(&mut scan);
        assert!(scan.items.is_empty());
        assert_eq!(scan.streams, [embedded]);
    }

    #[test]
    fn classifies_network_once_and_retains_priority() {
        let mut net = Responses::default();
        for i in 0..905 {
            net.observe(&format!("https://img.test/{i}"), "image/jpeg", "");
        }
        net.observe(
            "https://doc.test/a",
            "application/pdf",
            "attachment; filename*=utf-8''Li%C3%A7%C3%A3o.pdf",
        );
        net.observe("https://doc.test/stream", "video/mp4", "");
        net.observe("https://doc.test/stream", "application/dash+xml", "");
        let mut scan = Scan::default();
        net.reconcile(&mut scan);
        assert_eq!(scan.limits.responses, 7);
        assert!(scan.items.iter().any(|f| f.name == "Lição.pdf"));
        assert!(!scan.items.iter().any(|f| f.kind == "video"));
        assert_eq!(scan.streams, ["https://doc.test/stream"]);
    }
}
