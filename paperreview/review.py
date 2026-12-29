"""Replay review data and produce suggestions for explicit author approval."""
import base64
from bisect import bisect_right
from datetime import datetime
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import tempfile
import unicodedata

from .geometry import region_images
from .sources import read_sources


MAX_BYTES = 16 * 1024 * 1024
TYPES = {"replace": "替换", "strike": "删除", "highlight": "高亮",
         "comment": "批注", "area": "框选"}
TEXT_FIELDS = ("quote", "replacement", "comment", "context")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique_keys(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "JSON 中有重复字段。")
    return obj


def check_time(value, field):
    require(isinstance(value, str) and "T" in value, f"{field} 缺少时间。")
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value), f"{field} 时间格式错误。")
    try:
        datetime.fromisoformat(value.removesuffix("Z"))
    except ValueError:
        raise ValueError(f"{field} 不是 ISO 8601 时间。") from None


def validate(data, expected):
    require(isinstance(data, dict) and data.get("schema") == "paperreview/v1",
            "请导入审阅网页导出的 paperreview/v1 文件。")
    doc = data.get("document")
    require(isinstance(doc, dict) and doc.get("name") == expected["name"]
            and type(doc.get("pages")) is int and doc["pages"] == expected["pages"],
            "文件名或页数与这份稿件不符。")
    require(doc.get("sha256") == expected["sha256"], "PDF 版本不匹配，请核对送审原件。")
    require(doc.get("sourceSha256") == expected["sourceSha256"],
            "LaTeX 源稿版本不匹配，请核对送审时的源码。")
    require(doc.get("layerSha256") == expected["layerSha256"], "文字索引版本不一致。")
    require("sourceSha256" in doc, "缺少源码版本字段。")
    check_time(data.get("exportedAt"), "导出时间")
    items = data.get("annotations")
    require(isinstance(items, list) and len(items) <= 3000, "审阅记录需为数组且最多 3000 条。")
    seen = set()
    for i, item in enumerate(items, 1):
        require(isinstance(item, dict), f"第 {i} 条记录格式错误。")
        key = item.get("id")
        require(isinstance(key, str) and re.fullmatch(r"R(?:[0-9]{3}|[1-9][0-9]{3,5})", key)
                and key != "R000" and key not in seen, f"第 {i} 条编号无效或重复。")
        seen.add(key)
        kind = item.get("type")
        require(isinstance(kind, str) and kind in TYPES, f"{key} 类型无效。")
        require(type(item.get("page")) is int and 1 <= item["page"] <= doc["pages"],
                f"{key} 页码无效。")
        for field in TEXT_FIELDS:
            value = item.get(field)
            require(isinstance(value, str) and len(value.encode("utf-16-le")) <= 40000, f"{key} {field} 格式或长度无效。")
            value.encode("utf-8")  # Reject unpaired escaped surrogates.
        for field in ("createdAt", "updatedAt"):
            check_time(item.get(field), f"{key} {field}")
        require(kind == "area" or item["quote"].strip(), f"{key} 缺少原文。")
        require(kind != "replace" or item["replacement"].strip(), f"{key} 缺少替换文字。")
        require(kind != "comment" or item["comment"].strip(), f"{key} 缺少批注。")
        require(kind == "replace" or not item["replacement"], f"{key} 类型不能携带替换文字。")
        rects = item.get("rects")
        require(isinstance(rects, list) and 1 <= len(rects) <= 1000, f"{key} 缺少选区或选区过多。")
        for rect in rects:
            require(isinstance(rect, list) and len(rect) == 4 and all(
                type(v) in (float, int) and 0 <= v <= 1.000001 and math.isfinite(v)
                for v in rect), f"{key} 选区坐标无效。")
            x, y, w, h = rect
            require(w > 0 and h > 0 and x + w <= 1.000001 and y + h <= 1.000001,
                    f"{key} 选区越出页面或为空。")
    nxt = data.get("nextId")
    require(type(nxt) is int and max((int(k[1:]) for k in seen), default=0) < nxt <= 1000000,
            "nextId 无效，可能导致编号冲突。")


