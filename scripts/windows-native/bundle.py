"""Build-time only: bind the installed sharp binaries to their source kit."""
import argparse
import concurrent.futures
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
LOCK = json.loads((HERE / "sources.json").read_bytes())
CACHE = ROOT / "vendor" / "windows-native"
ARCHIVE = "NATIVE-SOURCES.zip"
NOTICE = "NATIVE-NOTICES.txt"
SHARP = "@img/sharp-win32-x64"
DOCS = ["sources.json", "rebuild.cmd", "probe.cjs", "smoke.cjs", "README.txt"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(value, message):
    if not value:
        raise ValueError(message)


def check_name(name):
    require(re.fullmatch(r"[a-zA-Z0-9._+-]+(/[a-zA-Z0-9._+-]+)*", name)
            and not {".", ".."}.intersection(name.split("/")), "unsafe member name")


def fetch(item):
    name = item["path"]
    check_name(name)
    target = CACHE / PurePosixPath(name).name
    if target.exists():
        require(digest(target.read_bytes()) == item["sha256"], "bad cache: " + name)
        return
    # Never use an unverified mirror object, including moved release tags.
    for url in dict.fromkeys([item["url"], item.get("fallback", item["url"])]):
        require(url.startswith("https://"), "expected HTTPS")
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            part = Path(tmp) / "download"
            result = subprocess.run(["curl.exe", "-q", "--proto", "=https", "--proto-redir", "=https",
                                     "--max-time", "150", "--retry", "2", "-fsSL", url, "-o", str(part)])
            if result.returncode == 0 and digest(part.read_bytes()) == item["sha256"]:
                os.replace(part, target)
                return
    raise ValueError("source unavailable or changed: " + name)


def check_binding(resources):
    native = resources / "app.asar.unpacked/node_modules" / SHARP / "lib"
    for name, sha in LOCK["files"].items():
        check_name(name)
        require(digest((native / name).read_bytes()) == sha, "unexpected DLL or addon: " + name)
    mod = ROOT / "node_modules" / SHARP
    require(json.loads((mod / "package.json").read_bytes())["version"] == LOCK["sharp"], "sharp version")
    versions = {row["component"]: row["version"] for row in LOCK["artifacts"] if "component" in row}
    require(versions == json.loads((mod / "versions.json").read_bytes()), "incomplete native inventory")


def document(name):
    return (HERE / name).read_bytes().replace(b"\r\n", b"\n")


def members():
    for name in DOCS:
        yield name, document(name)
    for name in ["lgpl-3.0", "gpl-3.0", "mpl-2.0", "apache-2.0"]:
        yield "licenses/" + name + ".txt", (HERE.parent / "licenses" / (name + ".txt")).read_bytes()
    for row in LOCK["artifacts"]:
        name = row["path"]
        check_name(name)
        data = (CACHE / PurePosixPath(name).name).read_bytes()
        require(digest(data) == row["sha256"], "digest mismatch: " + name)
        if name.startswith("recipes/"):
            yield name, data
            continue
        if "component" in row:
            yield name, data
        # Keep original source archives intact. Copy only selected regular files;
        # the Windows development package's duplicate runtime DLL isn't needed.
        with tarfile.open(fileobj=io.BytesIO(data), mode="r|*") as archive:
            for file in archive:
                path = PurePosixPath(file.name)
                if not file.isfile() or len(path.parts) < 2:
                    continue
                if "component" in row:
                    top = len(path.parts) == 2 and re.match(
                        r"^(copying|licen[cs]e|notice|authors|copyright|patents|readme|legal)", path.name, re.I)
                    spdx = len(path.parts) == 3 and path.parts[1].lower() == "licenses"
                    gif = "/foreign/libnsgif/" in file.name and path.name in ("COPYING", "README.md")
                    if not (top or spdx or gif):
                        continue
                    label = "libnsgif" if gif else row["component"]
                    dest = "licenses/" + label + "/" + path.name
                else:
                    require(path.parts[0] == "package", "bad npm archive")
                    if path.suffix.lower() in (".dll", ".node", ".exe"):
                        continue
                    dest = ("dev/" if "-dev-" in name else "win/") + path.as_posix()
                check_name(dest)
                yield dest, archive.extractfile(file).read()


def build(resources):
    check_binding(resources)
    CACHE.mkdir(parents=True, exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, LOCK["artifacts"]))
    with tempfile.TemporaryDirectory(dir=resources) as tmp:
        stage = Path(tmp) / ARCHIVE
        seen = set()
        with zipfile.ZipFile(stage, "w", compression=zipfile.ZIP_STORED) as z:
            for name, data in members():
                require(name.lower() not in seen, "duplicate: " + name)
                seen.add(name.lower())
                z.writestr(zipfile.ZipInfo(name), data)
        os.replace(stage, resources / ARCHIVE)
    (resources / NOTICE).write_bytes(document("README.txt"))


def verify(resources):
    check_binding(resources)
    require((resources / NOTICE).read_bytes() == document("README.txt"), "missing source directions")
    with zipfile.ZipFile(resources / ARCHIVE) as z:
        seen = set()
        for name, data in members():
            require(z.read(name) == data, "different source file: " + name)
            seen.add(name)
        require(len(z.namelist()) == len(seen), "extra or duplicate entries")
        for name, sha in LOCK["inputs"].items():
            prefix = "win/package/" if name.startswith("lib/") else (
                "dev/package/" if name.startswith("include/") else "dev/package/cplusplus/")
            require(digest(z.read(prefix + name)) == sha, "MSVC input: " + name)
        require("licenses/libnsgif/COPYING" in seen, "missing embedded libnsgif license")
    print("Verified Windows native code, 28 components, recipes, notices and MSVC inputs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["build", "verify"])
    parser.add_argument("resources", type=Path)
    args = parser.parse_args()
    if args.mode == "build":
        build(args.resources)
    verify(args.resources)
