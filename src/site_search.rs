//! Only fetch the public HTML pages the user checked. No session, page scripts,
//! redirects, crawling from child pages or requests to size individual files.
use crate::{
    discovery,
    media::{self, Media, Scan, extension, file_kind, safe_name, web_url},
};
use anyhow::{Result, ensure};
use percent_encoding::percent_decode_str;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    net::IpAddr,
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::time::timeout;
use url::Url;

const MAX_PAGES: usize = 5;
const MAX_HTML: usize = 2 * 1024 * 1024;
const MAX_FILES: usize = 4000;
const MAX_BYTES: usize = 6_500_000;
const LIMIT: Duration = Duration::from_secs(8);

#[derive(Default, Serialize)]
pub struct Preview {
    pub pages: Vec<String>,
    external: usize,
    restricted: usize,
    truncated: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchScope {
    page_limit: usize,
    depth: u8,
    selected_urls: Vec<String>,
    kinds: Vec<String>,
    min_bytes: u64,
    include_unknown: bool,
}

impl SearchScope {
    pub fn validate(&self, scan: &Scan) -> Result<()> {
        ensure!(
            self.depth == 1
                && self.page_limit <= MAX_PAGES
                && !self.selected_urls.is_empty()
                && self.selected_urls.len() <= self.page_limit,
            "Escolha de uma a cinco páginas."
        );
        ensure!(
            self.kinds.len() <= 7
                && self.kinds.iter().all(|k| matches!(
                    k.as_str(),
                    "image" | "video" | "audio" | "document" | "archive" | "subtitle" | "other"
                )),
            "Confira o filtro de tipo."
        );
        let choices = preview(scan);
        let mut seen = HashSet::new();
        ensure!(
            self.selected_urls
                .iter()
                .all(|s| choices.pages.contains(s) && seen.insert(s)),
            "Os links desta página mudaram. Abra a lista novamente."
        );
        Ok(())
    }
    fn accepts(&self, kind: &str, bytes: Option<u64>) -> bool {
        (self.kinds.is_empty() || self.kinds.iter().any(|k| k == kind))
            && bytes.map_or(self.include_unknown, |size| size >= self.min_bytes)
    }
}

fn fixture(url: &Url) -> bool {
    #[cfg(feature = "probe")]
    if url.host_str() == Some("127.0.0.1")
        && (url.path() == "/site" || url.path().starts_with("/site/"))
    {
        return std::fs::read_to_string(crate::data_dir().join("url.txt"))
            .is_ok_and(|base| url.origin().ascii_serialization() == base);
    }
    let _ = url;
    false
}

pub fn public_host(url: &Url) -> bool {
    let Some(host) = url.domain() else {
        return false;
    };
    let host = host.trim_end_matches('.');
    host.contains('.')
        && ![
            "local",
            "localdomain",
            "localhost",
            "lan",
            "localnet",
            "internal",
            "invalid",
            "home.arpa",
            "home",
            "corp",
            "test",
            "onion",
            "hotmart.com",
            "hotmart.com.br",
            "hotmartplayer.com",
            "hotmart.video",
        ]
        .iter()
        .any(|s| {
            host == *s
                || host
                    .strip_suffix(s)
                    .is_some_and(|prefix| prefix.ends_with('.'))
        })
}

fn ordinary_link(url: &Url, page: bool) -> bool {
    let Ok(decoded) = percent_decode_str(url.path()).decode_utf8() else {
        return false;
    };
    if decoded.contains(['%', '\\', '?', '#', ';', '@']) || decoded.chars().any(char::is_control) {
        return false;
    }
    // Match action words as path components, including /logout.php and /sign-out.
    if decoded
        .to_ascii_lowercase()
        .split(['/', '.', '-', '_'])
        .any(|part| {
            matches!(
                part,
                "account"
                    | "accounts"
                    | "settings"
                    | "conta"
                    | "perfil"
                    | "profile"
                    | "login"
                    | "signin"
                    | "sign"
                    | "signup"
                    | "logout"
                    | "signout"
                    | "sair"
                    | "entrar"
                    | "auth"
                    | "oauth"
                    | "oauth2"
                    | "session"
                    | "token"
                    | "password"
                    | "senha"
                    | "private"
                    | "admin"
                    | "dashboard"
                    | "billing"
                    | "checkout"
                    | "cart"
                    | "carrinho"
                    | "buy"
                    | "comprar"
                    | "delete"
                    | "excluir"
                    | "remove"
                    | "edit"
                    | "editar"
                    | "update"
                    | "alterar"
                    | "create"
                    | "add"
                    | "submit"
                    | "unsubscribe"
                    | "assinar"
                    | "cancel"
                    | "cancelar"
                    | "confirm"
                    | "reset"
                    | "verify"
                    | "register"
                    | "api"
            )
        })
    {
        return false;
    }
    url.query_pairs().all(|(k, v)| {
        let key = k.to_ascii_lowercase();
        let public = matches!(
            key.as_str(),
            "id" | "p"
                | "page"
                | "pagina"
                | "lang"
                | "v"
                | "q"
                | "s"
                | "offset"
                | "limit"
                | "start"
                | "category"
                | "categoria"
                | "tag"
                | "sort"
                | "order"
                | "view"
                | "year"
                | "ano"
                | "type"
                | "list"
                | "t"
                | "w"
                | "h"
                | "size"
                | "width"
                | "height"
                | "quality"
                | "format"
                | "fit"
                | "dpr"
                | "crop"
                | "auto"
                | "ver"
                | "version"
        );
        (!page && key.starts_with("utm_") || public)
            && v.len() <= 100
            && !v.contains(['/', '\\', '@', ':', '%', '?', '#', '&', '='])
            && !v.chars().any(char::is_control)
    })
}

pub fn public_page(url: &Url) -> bool {
    public_host(url) && ordinary_link(url, true)
}
fn allowed_root(scan: &Scan) -> bool {
    discovery::eligible(scan)
        || (discovery::can_expand(scan) && web_url(&scan.url).is_some_and(|u| fixture(&u)))
}
pub fn preview(scan: &Scan) -> Preview {
    let mut out = Preview::default();
    if scan.links.is_empty() || !allowed_root(scan) {
        return out;
    }
    let Some(mut root) = web_url(&scan.url) else {
        return out;
    };
    root.set_fragment(None);
    let origin = root.origin();
    let mut seen = HashSet::from([root.to_string()]);
    out.truncated = scan.links_truncated || scan.links.len() > 120;
    for value in scan.links.iter().take(120) {
        let Some(mut url) = web_url(value) else {
            out.restricted += 1;
            continue;
        };
        url.set_fragment(None);
        if url.origin() != origin {
            out.external += 1;
            continue;
        }
        if url.as_str().len() > 1024
            || !ordinary_link(&url, true)
            || (url.domain().is_none() && !fixture(&url))
            || !matches!(
                extension(url.path()).as_str(),
                "" | "php" | "aspx" | "asp" | "jsp" | "html" | "htm" | "xhtml" | "shtml"
            )
        {
            out.restricted += 1;
            continue;
        }
        let link = url.to_string();
        if seen.insert(link.clone()) {
            out.pages.push(link);
        }
    }
    out
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => !matches!(
            v.octets(),
            [0 | 10 | 127 | 224..=255, ..]
                | [100, 64..=127, ..]
                | [169, 254, ..]
                | [172, 16..=31, ..]
                | [192, 168, ..]
                | [192, 0, 0 | 2, _]
                | [192, 88, 99, _]
                | [198, 18 | 19, ..]
                | [198, 51, 100, _]
                | [203, 0, 113, _]
        ),
        IpAddr::V6(v) => {
            let [first, second, ..] = v.segments();
            (0x2000..=0x3fff).contains(&first)
                && !matches!(
                    (first, second),
                    (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0xfff)
                )
        }
    }
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct Progress {
    pub visited: usize,
    pub total: usize,
    redirects: usize,
    restricted: usize,
    failed: usize,
    pub limited: bool,
}

#[derive(Debug)]
enum Skip {
    Redirect,
    Restricted,
    Failed,
    TooLarge,
}

async fn client(root: &Url) -> Result<reqwest::Client, Skip> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(LIMIT);
    if !fixture(root) {
        let host = root.domain().ok_or(Skip::Restricted)?;
        let port = root.port_or_known_default().ok_or(Skip::Restricted)?;
        let addresses = tokio::net::lookup_host((host, port))
            .await
            .map_err(|_| Skip::Failed)?
            .collect::<Vec<_>>();
        if addresses.is_empty() || addresses.iter().any(|addr| !public_ip(addr.ip())) {
            return Err(Skip::Restricted);
        }
        // The same pinned addresses are used for the entire, single-origin batch.
        builder = builder.resolve_to_addrs(host, &addresses);
    }
    builder.build().map_err(|_| Skip::Failed)
}