def words(text):
    text = unicodedata.normalize("NFKC", text).casefold().replace("\u00ad", "")
    # Chinese text has no mandatory word spaces. Preserve each Han character.
    return re.findall(r"[\u3400-\u9fff]|[^\W\d_\u3400-\u9fff]+|[0-9]+(?:\.[0-9]+)?", text)


def safe_name(text):
    return text.translate(str.maketrans({"<": "‹", ">": "›", "[": "［", "]": "］",
                                        "\n": " ", "\r": " ", "`": "ʼ"}))


class Manuscript:
    """Conservative line hints for this paper, never a TeX parser or patcher."""

    def __init__(self, sources):
        self.main_name = safe_name(sources[0][0]) if sources else ""
        self.multi = len(sources) > 1
        self.macros = {}
        self.labels = {}
        self.tokens = []
        self.starts = []
        self.locations = {}
        self.graphics = {}
        self.figures = {}
        for filename, tex in sources:
            if self.starts:
                self.tokens.append("\x00")  # A phrase cannot cross a file boundary.
            self.add_file(safe_name(filename), tex)
        self.flat = " " + " ".join(self.tokens) + " "
        self.offsets = [i for i, ch in enumerate(self.flat) if ch == " "]

    def add_file(self, filename, tex):
        body = r"\begin{document}" not in tex
        figures, figure_label = [], None
        for lineno, raw in enumerate(tex.splitlines(), 1):
            num = len(self.starts) + 1
            self.locations[num] = filename, lineno
            self.starts.append(len(self.tokens))
            line = re.split(r"(?<!\\)%", raw, 1)[0]
            if re.search(r"\\begin\{figure\*?\}", line):
                figures, figure_label = [], None
            if label := re.search(r"\\label\{([^}]+)\}", line):
                self.labels[label[1]] = num
                if label[1].startswith("fig:"):
                    figure_label = label[1]
            for image in re.findall(r"\\includegraphics\*?(?:\[[^\]]*\])?\s*\{([^{}]+)\}", line):
                filename_hint = safe_name(image)
                figures.append((filename_hint, num))
                if found := re.fullmatch(r"(?:f|fig|figure)[-_]?0*(\d+)", Path(image).stem, re.I):
                    self.graphics.setdefault(str(int(found[1])), []).append((filename_hint, num))
            if figure_label and re.search(r"\\end\{figure\*?\}", line):
                self.figures[figure_label] = figures
            if macro := re.match(r"\\newcommand\{\\(\w+)\}\{(\d+\.\d+)\}", line):
                self.macros[macro[1]] = (macro[2], num, [])
            body = body or r"\begin{document}" in line
            if not body:
                continue
            for name, (value, _, uses) in self.macros.items():
                if "\\" + name in line:
                    line, count = re.subn(r"\\" + name + r"\b", value, line)
                    if count:
                        uses.append(num)
            line = re.sub(r"\\(?:label|ref|cite|includegraphics|input|include)(?:\[[^\]]*\])?\{[^}]*\}",
                          " ", line)
            self.tokens.extend(words(re.sub(r"\\[A-Za-z]+", " ", line)))

    def position(self, start, end=None):
        filename, line = self.locations[start]
        prefix = f"`{filename}` " if self.multi else ""
        last = self.locations[end][1] if end is not None else line
        suffix = f"–{last}" if last != line else ""
        return f"{prefix}第 {line}{suffix} 行"

    def locate(self, quote, context):
        if not self.main_name:
            return "未提供源文件。请对照原 PDF 定位。"
        # Match whole words across source lines. Extend around repeated phrases
        # only if the quoted words also occur within the supplied context.
        terms = words(quote)
        if not terms:
            return "未匹配到可检索的原文，请对照 PDF 人工定位。"
        needle = " " + " ".join(terms) + " "
        if needle not in self.flat:
            # A PDF may split “recomputes” as “re- computes”. First try
            # literal token boundaries to preserve real hyphenated words.
            joined = re.sub(r"(?<=[a-z])[-‐]\s*(?=[a-z])", "", quote)
            if joined != quote:
                return "合并可能的断行连字符后，" + self.locate(joined, context)
            return "未匹配到连续原文，请检查断词、公式、引用或图中文字，人工定位。"
        around = " " + " ".join(words(context)) + " "
        if self.flat.count(needle) > 1 and needle in around:
            left, _, right = around.partition(needle)
            for n in (8, 4, 2, 1):
                extra = " ".join(left.split()[-n:]) + needle + " ".join(right.split()[:n])
                candidate = " " + extra.strip() + " "
                if candidate != needle and self.flat.count(candidate) == 1:
                    start = self.flat.index(candidate) + candidate.index(needle)
                    return self.line_hint(start, len(terms)) + "（原文及上下文匹配）。"
        first = self.flat.find(needle)
        second = self.flat.find(needle, first + 1)
        if second >= 0:
            examples = ""
            if self.multi:
                examples = "，例如" + "、".join(self.line_hint(i, len(terms)) for i in (first, second))
            return f"原文有多处匹配{examples}，请对照页码和上下文人工定位。"
        return self.line_hint(first, len(terms)) + "（原文匹配，需核对页码）。"

    def line_hint(self, offset, length):
        first = bisect_right(self.offsets, offset) - 1
        start = bisect_right(self.starts, first)
        end = bisect_right(self.starts, first + length - 1)
        return "候选" + self.position(start, end)

    def warnings(self, quote):
        terms = set(words(quote))
        for name, (value, definition, uses) in self.macros.items():
            if value in terms and len(uses) > 1:
                touched = ("、".join(self.position(num) for num in uses) if self.multi
                           else f"第 {'、'.join(map(str, uses))} 行")
                yield (f"数值 {value} 来自共享宏 `\\{name}`（{self.position(definition)}），"
                       f"影响{touched}。请核实数据依据及所有引用处。")


