"""Refresh the local PDF.js assets from a known installation of pdfjs-dist."""
import argparse
import base64
import json
from pathlib import Path
import shutil

DEST = Path(__file__).resolve().parents[1] / "paperreview" / "vendor"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Path to an installed pdfjs-dist package")
    src = parser.parse_args().source
    if json.loads((src / "package.json").read_text("utf-8"))["version"] != "5.6.205":
        parser.error("Expected pdfjs-dist 5.6.205. Review the runtime API before upgrading.")
    groups = {
        "cMapUrl": sorted((src / "cmaps").glob("*.bcmap")),
        "standardFontDataUrl": sorted(p for p in (src / "standard_fonts").iterdir()
                                      if p.suffix in {".pfb", ".ttf"}),
        "wasmUrl": [src / "wasm" / name for name in ["jbig2.wasm", "openjpeg.wasm"]],
    }
    if not all(groups.values()):
        parser.error("Missing PDF.js resources")
    data = {group: {p.name: base64.b64encode(p.read_bytes()).decode() for p in paths}
            for group, paths in groups.items()}
    notices = [src / "cmaps" / "LICENSE", *sorted((src / "standard_fonts").glob("LICENSE*")),
               *sorted(p for p in (src / "wasm").glob("LICENSE*") if "QCMS" not in p.name)]
    (DEST / "data.json").write_bytes((json.dumps(data, indent=2) + "\n").encode())
    (DEST / "data-LICENSE.txt").write_bytes("\n\n".join(
        f"{p.parent.name}/{p.name}\n\n{p.read_text('utf-8')}" for p in notices).encode())
    for name in ["pdf.min.mjs", "pdf.worker.min.mjs"]:
        shutil.copyfile(src / "legacy" / "build" / name, DEST / name)
    shutil.copyfile(src / "LICENSE", DEST / "PDFjs-LICENSE.txt")


if __name__ == "__main__":
    main()
