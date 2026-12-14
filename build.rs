use std::{env, fs, io::Write, path::PathBuf};
use zip::{ZipWriter, write::SimpleFileOptions};

fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    // Generate the Rust table from the exact input shipped to Firefox.
    // No parsing or allocating lookup tables on the hot path.
    let definitions = fs::read_to_string("firefox/file-types.js").unwrap();
    let raw = definitions
        .split_once("/* TABLE */")
        .unwrap()
        .1
        .split_once("/* END TABLE */")
        .unwrap()
        .0;
    let table: serde_json::Value = serde_json::from_str(raw).unwrap();
    let mut kinds =
        String::from("pub fn file_kind(ext:&str) -> Option<&'static str> {match ext {\n");
    for (kind, names) in table["formats"].as_object().unwrap() {
        for ext in names.as_str().unwrap().split_whitespace() {
            kinds.push_str(&format!("{ext:?} => Some({kind:?}),\n"));
        }
    }
    kinds.push_str("_ => None }}\n");
    kinds.push_str("pub fn canonical_ext(ext:&str) -> &str {match ext {\n");
    for (alias, ext) in table["aliases"].as_object().unwrap() {
        kinds.push_str(&format!("{alias:?} => {:?},\n", ext.as_str().unwrap()));
    }
    kinds.push_str("_ => ext }}\n");
    kinds.push_str("pub fn mime_ext(mime:&str) -> Option<&'static str> {match mime {\n");
    for (mime, ext) in table["mime"].as_object().unwrap() {
        kinds.push_str(&format!("{mime:?} => Some({:?}),\n", ext.as_str().unwrap()));
    }
    // Mirror the extension's direct subtype fallback without runtime parsing.
    for kind in ["image", "video", "audio", "font"] {
        for ext in table["formats"][kind].as_str().unwrap().split_whitespace() {
            let mime = format!("{kind}/{ext}");
            if table["mime"].get(&mime).is_none() {
                kinds.push_str(&format!("{mime:?} => Some({ext:?}),\n"));
            }
        }
    }
    kinds.push_str("_ => None }}\n");
    fs::write(out.join("file_types.rs"), kinds).unwrap();
    let mut zip = ZipWriter::new(fs::File::create(out.join("firefox.zip")).unwrap());
    for name in [
        "manifest.json",
        "background.js",
        "playback.js",
        "limits.js",
        "file-types.js",
        "lesson.js",
        "materials.js",
        "menus.js",
        "actions.js",
        "scan.js",
        "watch.js",
        "icon.svg",
        "acompanhar.html",
        "acompanhar.js",
    ] {
        println!("cargo:rerun-if-changed=firefox/{name}");
        let mut src = fs::read_to_string(format!("firefox/{name}")).unwrap();
        if env::var_os("CARGO_FEATURE_PROBE").is_some() {
            src = src.replace(
                "br.download_everything.firefox",
                "br.download_everything.test",
            );
            src = src.replace(
                "/* local video fixture */",
                r#"|| (host==="localhost" && new URL(href).pathname==="/quadro-video")"#,
            );
            // Only the disposable integration build accepts our loopback lesson fixture.
            src = src.replace(
                "/* local lesson fixture */",
                r#"|| (location.hostname === "127.0.0.1" && location.pathname === "/materiais")"#,
            );
            src = src.replace(
                "/* local lesson URL */",
                r#"|| (url.hostname === "127.0.0.1" && url.pathname === "/materiais")"#,
            );
        }
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(src.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    println!("cargo:rerun-if-changed=assets/icon.ico");
    println!("cargo:rerun-if-changed=assets/app.manifest");
    winresource::WindowsResource::new()
        .set("ProductName", "Download Everything")
        .set("FileDescription", "Download Everything")
        .set_icon("assets/icon.ico")
        .set_manifest_file("assets/app.manifest")
        .compile()
        .expect("Recursos do Windows");
}
