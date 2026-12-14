"""Build the local Windows package from the release binary and staged media tools."""
from pathlib import Path
from hashlib import sha256
import json
import shutil
import tomllib
import zipfile

ROOT=Path(__file__).resolve().parents[1]
RELEASE=ROOT/"target/x86_64-pc-windows-msvc/release"
VERSION=json.loads((ROOT/"firefox/manifest.json").read_text("utf-8"))["version"]
APP=ROOT/"outputs"/VERSION
TOOLS=APP/"video"
BINARY=RELEASE/"download-everything.exe"
PACKAGE=ROOT/"outputs"/f"Download-Everything-{VERSION}-Windows.zip"
CHECKS={
    "yt-dlp.exe":"4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6",
    "node.exe":"f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb",
    "gallery-dl.exe":"93b935caee40296ce1d0a0498bd8cd711d9da77502e7c213bef2db6e1a9655b7",
}
def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def stage():
    assert tomllib.loads((ROOT/"Cargo.toml").read_text("utf-8"))["package"]["version"]==VERSION
    exe=BINARY.read_bytes()
    extension=next(p for p in RELEASE.glob("build/**/out/firefox.zip") if p.read_bytes() in exe)
    with zipfile.ZipFile(extension) as z:
        assert z.testzip() is None
        assert set(z.namelist())=={p.name for p in (ROOT/"firefox").iterdir() if p.is_file()}
        for name in z.namelist():
            assert z.read(name)==(ROOT/"firefox"/name).read_bytes(),name
        assert b"br.download_everything.firefox" in z.read("background.js")
        assert b"br.download_everything.test" not in z.read("background.js")
        for script in ("materials.js","watch.js","lesson.js"):
            assert b"127.0.0.1" not in z.read(script)
    for path,hash_value in CHECKS.items():
        assert digest(TOOLS/path)==hash_value,path
    ffmpeg=ROOT/".tools/media/ffmpeg-lgpl.zip"
    assert digest(ffmpeg)=="af960afd99a35cda42f7e7e26679b8d3eb7e08e03fcd91320fcfc2d62401f791"
    with zipfile.ZipFile(ffmpeg) as original:
        for entry in original.namelist():
            part=Path(entry)
            if part.parent.name=="bin" and (part.suffix==".dll" or part.name in ("ffmpeg.exe","ffprobe.exe")):
                assert digest(TOOLS/part.name)==sha256(original.read(entry)).hexdigest(),part
                CHECKS[part.name]=digest(TOOLS/part.name)
    shutil.copyfile(BINARY,APP/"Download Everything.exe")
    shutil.copyfile(extension,APP/"Download-Everything.zip")
    shutil.copyfile(ROOT/"ui/Lucide-LICENSE.txt",APP/"Lucide-LICENSE.txt")
    files=[APP/p for p in ("Download Everything.exe","Download-Everything.zip","Lucide-LICENSE.txt","Leia-me.txt")]
    files.extend(TOOLS/p for p in [*CHECKS,"Componentes.txt","FFmpeg-LICENSE.txt","GPL-3.0.txt","Node-LICENSE.txt","gallery-dl-LICENSE.txt",
                                      "yt-dlp-LICENSE.txt","yt-dlp-THIRD_PARTY_LICENSES.txt"])
    with zipfile.ZipFile(PACKAGE,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=5) as out:
        for file in files:
            assert file.stat().st_size>0 and file.resolve().is_relative_to(APP.resolve())
            out.write(file,"Download Everything "+VERSION+"/"+file.relative_to(APP).as_posix())
    with zipfile.ZipFile(PACKAGE) as z:
        assert z.testzip() is None and len(z.namelist())==len(files)
    print("Verified release",VERSION,len(files),"files",PACKAGE.stat().st_size,"bytes")
    print("SHA256",digest(PACKAGE))

if __name__=="__main__":
    stage()