def page_labels(source, master):
    """The optional .aux may predate the paper. Corroborate it with PDF text
    and a TeX label, and still mark the result as a candidate.
    """
    labels = {}
    if master is None:
        return labels
    main_aux = master.with_suffix(".aux")
    for aux in (main_aux, master.parent / ".build" / main_aux.name):
        if aux.is_file():
            pattern = r"\\newlabel\{((eq|fig|tab):[\w:-]+)\}\{\{([\dA-Z.]+)\}\{(\d+)\}"
            for key, kind, number, page in re.findall(pattern, aux.read_text(encoding="utf-8", errors="replace")):
                if key in source.labels:
                    hint = f"`{key}` {source.position(source.labels[key])}"
                    for image, line in source.figures.get(key, []):
                        hint += f" `{image}` {source.position(line)}"
                    labels[(int(page), kind, number)] = hint
            break
    return labels


def verify_segments(item, pages):
    """Replay browser text slices against the author's PDF index.

    JS offsets count UTF-16 code units, including a pair for non-BMP glyphs.
    Area annotations are checked separately against nearby page content.
    """
    if item["type"] == "area":
        require("segments" not in item and "visibleQuote" not in item and not item["quote"]
                and len(item["rects"]) == 1, "框选数据无效。")
        x, y, w, h = item["rects"][0]
        nearby = [row["t"] for row in pages[item["page"] - 1]["lines"]
                  if y-.018 < row["y"] < y+h+.04 and row["x"][-1] > x and row["x"][0] < x+w]
        require(item["context"] == cut_text(" ".join(nearby), 1200), "框选附近原文不符。")
        return
    require("segments" in item, "非框选记录缺少文字片段。")
    key, page, segments = item["id"], item["page"], item["segments"]
    require(item["type"] != "area", f"{key} 框选批注不应携带文字片段。")
    require(isinstance(segments, list) and len(segments) == len(item["rects"]),
            f"{key} 文字片段与选区数量不一致。")
    require(isinstance(pages, list) and page <= len(pages) and isinstance(pages[page - 1], dict)
            and isinstance(pages[page - 1].get("lines"), list),
            f"{key} 缺少匹配的 PDF 文字索引，请核对原审阅网页。")
    rows = pages[page - 1]["lines"]
    parts, merged = [], []
    previous = -1
    for segment, rect in zip(segments, item["rects"]):
        require(isinstance(segment, list) and len(segment) == 3
                and all(type(n) is int for n in segment), f"{key} 文字片段格式无效。")
        index, start, end = segment
        require(previous < index < len(rows), f"{key} 文字行号或顺序无效。")
        row = rows[index]
        encoded = row["t"].encode("utf-16-le")
        xs = row["x"]
        require(0 <= start < end < len(xs) and len(xs) == len(encoded) // 2 + 1,
                f"{key} 文字范围超出 PDF 行边界。")
        try:
            text = encoded[start * 2:end * 2].decode("utf-16-le")
        except UnicodeDecodeError:
            raise ValueError(f"{key} 选区截断了一个字符。") from None
        expected = (xs[start], row["y"], xs[end] - xs[start], row["h"])
        require(all(abs(actual - target) < 1e-6 for actual, target in zip(rect, expected)),
                f"{key} 选区坐标与 PDF 原文位置不一致。")
        if previous >= 0:
            require(row.get("c") == rows[previous].get("c"), f"{key} 文字选区跨栏。")
            join = rows[previous].get("join")
            if join == "soft" and merged[-1].endswith("-"):
                merged[-1] = merged[-1][:-1]
            elif join != "hard":
                merged.append(" ")
        parts.append(text)
        merged.append(text)
        previous = index
    first = segments[0][0]
    nearby = [r for r in rows[max(0, first-1):previous+2] if r["c"] == rows[first]["c"]]
    require(item["context"] == cut_text(text_of(nearby), 20000), f"{key} 上下文不符。")
    require(item.get("visibleQuote") == "\n".join(parts), f"{key} 可见引文与 PDF 选区不一致。")
    require(item["quote"] == "".join(merged).strip(), f"{key} 合并后的引文与 PDF 选区不一致。")


