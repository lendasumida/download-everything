use anyhow::{Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};
use url::Url;

pub fn web_url(s: &str) -> Option<Url> {
    if s.len() > 8192 || s.chars().any(char::is_control) {
        return None;
    }
    let url = Url::parse(s).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none())
    .then_some(url)
}

pub fn normalize(input: &str) -> Result<String> {
    let s = input.trim();
    let url = if s.contains("://") {
        web_url(s)
    } else if !s.starts_with(['.', '/', '\\'])
        && s.split('/')
            .next()
            .is_some_and(|h| h.contains('.') || h.starts_with("localhost"))
    {
        web_url(&format!("https://{s}"))
    } else {
        None
    };
    match url {
        Some(url) => Ok(url.into()),
        None => bail!("Cole um endereço http ou https válido, sem usuário ou senha."),
    }
}

pub fn safe_name(input: &str) -> String {
    let name: String = input
        .chars()
        .map(|c| match c {
            c if c.is_control() => '_',
            '/'
            | '\\'
            | ':'
            | '*'
            | '?'
            | '"'
            | '<'
            | '>'
            | '|'
            | '\u{202a}'..='\u{202e}'
            | '\u{2066}'..='\u{2069}' => '_',
            c => c,
        })
        .collect();
    let mut name = name.trim_matches([' ', '.']).to_owned();
    if name.is_empty() {
        return "arquivo".into();
    }
    let base = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "NUL" | "CON" | "AUX" | "PRN" | "CONIN$" | "CONOUT$"
    ) || (base.starts_with("COM") || base.starts_with("LPT"))
        && base.chars().count() == 4
        && base.ends_with(|c: char| c.is_ascii_digit() || "¹²³".contains(c))
    {
        name.insert(0, '_');
    }
    if name.encode_utf16().count() > 130 {
        let ext = name
            .rsplit_once('.')
            .map(|(_, e)| e)
            .filter(|e| e.len() <= 15);
        let mut len = 0;
        let mut short: String = name
            .chars()
            .take_while(|c| {
                len += c.len_utf16();
                len <= 112
            })
            .collect();
        if let Some(ext) = ext {
            short.push('.');
            short.push_str(ext);
        }
        return short.trim_end_matches([' ', '.']).to_owned();
    }
    name
}

pub fn extension(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .filter(|s| s.len() <= 16 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_default()
        .to_ascii_lowercase()
}

include!(concat!(env!("OUT_DIR"), "/file_types.rs"));

pub fn kind(name: &str) -> &'static str {
    file_kind(&extension(name)).unwrap_or("other")
}

pub fn response_name(mut name: String, ext: &str) -> String {
    let old = extension(&name);
    if !ext.is_empty() && canonical_ext(&old) != canonical_ext(ext) {
        if file_kind(&old).is_some() {
            name.truncate(name.len() - old.len() - 1);
        }
        name.push('.');
        name.push_str(ext);
    }
    safe_name(&name)
}

pub fn fragment(path: &str) -> bool {
    matches!(
        extension(path).as_str(),
        "m4s" | "ts" | "cmfv" | "cmfa" | "ism" | "m3u" | "key"
    )
}

#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Media {
    pub url: String,
    pub name: String,
    pub kind: String,
    pub ext: String,
    pub source: String,
    #[serde(rename = "playerId", skip_serializing_if = "String::is_empty")]
    pub player_id: String,
    #[serde(rename = "frameId", skip_serializing)]
    pub frame_id: u64,
    pub material: bool,
    pub button: bool,
    #[serde(rename = "actionId", skip_serializing_if = "String::is_empty")]
    pub action_id: String,
    #[serde(rename = "sizeLabel")]
    pub size_label: String,
    #[serde(
        rename = "foundOn",
        skip_deserializing,
        skip_serializing_if = "String::is_empty"
    )]
    pub found_on: String,
    pub poster: String,
    pub width: u32,
    pub height: u32,
    pub banner: bool,
    pub label: String,
    pub origin: String,
    #[serde(skip_deserializing)]
    pub local: bool,
    #[serde(skip_deserializing)]
    pub expanded: bool,
    pub family: String,
    pub section: String,
    pub focus: bool,
    pub original: bool,
    // Only the native resolver may create a selectable external format.
    #[serde(skip_deserializing)]
    pub format: String,
    #[serde(skip_deserializing)]
    pub quality: String,
    #[serde(skip_deserializing)]
    pub bitrate: u32,
    #[serde(skip)]
    pub index: usize,
}

