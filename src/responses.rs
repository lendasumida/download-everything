//! Sanitized WebView2 metadata, scoped to a single invisible reader.
//! No cookies, request bodies, header collections or response bodies.
use crate::media::{self, Media, Scan, extension, file_kind, mime_ext, safe_name, web_url};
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
fn filename(disposition: &str) -> Option<String> {
    let mut simple = None;
    for part in disposition.split(';').skip(1) {
        let Some((key, value)) = part.split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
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
    if !given.is_empty() && !by_mime.is_empty() && file_kind(&given) != file_kind(by_mime) {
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
    if !ext.is_empty() && extension(&name) != ext {
        name.push('.');
        name.push_str(&ext);
    }
    Some(Hint::File {
        kind,
        ext,
        name: safe_name(&name),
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
        let mut known: HashSet<_> = scan.streams.iter().cloned().collect();
        let bound = |url: &str| {
            scan.players
                .iter()
                .any(|p| p.sources.iter().any(|s| s == url))
        };
        for (url, hint) in &self.entries {
            match hint {
                Hint::Ignore | Hint::Html => (),
                Hint::Manifest => {
                    if (!scan.players.is_empty() && !bound(url))
                        || scan.protected_media
                        || !known.insert(url.clone())
                    {
                        continue;
                    }
                    if scan.streams.len() < 20 {
                        scan.streams.push(url.clone());
                    } else {
                        scan.limits.sources += 1;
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
                    added.push(Media {
                        url: url.clone(),
                        kind: (*kind).into(),
                        name: name.clone(),
                        ext: ext.clone(),
                        source: "Rede".into(),
                        ..Default::default()
                    });
                }
            }
        }
        drop(indexes);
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