def area_hint(item, source, labels, pages):
    page = item["page"]
    x, y, w, h = item["rects"][0]
    cx, cy = x + w / 2, y + h / 2
    candidates = []
    rows = pages[page - 1]["lines"] if len(pages) >= page else []
    panels = [row["t"][:3] for row in rows if re.match(r"^\([a-z]\) ", row["t"])
              and y <= row["y"] + row["h"] / 2 <= y + h
              and x <= (row["x"][0] + row["x"][-1]) / 2 <= x + w]
    for row in rows:
        text = row["t"].strip()
        delta = row["y"] + row["h"] / 2 - cy
        if match := re.match(r"(?:Figure|Fig\.?|图)\s*(\d+(?:\.\d+)*|[A-Z]\.\d+)(?=[:.：\s]|$)", text, re.I):
            kind, name = "fig", "图"
            if not -0.05 <= delta <= 0.74:
                continue
        elif match := re.match(r"(?:Table|表)\s*(\d+(?:\.\d+)*|[A-Z]\.\d+)(?=[:.：\s]|$)", text, re.I):
            kind, name = "tab", "表"
            if not -0.45 <= delta <= 0.02:
                continue
        elif match := re.fullmatch(r"\(([A-Z.0-9]+)\)", text):
            kind, name = "eq", "公式"
            if abs(delta) > h / 2 + 0.025 or (row["x"][0] < 0.5) != (cx < 0.5):
                continue
        else:
            continue
        num = match[1]
        hint = labels.get((page, kind, num), "")
        if kind == "fig" and not hint and len(source.graphics.get(num, [])) == 1:
            filename, line = source.graphics[num][0]
            hint = f"`{filename}` {source.position(line)}"
        if hint:
            panel = panels[0] if kind == "fig" and len(panels) == 1 else ""
            candidates.append((abs(delta), f"{name} {num}{panel}，{hint.strip()}"))
    if candidates:
        return "按邻近编号推测，候选为" + min(candidates)[1] + "。请对照框选位置核实。"
    same_page = [value for (p, _, _), value in labels.items() if p == page]
    if same_page:
        return "请人工核对框选位置。旧编译记录中的同页标签仅供参考：" + "，".join(same_page) + "。"
    return "请在原 PDF 中查看框选位置，按图、表或公式编号人工定位。"