impl Media {
    pub fn folder(&self) -> &'static str {
        match self.kind.as_str() {
            "image" if self.banner => "Banners",
            "image" => "Imagens",
            "video" => "Vídeos",
            "audio" => "Áudios",
            "document" => "Documentos",
            "archive" => "Compactados",
            "subtitle" => "Legendas",
            "font" => "Fontes",
            "style" => "Estilos",
            "script" => "Scripts",
            "data" => "Dados",
            "page" => "Páginas",
            _ => "Outros",
        }
    }
}

#[derive(Default, Deserialize, Serialize, Debug)]
#[serde(default)]
pub struct LessonPanel {
    pub state: String,
    pub expected: u16,
}

#[derive(Default, Deserialize, Serialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct PlayerObservation {
    pub id: String,
    pub frame_id: u64,
    pub access: String,
    pub title: String,
    pub playing: bool,
    pub temporary: bool,
    pub protection: String,
    #[serde(skip_deserializing)]
    pub outcome: String,
    #[serde(skip_serializing)]
    pub sources: Vec<String>,
}

#[derive(Default, Deserialize, Serialize, Debug)]
#[serde(default)]
pub struct Limits {
    pub items: u32,
    pub sources: u32,
    pub responses: u32,
}

#[derive(Default, Deserialize, Serialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct SiteAction {
    pub title: String,
}

#[derive(Default, Deserialize, Serialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Scan {
    #[serde(skip_serializing)]
    pub links: Vec<String>,
    #[serde(skip_serializing)]
    pub links_truncated: bool,
    pub actions: Vec<SiteAction>,
    pub context: String,
    pub url: String,
    pub title: String,
    pub scan_id: Option<String>,
    #[serde(skip_serializing)]
    pub document_key: String,
    #[serde(skip)]
    pub unbound_restriction: String,
    pub revision: u32,
    #[serde(skip)]
    pub expired: bool,
    pub items: Vec<Media>,
    pub limited: bool,
    pub limits: Limits,
    pub blocked: u32,
    pub streams: Vec<String>,
    pub players: Vec<PlayerObservation>,
    pub protected_media: bool,
    pub hotmart: bool,
    pub login: bool,
    pub lesson_panel: Option<LessonPanel>,
}

pub fn embedded(url: &str) -> Option<(&'static str, Vec<u8>)> {
    if url.len() > 1_200_000 {
        return None;
    }
    let (spec, data) = url.strip_prefix("data:")?.split_once(',')?;
    let ext = match spec.to_ascii_lowercase().strip_suffix(";base64")? {
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "image/svg+xml" => "svg",
        "image/bmp" => "bmp",
        "image/x-icon" => "ico",
        "audio/mpeg" => "mp3",
        "audio/ogg" => "ogg",
        "audio/wav" => "wav",
        "audio/mp4" => "m4a",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        "font/woff" => "woff",
        "font/woff2" => "woff2",
        "font/ttf" => "ttf",
        "font/otf" => "otf",
        _ => return None,
    };
    let bytes = STANDARD.decode(data).ok()?;
    (!bytes.is_empty()).then_some((ext, bytes))
}

impl PlayerObservation {
    pub fn protected(&self) -> bool {
        self.protection == "indicated" || self.outcome == "protectedSignal"
    }
    pub fn unavailable(&self) -> bool {
        self.protection != "none"
            || matches!(self.access.as_str(), "denied" | "unknown")
            || matches!(self.outcome.as_str(), "protectedSignal" | "accessDenied")
    }
}

