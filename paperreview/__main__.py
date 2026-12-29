"""Command-line entry points for unattended local use."""
import argparse
from pathlib import Path
import sys

from . import __version__
from .geometry import extract
from .pack import reader_html, sample_app
from .review import collect, save_once
from .sources import read_sources


def build(pdf, out, master=None, extra=()):
    if pdf.suffix.lower() != ".pdf" or out.suffix.lower() != ".html":
        raise ValueError("请选择 PDF 输入和 .html 输出文件。")
    raw = pdf.read_bytes()
    source_hash, inputs = read_sources(master, extra)
    vocabulary = "\n".join(body.casefold() for _, body in inputs)
    pages, thumbs, outline = extract(raw, vocabulary)
    document = reader_html(pdf.name, raw, source_hash, pages, thumbs, outline)
    save_once(out, document.encode("utf-8"))
    return len(pages), len(inputs), [i for i, page in enumerate(pages, 1) if not page["lines"]]


def arguments():
    parser = argparse.ArgumentParser(prog="paperreview", description="离线生成审阅网页，核对回传记录。")
    parser.add_argument("--version", action="version", version=f"PaperReview {__version__}")
    commands = parser.add_subparsers(dest="action", required=True)
    app = commands.add_parser("app", help="生成可双击使用的单文件制作工具")
    app.add_argument("-o", "--out", type=Path, default=Path("PaperReview.html"), help="输出制作工具 HTML 文件")
    create = commands.add_parser("build", help="生成离线审阅 HTML")
    create.add_argument("pdf", type=Path, help="原始 PDF")
    create.add_argument("-o", "--out", type=Path, required=True, help="输出 HTML 文件")
    read = commands.add_parser("collect", help="核对回传 JSON，生成待确认清单")
    read.add_argument("page", type=Path, help="送审时的 HTML 文件")
    read.add_argument("review", type=Path, help="批注 JSON 文件")
    read.add_argument("--pdf", type=Path, help="另行核对本地原始 PDF")
    read.add_argument("-o", "--out", type=Path, required=True, help="输出清单目录")
    read.add_argument("--crops", action="store_true", help="在清单内附上框选区域截图")
    for sub in (create, read):
        sub.add_argument("--tex", type=Path, help="主 .tex 文件，自动追踪其目录下的常规引用")
        sub.add_argument("--source", action="append", default=[], type=Path,
                         help="直接指定一个 .tex 或 .bib，可重复，不自动追踪")
    return parser.parse_args()


def main():
    args = arguments()
    try:
        if args.action == "app":
            if args.out.suffix.lower() != ".html":
                raise ValueError("请选择 .html 输出文件。")
            save_once(args.out, sample_app().encode("utf-8"))
            print(f"已生成 {args.out}，可在浏览器中离线打开。")
        elif args.action == "build":
            pages, count, blank = build(args.pdf, args.out, args.tex, args.source)
            print(f"已生成 {args.out}，共 {pages} 页，绑定 {count} 个源文件。")
            if blank:
                print("以下页面未识别到可选文字，请用框选。", *blank)
        else:
            count, status = collect(args.page, args.review, args.out, args.tex, args.source, args.pdf, args.crops)
            print(f"已核对 {count} 条记录。{status} 清单见 {args.out / '待确认.md'}。未修改稿件。")
    except Exception as exc:
        print(f"PaperReview 处理失败。{exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