async fn fetch(client: &reqwest::Client, url: &Url) -> Result<String, Skip> {
    let mut resp = client
        .get(url.clone())
        .header("Accept", "text/html, application/xhtml+xml")
        .send()
        .await
        .map_err(|_| Skip::Failed)?;
    if resp.status().is_redirection() {
        return Err(Skip::Redirect);
    }
    if matches!(resp.status().as_u16(), 401 | 403) {
        return Err(Skip::Restricted);
    }
    if !resp.status().is_success()
        || resp.headers().contains_key("content-disposition")
        || !resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(';').next())
            .is_some_and(|s| {
                matches!(
                    s.trim().to_ascii_lowercase().as_str(),
                    "text/html" | "application/xhtml+xml"
                )
            })
    {
        return Err(Skip::Failed);
    }
    if resp.content_length().is_some_and(|n| n > MAX_HTML as u64) {
        return Err(Skip::TooLarge);
    }
    let mut raw = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| Skip::Failed)? {
        if raw.len() + chunk.len() > MAX_HTML {
            return Err(Skip::TooLarge);
        }
        raw.extend_from_slice(&chunk);
    }
    String::from_utf8(raw).map_err(|_| Skip::Failed)
}

fn size_label(size: Option<u64>) -> String {
    match size {
        None => "Tamanho desconhecido".into(),
        Some(n @ 0..=1023) => format!("{n} B"),
        Some(n) if n % 1024 == 0 => format!("{} KB", n / 1024),
        Some(n) => format!("{:.1} KB", n as f64 / 1024.).replace('.', ","),
    }
}

