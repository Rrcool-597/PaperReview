"""Assemble single-file web applications. No build-time fetching or templating engine."""
import base64
import hashlib
import html
import json
from pathlib import Path
import re

from . import __version__

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
VENDOR = ROOT / "vendor"


def read(path):
    return path.read_text(encoding="utf-8")


def b64(data):
    return base64.b64encode(data).decode("ascii")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_script(data):
    # Do not allow data (including a file name or quoted PDF text) to close a script tag.
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")


def substitute(template, mapping):
    # One pass so a literal @@TOKEN@@ in a paper or title stays literal.
    return re.sub(r"@@([A-Z]+)@@", lambda m: mapping.get(m[1], m[0]), template)


def icons():
    return json.loads(read(VENDOR / "icons.json"))


def application_license():
    """The source tree and the installed wheel carry the same MIT notice."""
    if (ROOT.parent / "pyproject.toml").is_file() and (ROOT.parent / "LICENSE").is_file():
        return read(ROOT.parent / "LICENSE")
    from importlib.metadata import distribution
    notice = distribution("paperreview").read_text("licenses/LICENSE")
    if not notice:
        raise ValueError("Missing PaperReview license")
    return notice


def assets():
    notices = [application_license()]
    notices.extend(read(VENDOR / f"{name}-LICENSE.txt") for name in ("PDFjs", "data", "Lucide"))
    licenses = "\n\n".join(notices)
    return dict(BINARY=read(VENDOR / "data.json").strip(), LIB=b64((VENDOR / "pdf.min.mjs").read_bytes()),
                WORKER=b64((VENDOR / "pdf.worker.min.mjs").read_bytes()), LICENSES=licenses)


def app(folder, modules):
    code = "\n".join(read(WEB / name) for name in ("shared/digest.js", "shared/runtime.js", "shared/review.js"))
    code += "\n" + "\n".join(read(WEB / folder / name) for name in modules)
    if "</script" in code.lower():
        raise ValueError("Use an escaped closing tag in JavaScript source")
    return substitute(read(WEB / folder / "index.html"),
                      dict(CSS=read(WEB / folder / "style.css"), APP=code, VERSION=__version__))


def reader_template():
    return app("reader", ["reader.js", "ui.js", "tools.js", "files.js"])


def reader_html(filename, pdf, source_hash, pages, thumbs, outline):
    index = json_script(pages)
    doc = dict(name=filename, pages=len(pages), sha256=digest(pdf), sourceSha256=source_hash,
               layerSha256=digest(index.encode("utf-8")))
    payload = dict(doc=doc, thumbs=thumbs, outline=outline, glyphs=icons())
    return substitute(reader_template(), dict(**assets(), PDF=b64(pdf), INDEX=index,
                                              TITLE=html.escape(filename[:-4]), JSON=json_script(payload)))


def sample_app():
    """Use the bundled fictional example, never search user document directories."""
    folder = ROOT / "examples"
    if not folder.is_dir():
        folder = ROOT.parent / "examples"
    return author_html((folder / "sample.pdf").read_bytes(), (folder / "sample.tex").read_bytes())


def author_html(sample_pdf, sample_tex):
    # The author and reviewer share one copy of the PDF runtime and its notices.
    data = {"template": reader_template(), "glyphs": icons(),
            "pdf": b64(sample_pdf), "tex": b64(sample_tex)}
    return substitute(app("author", ["geometry.js", "collect.js", "author.js"]),
                      dict(**assets(), DATA=json_script(data)))