impl Scan {
    pub fn same_document(&self, next: &Scan) -> bool {
        !self.expired
            && self.url == next.url
            && match (&self.scan_id, &next.scan_id) {
                (None, None) => true, // The caller also checks the manual reader epoch.
                (Some(id), Some(new_id)) => {
                    self.document_key == next.document_key
                        && (!self.document_key.is_empty() || id == new_id)
                }
                _ => false,
            }
    }
    pub fn restricted(&self) -> bool {
        self.protected_media
            || !self.unbound_restriction.is_empty()
            || self.players.iter().any(PlayerObservation::unavailable)
    }
    pub fn player_allowed(&self, p: &PlayerObservation) -> bool {
        !p.unavailable()
            && (!self.restricted()
                || p.access == "full"
                    && (!self.protected_media
                        || self.players.iter().any(PlayerObservation::protected)))
    }
    /// An unbound source is eligible only when the scan has no restriction.
    /// A partial frame URL may be the pre-redirect URL of a restricted player.
    pub fn owner(&self, url: &str) -> Result<Option<&PlayerObservation>, ()> {
        let mut matches = self
            .players
            .iter()
            .filter(|p| p.sources.iter().any(|s| s == url));
        match matches.next() {
            Some(p) if self.player_allowed(p) && matches.next().is_none() => Ok(Some(p)),
            None if !self.restricted() => Ok(None),
            _ => Err(()),
        }
    }
    /// Keep a terminal resolver decision for the same player while the
    /// browser refreshes this document. A new document starts from scratch.
    pub fn inherit_restrictions(&mut self, prior: &Scan) {
        if !prior.restricted() {
            return;
        }
        self.unbound_restriction
            .clone_from(&prior.unbound_restriction);
        for p in &mut self.players {
            if let Some(old) = prior.players.iter().find(|old| {
                old.id == p.id
                    && old.frame_id == p.frame_id
                    && matches!(old.outcome.as_str(), "protectedSignal" | "accessDenied")
                    && (old.sources == p.sources
                        || old.sources.iter().any(|s| p.sources.contains(s)))
            }) {
                p.outcome.clone_from(&old.outcome);
            }
        }
        self.apply_restrictions();
    }
    /// Apply the same rule before displaying a scan and after late metadata.
    /// Retain the original remote index when removing a local gallery row.
    pub fn apply_restrictions(&mut self) {
        self.protected_media |= self.unbound_restriction == "protectedSignal"
            || self.players.iter().any(PlayerObservation::protected);
        if !self.restricted() {
            return;
        }
        let mut blocked = HashSet::new();
        let mut allowed = HashSet::new();
        let mut attributed = HashSet::new();
        let mut seen = HashSet::new();
        for p in &self.players {
            let ok = self.player_allowed(p);
            if ok {
                allowed.insert(p.id.as_str());
            }
            for url in &p.sources {
                if !ok || !seen.insert(url.as_str()) {
                    blocked.insert(url.as_str());
                } else {
                    attributed.insert((p.frame_id, url.as_str()));
                }
            }
        }
        self.items.retain(|item| {
            if item.button {
                return true;
            }
            if blocked.contains(item.url.as_str())
                || !item.player_id.is_empty() && !allowed.contains(item.player_id.as_str())
            {
                return false;
            }
            if !item.format.is_empty() {
                return allowed.contains(item.player_id.as_str());
            }
            if item.kind == "video"
                || item.kind == "audio"
                    && !item.material
                    && !matches!(item.source.as_str(), "Anexo" | "Link" | "Material da aula")
            {
                return attributed.contains(&(item.frame_id, item.url.as_str()));
            }
            true
        });
    }
    // Only allow counts, static states and version digits across the clipboard boundary.
    pub fn diagnostic(&self, version: &str, focus: Option<&str>) -> String {
        let version: String = version
            .chars()
            .filter(|c| c.is_ascii_digit() || *c == '.')
            .take(24)
            .collect();
        let mut lines = vec![
            format!(
                "Download Everything {} · {}",
                env!("CARGO_PKG_VERSION"),
                if self.scan_id.is_some() {
                    format!("Firefox · extensão {version}")
                } else {
                    "Link manual".into()
                }
            ),
            format!(
                "{} {} · {} materiais · {} fontes de mídia",
                self.players.len(),
                if self.players.len() == 1 {
                    "player"
                } else {
                    "players"
                },
                self.items.iter().filter(|f| f.material).count(),
                self.streams.len()
            ),
        ];
        for p in &self.players {
            if focus.is_some_and(|id| id != p.id) {
                continue;
            }
            let mut state = vec![match p.access.as_str() {
                "full" => "Player acessível",
                "partial" => "Acesso parcial",
                "denied" => "Acesso recusado",
                _ => "Acesso desconhecido",
            }];
            if p.playing {
                state.push("Em reprodução");
            }
            if p.temporary {
                state.push("Endereço temporário");
            }
            if p.protection == "indicated" {
                state.push("Sinal de proteção");
            }
            if p.protection == "uncertain" {
                state.push("Origem incerta");
            }
            if let Some(status) = match p.outcome.as_str() {
                "timedOut" => Some("Tempo esgotado"),
                "toolUnavailable" => Some("Componente ausente"),
                "unknown" => Some("Falha sem diagnóstico"),
                "protectedSignal" => Some("Sinal de proteção"),
                "unsupported" => Some("Formato incompatível"),
                "accessDenied" => Some("Acesso recusado"),
                "ready" => Some("Qualidades disponíveis"),
                _ => None,
            } {
                state.push(status);
            }
            lines.push(state.join(" · "));
        }
        if self.limited {
            lines.push(format!(
                "Leitura parcial · descartes em {} respostas, {} fontes e {} itens",
                self.limits.responses, self.limits.sources, self.limits.items
            ));
        }
        lines.join("\r\n")
    }
    pub fn accepts_update(&self, next: &Scan) -> bool {
        self.same_document(next)
            && self.scan_id.is_some()
            && self.scan_id == next.scan_id
            && next.revision > self.revision
    }
    /// Merge only the delayed materials for this gallery. Native formats may
    /// already have been inserted, so use Firefox's offset for remote actions.
    pub fn append_materials(&mut self, mut delta: Scan, offset: usize) -> Result<bool> {
        if self.expired
            || self.scan_id.is_none()
            || self.scan_id != delta.scan_id
            || self.revision != delta.revision
            || self.url != delta.url
            || self.lesson_panel.is_none()
            || delta.lesson_panel.is_none()
        {
            return Ok(false);
        }
        ensure!(
            offset <= 4000 && delta.items.len() <= 250,
            "Lista de materiais inválida."
        );
        delta.clean()?;
        self.lesson_panel = delta.lesson_panel;
        for mut item in delta.items {
            if !item.material || item.index + offset >= 4000 {
                continue;
            }
            item.index += offset;
            if !item.button
                && let Some(previous) = self
                    .items
                    .iter_mut()
                    .find(|f| !f.local && f.url == item.url && f.format.is_empty())
            {
                *previous = item;
            } else if self.items.len() < 4000
                && !self
                    .items
                    .iter()
                    .any(|f| !f.local && f.format.is_empty() && f.index == item.index)
            {
                self.items.push(item);
            }
        }
        Ok(true)
    }
    pub fn direct(url: &str, proposed: &str) -> Result<Self> {
        let parsed = web_url(url).ok_or_else(|| anyhow::anyhow!("Link de arquivo inválido."))?;
        let raw = parsed
            .path_segments()
            .and_then(|mut a| a.next_back())
            .unwrap_or_default();
        let name = if proposed.is_empty() {
            safe_name(&percent_decode_str(raw).decode_utf8_lossy())
        } else {
            safe_name(proposed)
        };
        let item = Media {
            url: url.into(),
            name: name.clone(),
            source: "Arquivo direto".into(),
            kind: kind(&name).into(),
            ..Default::default()
        };
        Ok(Self {
            url: url.into(),
            title: name,
            items: vec![item],
            ..Default::default()
        })
    }