static ACCESS: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("input[type=password i]").unwrap());
static BASE: LazyLock<Selector> = LazyLock::new(|| Selector::parse("base[href]").unwrap());
static LINKS: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse(
        "a[href], area[href], img, source, video, audio, track[src], embed[src], object[data]",
    )
    .unwrap()
});

#[derive(Default, Debug)]
struct Parsed {
    files: Vec<Media>,
    limited: bool,
}

fn parse(url: &Url, html: &str, scope: &SearchScope) -> Result<Parsed, Skip> {
    if html.bytes().filter(|&b| b == b'<').take(50_000).count() == 50_000 {
        return Err(Skip::TooLarge);
    }
    let doc = Html::parse_document(html);
    if doc.select(&ACCESS).next().is_some() {
        return Err(Skip::Restricted);
    }
    let base = doc
        .select(&BASE)
        .next()
        .and_then(|n| url.join(n.attr("href")?).ok());
    let base = base.as_ref().unwrap_or(url);
    let local = fixture(url);
    let mut seen = HashSet::new();
    let mut out = Parsed::default();
    let mut bytes = 0;
    let mut attempts = 0;
    let batch = uuid::Uuid::new_v4();
    // A gallery can contain thousands of thumbnails before its first resource
    // link. Keep DOM order within each group and visit candidate files first.
    let (content, images): (Vec<_>, Vec<_>) = doc.select(&LINKS).partition(|n| {
        !matches!(n.value().name(), "img")
            && n.attr("srcset").is_none()
            && !n.attr("href").is_some_and(|s| {
                file_kind(&extension(s.split(['?', '#']).next().unwrap_or_default()))
                    == Some("image")
            })
    });
    for (idx, node) in content.into_iter().chain(images).enumerate() {
        if idx >= 16_000 || attempts >= 20_000 {
            out.limited = true;
            break;
        }
        let mut parents = node.ancestors().filter_map(scraper::ElementRef::wrap);
        if parents
            .by_ref()
            .take(48)
            .any(|a| matches!(a.value().name(), "form" | "template" | "noscript"))
            || parents.next().is_some()
            || node.attr("onclick").is_some()
        {
            continue;
        }
        let size = node
            .attr("data-size")
            .or_else(|| node.attr("data-bytes"))
            .and_then(|s| s.parse().ok());
        let download = node.attr("download");
        let mime = node
            .attr("type")
            .and_then(|s| media::mime_ext(&s.split(';').next()?.trim().to_ascii_lowercase()));
        let tag = node.value().name();
        let attr = match tag {
            "a" | "area" => "href",
            "object" => "data",
            _ => "src",
        };
        let explicit = node.attr(attr).or_else(|| node.attr("data-src"));
        let variants = node
            .attr("srcset")
            .or_else(|| node.attr("data-srcset"))
            .filter(|s| !s.contains("data:"))
            .into_iter()
            .flat_map(|s| s.split(','))
            .filter_map(|s| {
                let mut parts = s.split_ascii_whitespace();
                let src = parts.next()?;
                let width = parts
                    .next()
                    .and_then(|v| v.strip_suffix('w')?.parse::<u32>().ok());
                Some((src, width))
            });
        for (raw, width) in explicit
            .into_iter()
            .map(|s| (s, None))
            .chain(variants)
            .take(32)
        {
            attempts += 1;
            if raw.is_empty() || raw.starts_with('#') || raw.len() > 2048 {
                continue;
            }
            let Ok(mut file) = base.join(raw) else {
                continue;
            };
            file.set_fragment(None);
            if !matches!(file.scheme(), "http" | "https")
                || !file.username().is_empty()
                || file.password().is_some()
                || file.as_str().len() > 2048
                || !(public_host(&file) || local && file.origin() == url.origin())
                || !ordinary_link(&file, false)
                || media::fragment(file.path())
                || file == *url
            {
                continue;
            }
            let name = percent_decode_str(file.path().rsplit('/').next().unwrap_or_default())
                .decode_utf8_lossy();
            let mut ext = extension(&name);
            if matches!(
                ext.as_str(),
                "m3u8" | "mpd" | "html" | "htm" | "xhtml" | "key" | "ts" | "m4s"
            ) {
                continue;
            }
            let mut name = safe_name(download.filter(|s| !s.is_empty()).unwrap_or(&name));
            if file_kind(&ext).is_none() {
                ext = extension(&name);
                if file_kind(&ext).is_none()
                    && let Some(declared) = mime
                {
                    ext = declared.to_owned();
                }
            }
            let kind = match file_kind(&ext) {
                Some(
                    k @ ("image" | "audio" | "video" | "document" | "archive" | "subtitle"
                    | "other"),
                ) => k,
                None if tag == "img" || width.is_some() => "image",
                None if download.is_some() => "other",
                _ => continue,
            };
            if !scope.accepts(kind, size) || seen.contains(file.as_str()) {
                continue;
            }
            if file_kind(&ext).is_some() && extension(&name) != ext {
                name = safe_name(&format!("{name}.{ext}"));
            }
            bytes += 420 + file.as_str().len() + name.len() + url.as_str().len();
            if bytes > MAX_BYTES || out.files.len() == MAX_FILES {
                out.limited = true;
                break;
            }
            let file = file.to_string();
            seen.insert(file.clone());
            let dim = |k| {
                node.attr(k)
                    .and_then(|x| x.parse::<u32>().ok())
                    .unwrap_or(0)
                    .min(200_000)
            };
            out.files.push(Media {
                url: file,
                name,
                kind: kind.into(),
                ext,
                source: "Página vinculada".into(),
                width: width.unwrap_or_else(|| dim("width")).min(200_000),
                height: if width.is_none() { dim("height") } else { 0 },
                family: if kind == "image" {
                    format!("site-{batch}-{idx}")
                } else {
                    String::new()
                },
                found_on: url.to_string(),
                size_label: size_label(size),
                local: true,
                expanded: true,
                ..Default::default()
            });
        }
        if out.limited {
            break;
        }
    }
    Ok(out)
}

