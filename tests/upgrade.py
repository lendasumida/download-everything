"""Exercise an upgrade while the old extension is mapped by a Windows reader."""
import _winapi
import mmap
import msvcrt
import os
from pathlib import Path
import subprocess

BUILD = Path(__file__).resolve().parents[1] / "target/debug"
EXE = BUILD / "download-everything.exe"
ZIP = BUILD / "de-integration/Firefox/Download-Everything.zip"


def extract():
    subprocess.run([EXE, "--extract-extension"], check=True, creationflags=subprocess.CREATE_NO_WINDOW)


def check():
    if b"br.download_everything.test" not in EXE.read_bytes():
        raise RuntimeError("Use cargo build --features probe for the isolated test")
    extract()
    expected = ZIP.read_bytes()
    ZIP.write_bytes(b"old-addon")
    try:
        share = 1 | 2 | 4  # FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE
        handle = _winapi.CreateFile(str(ZIP), _winapi.GENERIC_READ, share, 0, _winapi.OPEN_EXISTING, 0, 0)
        with os.fdopen(msvcrt.open_osfhandle(handle, os.O_RDONLY), "rb") as reader:
            with mmap.mmap(reader.fileno(), 0, access=mmap.ACCESS_READ) as old:
                extract()
                assert ZIP.read_bytes() == expected
                assert old[:] == ZIP.with_suffix(".zip.bak").read_bytes() == b"old-addon"
                # Two app upgrades before Firefox reloads. The old mapping
                # follows its backup and some readers deny replacing that file.
                with ZIP.with_suffix(".zip.bak").open("rb") as held:
                    ZIP.write_bytes(b"intermediate-addon")
                    extract()
                    assert ZIP.read_bytes() == expected, "second upgrade missed the original path"
                    assert held.read() == old[:] == b"old-addon"
                    assert not list(ZIP.parent.glob("*.tmp"))
        print("OK  Mapped ZIP preserved and updated at the original path")
        print("OK  Repeated upgrade with a locked previous backup")
    finally:
        extract()


if __name__ == "__main__":
    check()