    pub fn clean(&mut self) -> Result<()> {
        ensure!(
            web_url(&self.url).is_some(),
            "Não consegui ler esta página. Tente pela extensão do Firefox."
        );
        self.title = self.title.chars().take(250).collect();
        if self.document_key.len() > 64
            || !self
                .document_key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            self.document_key.clear();
        }
        if self.scan_id.is_none() || !matches!(self.context.as_str(), "link" | "selection") {
            self.context.clear();
        }
        if self.scan_id.is_none() || !self.context.is_empty() {
            self.actions.clear();
        }
        self.actions.truncate(24);
        for action in &mut self.actions {
            action.title = action
                .title
                .chars()
                .filter(|c| !c.is_control())
                .take(90)
                .collect();
        }
        if self.scan_id.is_none() {
            self.lesson_panel = None;
        } else if let Some(panel) = self.lesson_panel.as_mut() {
            panel.state = panel
                .state
                .chars()
                .filter(char::is_ascii_alphabetic)
                .take(20)
                .collect();
            panel.expected = panel.expected.min(999);
        }
        self.limited |=
            self.limits.items > 0 || self.limits.responses > 0 || self.limits.sources > 0;
        self.limited |=
            self.items.len() > 4000 || self.streams.len() > 20 || self.players.len() > 32;
        self.players.truncate(32);
        let mut ids = HashSet::new();
        self.players.retain_mut(|p| {
            if p.id.is_empty()
                || p.id.len() > 64
                || !p.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                || !ids.insert(p.id.clone())
            {
                return false;
            }
            if !matches!(p.access.as_str(), "full" | "partial" | "denied") {
                p.access = "unknown".into();
            }
            if !matches!(p.protection.as_str(), "indicated" | "none") {
                p.protection = "uncertain".into();
            }
            p.title = p
                .title
                .chars()
                .filter(|c| !c.is_control())
                .take(130)
                .collect();
            p.sources.truncate(17);
            p.sources.retain(|s| web_url(s).is_some());
            true
        });
        self.items.truncate(4000);
        self.streams.truncate(20);
        self.streams.retain(|url| web_url(url).is_some());
        let mut seen = HashSet::new();
        let mut index = 0;
        self.items.retain_mut(|item| {
            if !ids.contains(&item.player_id) {
                item.player_id.clear();
            }
            item.index = index;
            index += 1;
            item.material &= self.scan_id.is_some()
                && matches!(
                    kind(&item.name),
                    "document" | "audio" | "archive" | "subtitle"
                );
            if !item.button
                || item.action_id.len() > 64
                || !item
                    .action_id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            {
                item.action_id.clear();
            }
            if item.button {
                if !item.material || !item.url.is_empty() {
                    return false;
                }
                if !item.action_id.is_empty() {
                    item.action_id = format!("{}-{}", item.frame_id, item.action_id);
                }
                // An official site action can only be sent back to the original
                // Firefox scan by index. It has no URL for the Windows backend.
                item.kind = kind(&item.name).into();
                item.poster.clear();
            } else if let Some(mut url) = web_url(&item.url) {
                if fragment(url.path()) || matches!(extension(url.path()).as_str(), "m3u8" | "mpd")
                {
                    return false;
                }
                url.set_fragment(None);
                item.url = url.into();
            } else if let Some((ext, _)) = embedded(&item.url) {
                item.name = format!("incorporado-{index}.{ext}");
                item.kind = kind(&item.name).into();
            } else {
                return false;
            }
            if !item.button && !seen.insert(item.url.clone()) {
                return false;
            }
            if !item.material
                || item.size_label.len() > 24
                || !item
                    .size_label
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b" .,bBkKmMgGtTiI".contains(&b))
            {
                item.size_label.clear();
            }
            item.name = safe_name(&item.name);
            let mut actual = extension(&item.name);
            if file_kind(&item.ext).is_some()
                && file_kind(&actual).is_some()
                && canonical_ext(&item.ext) != canonical_ext(&actual)
                && !item.button
            {
                return false;
            }
            if !matches!(
                item.kind.as_str(),
                "image"
                    | "video"
                    | "audio"
                    | "document"
                    | "archive"
                    | "other"
                    | "subtitle"
                    | "font"
                    | "script"
                    | "style"
                    | "data"
                    | "page"
            ) {
                item.kind = kind(&item.name).into();
            }
            if web_url(&item.poster).is_none() {
                item.poster.clear();
            }
            if actual.is_empty()
                && !item.ext.is_empty()
                && item.ext.len() <= 16
                && item.ext.chars().all(|c| c.is_ascii_alphanumeric())
            {
                item.name = safe_name(&format!("{}.{}", item.name, item.ext));
                actual = extension(&item.name);
            }
            if web_url(&item.origin).is_none() || item.kind != "image" {
                item.origin.clear();
            }
            item.ext = actual;
            item.family = item
                .family
                .chars()
                .filter(|c| c.is_ascii_digit() || *c == '-')
                .take(32)
                .collect();
            item.label = item
                .label
                .chars()
                .filter(|c| !c.is_control())
                .take(150)
                .collect();
            if !matches!(item.section.as_str(), "icon" | "thumb") {
                item.section.clear();
            }
            item.width = item.width.min(200000);
            item.height = item.height.min(200000);
            item.source = item.source.chars().take(48).collect();
            item.banner &= item.kind == "image";
            true
        });
        self.apply_restrictions();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diagnostic_does_not_copy_identifiers_names_or_addresses() {
        let scan:Scan=serde_json::from_value(serde_json::json!({
            "scanId":"secret","url":"https://private.test/t","title":"secret",
            "players":[{"id":"private","title":"secret","access":"partial","protection":"none","sources":["https://private.test/t"]}]
        })).unwrap();
        let msg = scan.diagnostic("0.5.0secret", None);
        assert!(msg.contains("1 player") && msg.contains("Acesso parcial"));
        assert!(!msg.contains("private") && !msg.contains("secret") && !msg.contains("http"));
    }

    #[test]
    fn player_report_shows_only_the_requested_state() {
        let scan: Scan = serde_json::from_value(serde_json::json!({"players":[
            {"id":"abc","access":"partial","protection":"none"},
            {"id":"private","access":"full","protection":"indicated","title":"secret"}
        ]}))
        .unwrap();
        let msg = scan.diagnostic("0.5.0", Some("abc"));
        assert!(
            msg.contains("Acesso parcial") && !msg.contains("proteção") && !msg.contains("abc")
        );
    }

    #[test]
    fn manual_response_rejects_ambiguous_and_incompatible_files() {
        assert_eq!(mime_ext("image/tiff"), Some("tiff"));
        assert_eq!(mime_ext("video/mpeg"), Some("mpeg"));
        assert_eq!(mime_ext("font/woff2"), Some("woff2"));
        assert_eq!(mime_ext("video/mp4"), Some("mp4"));
        assert_eq!(mime_ext("application/dash+xml"), Some("mpd"));
        assert!(mime_ext("text/html").is_none());
        assert!(fragment("clip.m4s"));
    }

    #[test]
    fn keeps_inferred_extension_for_the_filter() {
        let mut scan: Scan = serde_json::from_value(serde_json::json!({"url":"https://site.test/",
            "items":[{"url":"https://cdn.test/data","kind":"document","name":"Aula","ext":"pdf"}]}))
        .unwrap();
        scan.clean().unwrap();
        assert_eq!(scan.items[0].name, "Aula.pdf");
        assert_eq!(scan.items[0].ext, "pdf");
    }
    #[test]
    fn normalized_names_respect_types_and_parameters() {
        let mut scan: Scan = serde_json::from_value(serde_json::json!({
          "url":"https://example.test/", "items":[
           {"url":"https://cdn.test/get?id=a","kind":"document","name":"..\\dados.xlsx"},
           {"url":"https://cdn.test/get?id=b","kind":"document","name":"dados.xlsx"},
           {"url":"https://cdn.test/name.m3u8?x=1","kind":"video","name":"fake.mp4"},
           {"url":"https://cdn.test/chunk.m4s","kind":"video","name":"chunk.mp4"},
           {"url":"https://cdn.test/run","kind":"document","name":"setup.exe","ext":"pdf"},
           {"url":"https://cdn.test/wrong","kind":"document","name":"roteiro.docx","ext":"pdf"}
          ]
        }))
        .unwrap();
        scan.clean().unwrap();
        assert_eq!(scan.items.len(), 2);
        assert_ne!(scan.items[0].url, scan.items[1].url);
        assert!(
            scan.items
                .iter()
                .all(|f| f.name.ends_with("dados.xlsx") && !f.name.contains('\\'))
        );
        assert_eq!(kind("imagem.dng"), "image");
        assert_eq!(kind("arquivo.dfxp"), "subtitle");
    }
    #[test]
    fn playback_preserves_large_firefox_frame_ids() {
        let payload = serde_json::json!({"url":"https://lesson.test/", "players":[{"id":"p1","frameId":12884901889_u64,"protection":"none","access":"full"}],
            "items":[{"url":"https://cdn.test/a.mp4","frameId":12884901889_u64,"playerId":"p1","kind":"video"}]});
        let mut scan: Scan = serde_json::from_value(payload).unwrap();
        scan.clean().unwrap();
        assert_eq!(scan.items[0].frame_id, 12884901889_u64);
        assert_eq!(scan.items[0].frame_id, scan.players[0].frame_id);
    }

    #[test]
    fn reuse_requires_a_live_document_even_if_url_and_player_ids_repeat() {
        let snapshot = |id: &str, document: &str| Scan {
            url: "https://aula.test/1".into(),
            scan_id: Some(id.into()),
            document_key: document.into(),
            revision: 1,
            streams: vec!["https://cdn.test/play.m3u8".into()],
            ..Default::default()
        };
        let mut old = snapshot("first", "doc");
        let refresh = snapshot("second", "doc");
        let mut reload = snapshot("first", "reloaded");
        reload.revision += 1;
        assert_eq!(crate::video::sources(&old), crate::video::sources(&reload));
        assert!(old.same_document(&refresh));
        assert!(!old.same_document(&reload));
        assert!(!old.accepts_update(&reload));
        assert!(!snapshot("first", "").same_document(&snapshot("second", "")));
        old.expired = true;
        assert!(!old.same_document(&refresh));
        assert!(crate::video::sources(&old).is_empty());
    }
    #[test]
    fn opaque_button_identity_is_scoped_to_its_frame() {
        let mut scan:Scan=serde_json::from_value(serde_json::json!({"url":"https://aula.test/","scanId":"test","items":[
          {"button":true,"material":true,"actionId":"same","name":"Aula.pdf","frameId":31},
          {"button":true,"material":true,"actionId":"same","name":"Aula.pdf","frameId":32},
          {"button":true,"material":true,"actionId":"https://invalid.test/","name":"Aula.pdf","frameId":32}
        ]})).unwrap();
        scan.clean().unwrap();
        assert_ne!(scan.items[0].action_id, scan.items[1].action_id);
        assert!(scan.items[2].action_id.is_empty());
    }
    #[test]
    fn playback_requires_same_scan_page_and_newer_revision() {
        let scan = |id: &str, page: &str, n: u32| Scan {
            scan_id: Some(id.to_owned()),
            url: page.to_owned(),
            revision: n,
            ..Default::default()
        };
        let old = scan("one", "https://lesson.test/1", 2);
        assert!(old.accepts_update(&scan("one", "https://lesson.test/1", 3)));
        assert!(!old.accepts_update(&scan("one", "https://lesson.test/1", 2)));
        assert!(!old.accepts_update(&scan("one", "https://lesson.test/1", 1)));
        assert!(!old.accepts_update(&scan("two", "https://lesson.test/1", 3)));
        assert!(!old.accepts_update(&scan("one", "https://lesson.test/2", 3)));
        assert!(!Scan::default().accepts_update(&Scan {
            revision: 1,
            ..Default::default()
        }));
    }

    #[test]
    fn delayed_materials_preserve_remote_indices_and_ignore_stale_scans() {
        let mut initial: Scan = serde_json::from_value(serde_json::json!({
            "url":"https://hotmart.com/lesson", "scanId":"lesson-a",
            "items":[{"url":"https://files.example/one.jpg"}, {"url":"file:///ignored"}],
            "lessonPanel":{"state":"searching"}
        }))
        .unwrap();
        initial.clean().unwrap();
        let update = |id: &str| {
            serde_json::from_value(serde_json::json!({
            "url":"https://hotmart.com/lesson","scanId":id,"lessonPanel":{"state":"opened","expected":2},
            "items":[{"url":"file:///ignored"}, {"name":"Lesson.pdf","material":true,"button":true},
                {"name":"Audio.mp3","material":true,"url":"https://example.org/attachment"}]
        })).unwrap()
        };
        assert!(!initial.append_materials(update("lesson-b"), 2).unwrap());
        assert_eq!(initial.items.len(), 1);
        assert!(initial.append_materials(update("lesson-a"), 2).unwrap());
        assert_eq!(
            initial.items.iter().map(|f| f.index).collect::<Vec<_>>(),
            vec![0, 3, 4]
        );
        assert_eq!(initial.items[1].kind, "document");
        assert_eq!(initial.items[2].kind, "audio");
        assert!(initial.append_materials(update("lesson-a"), 2).unwrap());
        assert_eq!(initial.items.len(), 3);
    }
    #[test]
    fn checks_http_and_redacts_credentials() {
        for s in [
            "file:///C:/hello",
            "javascript:alert(1)",
            "data:text/plain,hi",
            "https://u:p@localhost/",
            r"C:\teste",
        ] {
            assert!(normalize(s).is_err(), "{s}");
        }
        assert_eq!(
            normalize("example.org/site").unwrap(),
            "https://example.org/site"
        );
    }
    #[test]
    fn windows_names_cannot_escape() {
        assert_eq!(safe_name(r"../x\y:s.exe."), "_x_y_s.exe");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name(" LPT1.abc"), "_LPT1.abc");
        assert!(safe_name(&("🌊".repeat(300) + ".png")).ends_with(".png"));
        assert_eq!(safe_name("..."), "arquivo");
    }
    #[test]
    fn preserves_browser_indices() {
        let mut s = Scan {
            url: "https://site.test/".into(),
            ..Default::default()
        };
        for url in [
            "javascript:true",
            "https://site.test/a?x=1#abc",
            "https://site.test/a?x=1",
            "https://site.test/a?x=2",
        ] {
            s.items.push(Media {
                url: url.into(),
                ..Default::default()
            });
        }
        s.clean().unwrap();
        assert_eq!(s.items.iter().map(|i| i.index).collect::<Vec<_>>(), [1, 3]);
    }
    #[test]
    fn lesson_buttons_require_firefox_and_keep_independent_indices() {
        let mut s: Scan = serde_json::from_value(serde_json::json!({
        "url":"https://hotmart.com/aula","scanId":"capture",
        "items":[
          {"url":"","material":true,"button":true,"name":"Parte 1?.pdf","sizeLabel":"885.10 KB"},
          {"url":"javascript:1","name":"nada.pdf"},
          {"url":"","material":true,"button":true,"name":"Parte 2.pdf"},
          {"url":"","material":true,"button":true,"name":"Audio.mp3"},
          {"url":"","material":false,"button":true,"name":"falso.pdf"},
          {"url":"","material":true,"button":true,"name":"programa.exe"},
          {"url":"data:audio/mpeg;base64,YQ==","material":true,"button":true,"name":"no.mp3"}
        ]}))
        .unwrap();
        s.clean().unwrap();
        assert_eq!(
            s.items.iter().map(|i| i.index).collect::<Vec<_>>(),
            [0, 2, 3]
        );
        assert_eq!(s.items[0].kind, "document");
        assert_eq!(s.items[0].size_label, "885.10 KB");
        assert_eq!(s.items[2].kind, "audio");
        s.scan_id = None;
        s.clean().unwrap();
        assert!(s.items.is_empty());
    }
}