pub async fn run(scope: SearchScope, mut send: impl FnMut(Progress, Vec<Media>)) {
    // validate() checked membership, scheme and origin against the current scan.
    let mut state = Progress {
        total: scope.selected_urls.len(),
        ..Default::default()
    };
    let root = web_url(&scope.selected_urls[0]).unwrap();
    let client = match timeout(LIMIT, client(&root)).await {
        Ok(Ok(client)) => client,
        failure => {
            state.visited = state.total;
            if matches!(failure, Ok(Err(Skip::Restricted))) {
                state.restricted = state.total
            } else {
                state.failed = state.total
            }
            send(state, vec![]);
            return;
        }
    };
    let mut bytes = 0;
    let scope = Arc::new(scope);
    for selected in &scope.selected_urls {
        let url = web_url(selected).unwrap();
        let data = match fetch(&client, &url).await {
            Ok(html) => {
                let scope = scope.clone();
                tokio::task::spawn_blocking(move || parse(&url, &html, &scope))
                    .await
                    .unwrap_or(Err(Skip::Failed))
            }
            Err(err) => Err(err),
        };
        state.visited += 1;
        let mut files = vec![];
        match data {
            Ok(page) => {
                state.limited |= page.limited;
                for f in page.files {
                    bytes += 420 + f.url.len() + f.name.len() + f.found_on.len();
                    if bytes > MAX_BYTES {
                        state.limited = true;
                        break;
                    }
                    files.push(f);
                }
            }
            Err(Skip::Redirect) => state.redirects += 1,
            Err(Skip::Restricted) => state.restricted += 1,
            Err(Skip::TooLarge) => state.limited = true,
            Err(Skip::Failed) => state.failed += 1,
        }
        send(state, files);
        if state.limited {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn page() -> Scan {
        Scan {
            url: "https://acervo.org/obras".into(),
            links: [
                "/obras",
                "/mapas#top",
                "/mapas",
                "/p?page=2",
                "/account",
                "/sign-out",
                "/%64elete",
                "/sair.php",
                "/arquivo?token=a",
                "/login?next=a",
                "/me/checkout",
                "/a%252flogout",
                "/guia.pdf",
            ]
            .into_iter()
            .map(|p| format!("https://acervo.org{p}"))
            .chain(
                [
                    "https://outro.org/novas",
                    "http://acervo.org/obra",
                    "https://acervo.org:8443/obra",
                    "https://me:pw@acervo.org/perfil",
                ]
                .map(str::to_string),
            )
            .collect(),
            ..Default::default()
        }
    }
    fn scope() -> SearchScope {
        SearchScope {
            page_limit: 5,
            depth: 1,
            selected_urls: vec!["https://acervo.org/mapas".into()],
            kinds: vec![],
            min_bytes: 1024,
            include_unknown: true,
        }
    }
    #[test]
    fn scope_requires_a_visible_public_choice() {
        let mut scan = page();
        assert_eq!(
            preview(&scan).pages,
            ["https://acervo.org/mapas", "https://acervo.org/p?page=2"]
        );
        assert!(scope().validate(&scan).is_ok());
        for bad in [
            SearchScope {
                depth: 2,
                ..scope()
            },
            SearchScope {
                page_limit: 6,
                ..scope()
            },
            SearchScope {
                selected_urls: vec!["https://acervo.org/mapas".into(); 2],
                ..scope()
            },
            SearchScope {
                selected_urls: vec!["https://acervo.org/segredo".into()],
                ..scope()
            },
        ] {
            assert!(bad.validate(&scan).is_err());
        }
        scan.login = true;
        assert!(scope().validate(&scan).is_err());
        scan.login = false;
        for root in [
            "http://intranet",
            "https://localhost",
            "http://127.0.0.1",
            "https://intranet.lan",
            "https://x.local.",
            "https://[::1]",
            "https://a.hotmart.com",
            "https://acervo.org/user/settings",
            "https://acervo.org/?session=x",
        ] {
            scan.url = root.into();
            assert!(!allowed_root(&scan), "{root}");
        }
    }
    #[test]
    fn dns_may_not_reach_local_or_reserved_networks() {
        for ip in [
            "0.0.0.0",
            "10.1.2.3",
            "100.64.3.4",
            "127.0.0.1",
            "169.254.169.254",
            "172.18.1.2",
            "192.168.0.1",
            "192.0.2.1",
            "198.18.1.1",
            "203.0.113.20",
            "224.1.1.3",
            "::",
            "::1",
            "::ffff:127.0.0.1",
            "2002:7f00:1::",
            "fc00::1",
            "fe80::1",
            "2001:db8::a",
        ] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip}");
        }
        assert!(public_ip("93.184.216.34".parse().unwrap()));
        assert!(public_ip("2606:4700:4700::1111".parse().unwrap()));
    }
    #[test]
    fn late_file_survives_full_image_gallery() {
        let mut html = (0..4100)
            .map(|i| format!(r#"<img src="{i}.jpg">"#))
            .collect::<String>();
        html.push_str(r#"<a href="manual.pdf">Manual</a><video src="aula.mp4"></video>"#);
        let url = web_url("https://acervo.org/mapas").unwrap();
        let page = parse(&url, &html, &scope()).unwrap();
        assert!(page.limited && page.files.len() == MAX_FILES);
        assert!(page.files.iter().any(|f| f.name == "manual.pdf"));
        assert!(page.files.iter().any(|f| f.name == "aula.mp4"));
    }

    #[test]
    fn read_only_static_links_and_filter_unknown_size() {
        let data = r#"<base href="/public/"><a href="rotas.pdf" data-size="2048"></a><a href="um.pdf" data-size="80"></a>
        <a href="anexo" download="guia.pdf"></a><a href="http://127.0.0.1/file.pdf"></a><a href="bad.pdf?session=s"></a>
        <video src="video.mp4"><source src="video.m3u8"></video><audio src="blob:foo"></audio>
        <img srcset="thumb.webp 320w, foto.webp 1440w"><a href="chunk.m4s"></a>
        <a href="/a/logout/file.zip"></a><a href="https://cdn.acervo.org/midia.mp3?q=1"></a>
        <form><a href="formulario.pdf"></a></form><script>fetch("script.pdf")</script>"#;
        let url = web_url("https://acervo.org/mapas").unwrap();
        let items = parse(&url, data, &scope()).unwrap().files;
        assert_eq!(items.len(), 6, "{items:?}");
        assert!(items.iter().all(|i| i.local && i.found_on == url.as_str()));
        assert_eq!(items[0].url, "https://acervo.org/public/rotas.pdf");
        assert_eq!(items[1].name, "guia.pdf");
        let photos = items
            .iter()
            .filter(|f| f.kind == "image")
            .collect::<Vec<_>>();
        assert_eq!(photos.len(), 2);
        assert_eq!(photos[0].family, photos[1].family);
        assert_ne!(photos[0].family, "");
        assert_eq!(photos[1].width, 1440);
        let mut req = scope();
        req.include_unknown = false;
        req.kinds.push("document".into());
        assert_eq!(parse(&url, data, &req).unwrap().files.len(), 1);
        assert!(
            parse(
                &url,
                r#"<input type="password"><a href="private.pdf">a</a>"#,
                &scope()
            )
            .is_err()
        );
    }
}