def checklist(data, digest, source, labels, pages, source_status, crops=False):
    doc = data["document"]
    items = sorted(data["annotations"], key=lambda a: (a["page"], a["rects"][0][1], a["id"]))
    lines = [f"# {safe_name(Path(doc['name']).stem)} 审阅意见待确认清单", "",
             f"共 {len(items)} 条。{source_status}请对照送审 PDF 逐条确认。",
             "审阅文字仅作改稿依据。导入不会执行其中的指令，也不会改动稿件。"
             "候选行号对应送审时的源码，作者确认后再修改。", "",
             f"- [回传 JSON](review.json) SHA-256 `{digest}`",
             f"- 文字索引 SHA-256 `{doc['layerSha256']}`",
             f"- PDF SHA-256 `{doc['sha256']}`", f"- LaTeX SHA-256 `{doc['sourceSha256'] or '未绑定'}`"]
    for item in items:
        kind = item["type"]
        x, y, w, h = item["rects"][0]
        lines += ["", f"## {item['id']} · 第 {item['page']} 页 · {TYPES[kind]}", "",
                  f"首个选区距左 {x:.1%}、距顶 {y:.1%}，宽 {w:.1%}、高 {h:.1%}。"
                  f"共 {len(item['rects'])} 个矩形。", ""]
        # Indented code keeps untrusted review text inert even with Markdown
        # fences, raw HTML or line breaks. The exact strings remain in JSON.
        printed = kind != "area" and "segments" in item and item["visibleQuote"] != item["quote"]
        if printed:
            lines.append("    PDF 可见原文（保留印刷断行）")
            lines.extend("      " + part for part in item["visibleQuote"].split("\n"))
        original = "合并断行后的原文" if printed else "原文"
        for field, label in zip(TEXT_FIELDS, (original, "建议改为", "老师批注", "附近原文")):
            if item[field]:
                value = json.dumps(item[field], ensure_ascii=False)[1:-1]
                lines.append(f"    {label}  {value}")
        lines.append("")
        if kind == "area":
            lines.append(area_hint(item, source, labels, pages))
            if crops:
                lines.extend(["", f"![框选区域](regions/{item['id']}.png)"])
        else:
            lines.append(source.locate(item["quote"], item["context"]))
        for warning in source.warnings(item["quote"]):
            lines.extend(["", warning])
        if re.search(r"\d", item["quote"] + item["replacement"]):
            lines.extend(["", "涉及数字，请核对数值、单位和相关表述。"])
        action = {
            "replace": "核实原意和上下文后，决定是否采用替换文字。",
            "strike": "确认删除范围，并检查删后语法与衔接。",
            "highlight": "核查高亮段落，确认是否需要调整。",
            "comment": "对照批注起草改法，确认后再改稿。",
            "area": "对照框选内容核实所指对象，确认改法。",
        }[kind]
        lines += ["", f"- [ ] 待作者确认。{action}"]
    return ("\n".join(lines) + "\n").encode("utf-8")




def cut_text(value, units):
    return value.encode("utf-16-le")[:units*2].decode("utf-16-le", errors="ignore")


def text_of(lines):
    joined = ""
    for i, row in enumerate(lines):
        if i:
            style = lines[i-1].get("join")
            if style == "soft" and joined.endswith("-"):
                joined = joined[:-1]
            elif style != "hard":
                joined += " "
        joined += row["t"]
    return joined.strip()


