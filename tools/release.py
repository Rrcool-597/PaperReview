"""Build local, reproducible archives from an explicit list of project files."""
import argparse
import base64
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from paperreview import __version__  # noqa: E402
from paperreview.pack import sample_app  # noqa: E402
from paperreview.review import save_once  # noqa: E402

SAMPLES = {
    "examples/sample.tex": "1e82f6b0d5c0dd0a1e8f345f7af1dba39f22374a8bd846120a3388e03e246ec8",
    "examples/sample.pdf": "e4e96e823c35855e66cd1a9f608b72fd59c7e0ec9f7c405088e9a9d0212aae1f",
}
NAME = f"PaperReview-{__version__}"


def source_files():
    manifest = ROOT / "tools" / "release-files.txt"
    files = {}
    for name in manifest.read_text("utf-8").splitlines():
        path = ROOT / name
        if (not name or name in files or Path(name).is_absolute() or path.resolve() != path
                or not path.is_file() or not path.resolve().is_relative_to(ROOT)):
            raise ValueError(f"Invalid release path: {name}")
        files[name] = path.read_bytes()
    for name, expected in SAMPLES.items():
        if sha256(files[name]).hexdigest() != expected:
            raise ValueError(f"Changed demo input: {name}. Review it before updating the manifest.")
    for name, data in files.items():
        if Path(name).suffix.lower() in {".tex", ".pdf", ".bib", ".html", ".json"}:
            allowed = {*SAMPLES, "paperreview/web/author/index.html", "paperreview/web/reader/index.html",
                       "package.json", "paperreview/vendor/data.json", "paperreview/vendor/icons.json"}
            if name not in allowed:
                raise ValueError(f"Unexpected document or JSON: {name}")
        if str(ROOT).encode() in data or str(Path.home()).encode() + b"/" in data:
            raise ValueError(f"Local path in {name}")
    return files


def zip_bytes(files, folder):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name, content in sorted(files.items()):
            info = ZipInfo(f"{folder}/{name}", date_time=(2000, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, content, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(stream) as check:
        if check.testzip() is not None or len(check.infolist()) != len(files):
            raise ValueError("Archive integrity check failed")
    return stream.getvalue()


def wheel(files):
    # Isolate packaging from local build products and personal documents.
    with TemporaryDirectory() as staging:
        directory = Path(staging)
        for name, data in files.items():
            dest = directory / name
            dest.parent.mkdir(exist_ok=True, parents=True)
            dest.write_bytes(data)
        env = dict(os.environ, PIP_DISABLE_PIP_VERSION_CHECK="1", PIP_NO_INDEX="1",
                   PIP_NO_CACHE_DIR="1", SOURCE_DATE_EPOCH="946684800")
        subprocess.run([sys.executable, "-m", "pip", "wheel", ".", "--no-deps",
                        "--no-index", "--no-build-isolation", "--wheel-dir", "dist", "--quiet"],
                       check=True, env=env, cwd=directory)
        result, = (directory / "dist").glob("*.whl")
        with ZipFile(result) as archive:
            expected = {name for name in files if name.startswith("paperreview/")}
            expected.update("paperreview/" + name for name in SAMPLES)
            actual = {name for name in archive.namelist() if ".dist-info/" not in name}
            notice, = (name for name in archive.namelist() if name.endswith(".dist-info/licenses/LICENSE"))
            if archive.read(notice) != files["LICENSE"]:
                raise ValueError("Wrong license in wheel")
            if actual != expected or archive.testzip() is not None:
                raise ValueError(f"Unexpected wheel files: {actual ^ expected}")
        return result.name, result.read_bytes()


def bundle(include_wheel):
    files = source_files()
    app = sample_app().encode("utf-8")
    block = app.split(b'<script id="config" type="application/json">', 1)[1].split(b"</script>", 1)[0]
    config = json.loads(block)
    for kind in ("pdf", "tex"):
        if base64.b64decode(config[kind], validate=True) != files[f"examples/sample.{kind}"]:
            raise ValueError("Unexpected embedded manuscript")
    if files["LICENSE"] not in app:
        raise ValueError("Missing MIT notice in author app")
    if b'<script id="pdf"' in app or b'<script id="index"' in app:
        raise ValueError("Expected author tool, found a manuscript")
    guide = files["docs/快速开始.md"].decode("utf-8").replace("**", "")
    guide = re.sub(r"^#+ ", "", guide, flags=re.MULTILINE)
    summary = re.sub(rb"\[([^]]+)\]\(paperreview/vendor/[^)]+\)", rb"\1 (see below)", files["THIRD_PARTY.md"])
    notices = b"\n\n".join(Path(name).name.encode() + b"\n\n" + files[name]
                            for name in sorted(files) if name.endswith("-LICENSE.txt"))
    portable = {
        "PaperReview.html": app,
        "LICENSE": files["LICENSE"],
        "快速开始.txt": ("\ufeff" + guide).encode("utf-8"),
        "THIRD_PARTY.txt": summary + b"\n\n" + notices,
        "docs/EN.md": files["docs/EN.md"],
        "docs/FORMAT.md": files["docs/FORMAT.md"],
        **{name: files[name] for name in SAMPLES},
    }
    portable["docs/EN.md"] = portable["docs/EN.md"].replace(b"../THIRD_PARTY.md", b"../THIRD_PARTY.txt")
    outputs = {
        "PaperReview.html": app,
        f"{NAME}-portable.zip": zip_bytes(portable, NAME),
        f"{NAME}-source.zip": zip_bytes(files, NAME + "-source"),
    }
    if include_wheel:
        name, content = wheel(files)
        outputs[name] = content
    outputs["SHA256SUMS"] = "".join(
        f"{sha256(data).hexdigest()}  {name}\n" for name, data in sorted(outputs.items())
    ).encode("utf-8")
    return outputs


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("-o", "--out", type=Path, default=ROOT / "dist", help="Output folder")
    args.add_argument("--wheel", action="store_true", help="Also build the Python wheel with installed tools")
    options = args.parse_args()
    outputs = bundle(options.wheel)
    for name, data in outputs.items():
        path = options.out / name
        if path.is_symlink() or path.exists() and (not path.is_file() or path.read_bytes() != data):
            args.error(f"{name} already exists and differs. Use --out with a fresh directory.")
    for name, data in outputs.items():
        save_once(options.out / name, data)
        print(f"{name}  {len(data):,} bytes")


if __name__ == "__main__":
    main()
