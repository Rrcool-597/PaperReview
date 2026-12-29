"""Read explicitly selected source files. Never run TeX or other subprocesses."""
from pathlib import Path
import re
import warnings

from .pack import digest

# Only literal references are followed, and only below the main file's directory.
INPUT = re.compile(r"\\(input|include|subfile|bibliography|addbibresource)(?![a-zA-Z@])"
                   r"\s*(?:\[[^\]]*\]\s*)?(?:\{([^{}]+)\}|([^\s{}]+))")


def read_sources(master=None, extra=()):
    root = master.resolve().parent if master else None
    collected = {}

    def visit(path, follow=False):
        path = path.resolve(strict=True)
        if path in collected:
            return
        if path.suffix.lower() not in {".tex", ".bib"} or not path.is_file():
            raise ValueError("源文件必须为 .tex 或 .bib 文件。")
        raw = path.read_bytes()
        text = raw.decode("utf-8-sig")
        label = path.relative_to(root).as_posix() if root and path.is_relative_to(root) else path.name
        collected[path] = (label, text, digest(raw))
        if not follow or path.suffix.lower() != ".tex":
            return
        stripped = re.sub(r"(?<!\\)%.*", "", text)
        for command, braced, bare in INPUT.findall(stripped):
            extension = ".bib" if command in {"bibliography", "addbibresource"} else ".tex"
            for value in (braced or bare).split(","):
                name = value.strip()
                if not name or re.search(r"[\\#$]", name) or Path(name).is_absolute():
                    warnings.warn("跳过动态或绝对路径引用，请按需用 --source 补充文件。", stacklevel=2)
                    continue
                if not name.lower().endswith(extension):
                    name += extension
                for base in (root, path.parent):
                    target = (base / name).resolve()
                    if target.is_relative_to(root) and target.is_file():
                        visit(target, True)
                        break
                else:
                    warnings.warn(f"未自动收集 {name}，请核对是否需要 --source。", stacklevel=2)

    if master:
        if master.suffix.lower() != ".tex":
            raise ValueError("--tex 需要 LaTeX 主文件。")
        visit(master, True)
    for path in extra:
        visit(path)
    hashes = sorted(h for name, text, h in collected.values())
    fingerprint = (digest("\n".join(hashes).encode()) if len(hashes) > 1
                   else hashes[0] if hashes else None)
    texts = [(label, body) for label, body, _ in collected.values()]
    return fingerprint, texts