def load_review_page(page):
    """Read known data blocks only. Never execute submitted HTML or scripts."""
    raw = page.read_bytes()

    def block(key, kind="application/json"):
        tag = f'<script id="{key}" type="{kind}">'.encode("ascii")
        require(raw.count(tag) == 1, f"请使用原审阅 HTML。未找到唯一的 {key} 数据。")
        start = raw.index(tag) + len(tag)
        end = raw.find(b"</script>", start)
        require(end >= 0, "审阅网页数据不完整。")
        return raw[start:end]

    payload = json.loads(block("payload"), object_pairs_hook=unique_keys)
    require(isinstance(payload, dict) and isinstance(payload.get("doc"), dict), "稿件信息不完整。")
    doc = payload["doc"]
    require(isinstance(doc.get("name"), str) and doc["name"].lower().endswith(".pdf")
            and type(doc.get("pages")) is int and doc["pages"] > 0, "稿件信息无效。")
    require("sourceSha256" in doc and (doc["sourceSha256"] is None or (
        isinstance(doc["sourceSha256"], str) and re.fullmatch("[0-9a-f]{64}", doc["sourceSha256"]))),
        "缺少源文件版本信息。")
    index = block("index")
    pdf = base64.b64decode(block("pdf", "application/octet-stream"), validate=True)
    require(sha256(pdf).hexdigest() == doc.get("sha256"), "嵌入的 PDF 校验失败。")
    require(sha256(index).hexdigest() == doc.get("layerSha256"), "文字索引校验失败。")
    pages = json.loads(index, object_pairs_hook=unique_keys)
    require(isinstance(pages, list) and len(pages) == doc["pages"], "页数与文字索引不符。")
    return doc, pages, pdf


def save_once(path, data):
    """Do not overwrite anything, including a modified checklist or symlink."""
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(stream.name)
    try:
        with stream:
            stream.write(data)
        try:
            os.link(tmp, path)
        except FileExistsError:
            require(not path.is_symlink() and path.is_file() and path.read_bytes() == data,
                    f"{path.name} 已有不同内容，请用 --out 指定新位置。")
        except OSError:
            # Some removable media do not implement hard links. Exclusive
            # creation still prevents a concurrent writer being overwritten.
            with path.open("xb") as target:
                target.write(data)
    finally:
        tmp.unlink()


def collect(page, review, out, master=None, extra=(), original=None, crops=False):
    """Verify before writing any output. Existing user files remain untouched."""
    with review.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    require(len(raw) <= MAX_BYTES, "回传文件不能超过 16 MiB。")
    data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique_keys)
    expected, pages, pdf = load_review_page(page)
    validate(data, expected)
    if original:
        require(sha256(original.read_bytes()).hexdigest() == expected["sha256"], "给定 PDF 版本不一致。")
    source_hash, inputs = read_sources(master, extra)
    if expected["sourceSha256"] and source_hash:
        require(source_hash == expected["sourceSha256"], "源文件版本不一致，请选送审时的同一组文件。")
        status = "源文件版本一致。"
    else:
        status = ("送审时未绑定源码，行号仅作参考。" if source_hash else "未核对本地源码。")
    source = Manuscript(inputs)
    labels = page_labels(source, master)
    for item in data["annotations"]:
        verify_segments(item, pages)
    report = checklist(data, sha256(raw).hexdigest(), source, labels, pages, status, crops)
    outputs = [(out / "review.json", raw), (out / "待确认.md", report)]
    if crops:
        require(not (out / "regions").is_symlink(), "框选输出路径不能为符号链接。")
        outputs.extend((out / "regions" / name, image)
                       for name, image in region_images(pdf, data["annotations"]))
    for path, payload in outputs:
        require(not path.is_symlink() and (not path.exists() or path.is_file() and path.read_bytes() == payload),
                f"{path.name} 已有不同内容，请用 --out 指定新目录。")
    for path, payload in outputs:
        save_once(path, payload)
    return len(data["annotations"]), status
