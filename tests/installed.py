"""Read-only check for a Firefox upgrade still targeting an old Windows app."""
import hashlib
import json
import os
from pathlib import Path
import winreg
import zipfile


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").digest()


def check():
    root = Path(__file__).resolve().parents[1]
    version = json.loads((root / "firefox/manifest.json").read_text("utf-8"))["version"]
    package = root / "outputs" / version
    host = "br.download_everything.firefox"
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Software\\Mozilla\\NativeMessagingHosts\\" + host) as key:
        registration = Path(winreg.QueryValueEx(key, "")[0])
    info = json.loads(registration.read_text("utf-8"))
    assert info["name"] == host and info["type"] == "stdio"
    assert "download-everything@local.app" in info["allowed_extensions"]
    exe = Path(info["path"])
    print("Firefox ->", exe)
    assert digest(exe) == digest(package / "Download Everything.exe"), (
        f"Firefox is not launching the packaged Windows app {version}."
    )
    folder = Path(os.environ["LOCALAPPDATA"]) / "DownloadEverything/Firefox"
    expected = digest(package / "Download-Everything.zip")
    candidates = (folder / "Download-Everything.zip", folder / f"Download-Everything-{version}.zip")
    for active in candidates:
        try:
            if digest(active) == expected:
                break
        except (FileNotFoundError, PermissionError):
            continue
    else:
        raise AssertionError("Stale Firefox extension supplied by the app")
    print("Extension ZIP ->", active)
    with zipfile.ZipFile(active) as addon:
        assert json.loads(addon.read("manifest.json"))["version"] == version
        assert addon.testzip() is None
    for tool in ["yt-dlp.exe", "node.exe", "ffmpeg.exe", "ffprobe.exe","gallery-dl.exe"]:
        assert digest(exe.parent / "video" / tool) == digest(package / "video" / tool), f"Unexpected {tool}"
    print("OK  Windows app, native host, Firefox ZIP and media tools for", version)


if __name__ == "__main__":
    check()
