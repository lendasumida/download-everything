// This JSON table is read by build.rs too. Keep the two readers in sync.
(() => {
  "use strict";
  const types=/* TABLE */{
  "aliases": {
    "jpeg": "jpg", "jfif": "jpg", "tif": "tiff", "apng": "png", "m4v": "mp4", "mpg": "mpeg",
    "oga": "ogg", "mid": "midi", "mjs": "js", "cjs": "js", "tgz": "gz", "tbz2": "bz2"
  },
  "formats": {
    "image": "jpg jpeg jfif png apng webp gif avif bmp svg ico tiff tif heic heif jxl raw psd ai eps cdr dng cr2 nef arw exr jp2",
    "video": "mp4 m4v webm mov avi flv mkv mpeg mpg ogv 3gp wmv m2ts mts mxf vob",
    "audio": "mp3 ogg oga m4a aac wav flac opus weba aiff wma midi mid ac3 alac amr",
    "document": "pdf doc docx ppt pptx xls xlsx csv odt ods odp rtf txt epub mobi md azw azw3 pages numbers keynote ps",
    "archive": "zip 7z rar tar gz bz2 xz zst tgz iso cab lz lzma tbz2",
    "subtitle": "srt vtt ass ssa sub ttml sbv lrc dfxp",
    "font": "ttf otf woff woff2 eot ttc",
    "script": "js mjs cjs jsx wasm tsx map",
    "style": "css scss sass less",
    "data": "xml json jsonl webmanifest rss atom geojson yaml yml ics vcf gltf",
    "page": "htm html xhtml",
    "other": "exe msi msix apk xpi crx dmg pkg deb rpm bin torrent obj stl blend step dwg dxf fbx glb 3mf unitypackage aab safetensors ckpt onnx pkl tflite gguf parquet npz npy nupkg"
  },
  "mime": {
    "application/pdf": "pdf",
    "application/epub+zip": "epub",
    "application/zip": "zip",
    "application/x-zip-compressed": "zip",
    "application/x-7z-compressed": "7z",
    "application/x-rar-compressed": "rar",
    "application/gzip": "gz",
    "application/rtf": "rtf",
    "application/msword": "doc",
    "application/vnd.ms-excel": "xls",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.oasis.opendocument.text": "odt",
    "application/vnd.oasis.opendocument.spreadsheet": "ods",
    "image/svg+xml": "svg",
    "image/jpeg": "jpg",
    "image/x-icon": "ico",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/x-wav": "wav",
    "audio/webm": "weba",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/x-msvideo": "avi",
    "video/x-m4v": "m4v",
    "text/vtt": "vtt",
    "application/x-subrip": "srt",
    "text/csv": "csv",
    "application/vnd.apple.mpegurl": "m3u8",
    "application/x-mpegurl": "m3u8",
    "application/dash+xml": "mpd",
    "application/wasm": "wasm",
    "text/css": "css",
    "text/javascript": "js",
    "application/javascript": "js",
    "application/vnd.ms-fontobject": "eot",
    "application/font-woff": "woff",
    "application/ttml+xml": "ttml",
    "application/mpegurl": "m3u8",
    "audio/mpegurl": "m3u8",
    "audio/x-mpegurl": "m3u8",
    "application/x-gzip": "gz",
    "application/x-tar": "tar",
    "application/vnd.rar": "rar",
    "application/vnd.oasis.opendocument.presentation": "odp",
    "image/vnd.microsoft.icon": "ico",
    "video/x-flv": "flv",
    "video/ogg": "ogv",
    "audio/x-flac": "flac",
    "audio/wave": "wav",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
    "audio/wav": "wav",
    "image/webp": "webp",
    "image/png": "png",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/bmp": "bmp",
    "application/postscript": "ps",
    "application/zstd": "zst",
    "application/x-xz": "xz"
  }
}/* END TABLE */;
  const byExt=new Map(Object.entries(types.formats).flatMap(([kind,names])=>names.split(" ").map(e=>[e,kind])));
  const canonical=ext=>Object.hasOwn(types.aliases,ext)?types.aliases[ext]:ext;
  const cleanMime=m=>String(m||"").split(";",1)[0].trim().toLowerCase();
  const suffix=name=>String(name).match(/\.([a-z0-9]{1,16})$/i)?.[1].toLowerCase()||"";
  const html=m=>["text/html","application/xhtml+xml"].includes(cleanMime(m));
  function declared(value) {
    const mime=cleanMime(value);
    if (Object.hasOwn(types.mime,mime)) return types.mime[mime];
    const [kind,subtype]=mime.split("/");
    return ["audio","video","image","font"].includes(kind) && byExt.get(subtype)===kind ? subtype:"";
  }
  function filenameOf(disposition) {
    let name="";
    const star=disposition.match(/(?:^|;)\s*filename\*\s*=\s*"?utf-8'[^']*'([^";]+)/i);
    if (star) {try{name=decodeURIComponent(star[1].trim());}catch{/* use filename */}}
    const quoted=disposition.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
    name||=quoted?.[1]||quoted?.[2]||"";
    return name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,200);
  }
  function classifyResponse({url,mime,disposition=""}) {
    const type=cleanMime(mime);
    if (!url || url.length>8192 || html(type) ||
        /^https?:\/\/(?:[^/]+\.)?googlevideo\.com\/|\/videoplayback\b|\.(?:m4s|ts|cmfv|cmfa|key|ism|m3u)(?:[?#]|$)/i.test(url) ||
        /(?:mp2t|iso\.segment)/i.test(type)) return null;
    const fromType=declared(type);
    if (["m3u8","mpd"].includes(fromType) || /\.(?:m3u8|mpd)(?:[?#]|$)/i.test(url)) {
      return {kind:"",ext:fromType==="mpd" || /\.mpd(?:[?#]|$)/i.test(url)?"mpd":"m3u8",filename:"",stream:true};
    }
    const filename=filenameOf(disposition.slice(0,4096));
    const fromName=suffix(filename);
    if (fromName && fromType && canonical(fromName)!==canonical(fromType)) return null;
    const attachment=/^\s*attachment\b/i.test(disposition);
    const ext=byExt.has(fromName)?fromName:fromType;
    const kind=byExt.get(ext) || (attachment||filename?"other":"");
    if (!kind || kind==="page") return null;
    return {kind,ext,filename,stream:false};
  }
  globalThis.__deFiles={byExt,declared,html,classifyResponse,filenameOf,suffix};
})();
