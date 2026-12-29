"""Map selectable PDF text to per-character normalized page coordinates."""
import base64
from contextlib import closing
from io import BytesIO
import re
import statistics
import unicodedata


SCRIPT = str.maketrans("\ue231\ue234\ue238\ue23e", "ℰℋℒℛ")
SUPERSCRIPT = str.maketrans("0123456789−+", "⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺")
SUBSCRIPT = str.maketrans("0123456789−+", "₀₁₂₃₄₅₆₇₈₉₋₊")
CJK = re.compile(r"[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\U00020000-\U000323af]")


def clean_text(ch):
    # Compatibility normalisation across an entire line would change Chinese
    # punctuation, mathematical signs, superscripts and circled numbers.
    text = ch["text"]
    if "STIX" in ch["fontname"]:
        text = text.translate(SCRIPT)
    return "".join(unicodedata.normalize("NFKC", c)
                   if "\ufb00" <= c <= "\ufb06" or 0x1D400 <= ord(c) <= 0x1D7FF
                   else c for c in text)


def runs(page):
    # pdfTeX emits the two columns consecutively. A global sort by y, then
    # x would interleave them. Keep stream order and split on pen movement.
    run = []
    for ch in page.chars:
        if not ch["upright"] or not ch["text"].strip() or ch["width"] <= 0:
            continue
        if ch["text"].startswith("(cid:") or ch["size"] < 1:
            continue
        if run:
            prev = run[-1]
            size = max(prev["size"], ch["size"])
            # TeX places a dot or overbar before its base glyph, then moves
            # left. Keep that mark with the base instead of splitting prose.
            overlap = min(prev["x1"], ch["x1"]) - max(prev["x0"], ch["x0"])
            if (overlap > 0 and unicodedata.combining(prev["text"][0])
                    and abs(prev["matrix"][5] - ch["matrix"][5]) < .52 * size):
                run[-1] = dict(ch, text=ch["text"] + prev["text"])
                continue
            # A subscript and superscript after the same base can share x.
            # Allocate them adjacent halves of the single printed script box.
            if (len(run) >= 2 and overlap > .4 * min(ch["width"], prev["width"])
                    and size < .85 * run[-2]["size"]
                    and prev["matrix"][5] > run[-2]["matrix"][5] > ch["matrix"][5]
                    and "STIXMath" in prev["fontname"] and "STIXMath" in ch["fontname"]):
                left = min(prev["x0"], ch["x0"])
                right = max(prev["x1"], ch["x1"])
                mid = (left + right) / 2
                run[-1] = dict(prev, x0=left, x1=mid, width=mid-left)
                run.append(dict(ch, x0=mid, x1=right, width=right-mid))
                continue
            if (ch["x0"] < prev["x0"] + 0.01
                    or ch["x0"] - prev["x1"] > 0.95 * size
                    or abs(prev["matrix"][5] - ch["matrix"][5]) > 0.48 * size):
                yield run
                run = []
        run.append(ch)
    if run:
        yield run


def line(page, run):
    # Character origins are preferable to distributing a line uniformly.
    # Preserve offsets when expanding fi/ff ligatures and math alphabets.
    text = []
    positions = []
    prev = None
    reference = max(run, key=lambda c: c["size"])
    for ch in run:
        left = ch["x0"]
        s = clean_text(ch)
        # Do not turn mesh sizes such as 128³ into the decimal value 1283.
        if "STIXMath" in ch["fontname"] and ch["size"] < 0.85 * reference["size"]:
            offset = (ch["matrix"][5] - reference["matrix"][5]) / reference["size"]
            if offset > 0.24:
                s = s.translate(SUPERSCRIPT)
            elif offset < -0.1:
                s = s.translate(SUBSCRIPT)
        threshold = 0.108
        if prev and (CJK.search(prev["text"][-1]) or CJK.search(s[0])):
            threshold = 0.2
        if prev and (left - prev["x1"]) > threshold * min(prev["size"], ch["size"]):
            text.append(" ")
            positions.append(prev["x1"])
        text.append(s)
        positions.extend(left + ch["width"] * i / len(s) for i in range(len(s)))
        prev = ch
    positions.append(run[-1]["x1"])
    # Subscript and superscript glyphs shouldn't shift the entire row.
    top = statistics.median(ch["top"] for ch in run)
    height = statistics.median(ch["height"] for ch in run)
    x0, y0, x1, y1 = page.cropbox
    width = x1 - x0
    page_height = y1 - y0
    if top < y0 or top + height > y1:
        return None
    xs = [round((x-x0)/width, 6) for x in positions]
    if xs[0] < 0 or xs[-1] > 1 or any(a >= b for a, b in zip(xs, xs[1:])):
        return None
    value = "".join(text)
    if not value.isascii() and any(ord(c) > 65535 for c in value):
        # JS slices strings in UTF-16 code units. Equal x at the surrogate
        # boundary ensures a nearest-boundary hit always selects the first.
        xs = [x for c, x in zip(value, xs) for _ in range(1 + (ord(c) > 65535))] + [xs[-1]]
    return {"t": value, "x": xs,
            "y": round((top-y0) / page_height, 6), "h": round(height / page_height, 6),
            "c": 0}


def reading_order(lines):
    """Estimate a gutter from repeated left/right line extents on this page.

    Full-width rows delimit vertical sections. This also handles PDFs whose
    content stream alternates left/right on the same baseline.
    """
    ordered = sorted(lines, key=lambda l: (l["y"] + l["h"] / 2, l["x"][0]))
    prose = [l for l in ordered if l["x"][-1] - l["x"][0] >= .085
             and sum(ch.isalnum() for ch in l["t"]) >= 3]
    best, gutter = None, None
    for i in range(30, 71):
        x = i / 100
        left = [l for l in prose if l["x"][-1] <= x]
        right = [l for l in prose if l["x"][0] >= x]
        pairs = min(len(left), len(right))
        across = len(prose) - len(left) - len(right)
        if not pairs or across > pairs * 2:
            continue
        overlap = min(left[-1]["y"], right[-1]["y"]) - max(left[0]["y"], right[0]["y"])
        if overlap < -.006 or (pairs == 1 and not any(
                abs(a["y"]-b["y"]) < .006 for a in left for b in right)):
            continue
        rank = (pairs - across, overlap, -abs(x-.5))
        if best is None or rank > best:
            best, gutter = rank, x
    if gutter is None:
        return ordered
    result, cols = [], [[], []]
    for row in ordered:
        xs = row["x"]
        c = 1 if xs[-1] <= gutter else 2 if xs[0] >= gutter else 0
        row["c"] = c
        if c:
            cols[c-1].append(row)
        else:
            result.extend(cols[0] + cols[1])
            result.append(row)
            cols = [[], []]
    return result + cols[0] + cols[1]


def mark_hyphens(lines, vocabulary):
    # Preserve the printed hyphen in t and its character bounds. Use manuscript
    # vocabulary to decide whether the hyphen belongs in a multiline quote.
    for a, b in zip(lines, lines[1:]):
        if a["c"] != b["c"]:
            continue
        if CJK.search(a["t"][-1]) or CJK.search(b["t"][0]):
            a["join"] = "hard"
            continue
        left = re.search(r"([A-Za-z0-9]+)-$", a["t"])
        right = re.match(r"[A-Za-z0-9]+", b["t"])
        if not (left and right):
            continue
        first, second = left[1].casefold(), right[0].casefold()
        if first + "-" + second in vocabulary:
            a["join"] = "hard"
        elif first + second in vocabulary:
            a["join"] = "soft"
        else:
            # Unknown compound: preserve the visible hyphen rather than
            # silently deleting a character that may be part of the word.
            a["join"] = "hard"


def geometry(page, vocabulary):
    lines = []
    if page.cropbox != page.bbox:
        page = page.crop(page.cropbox, strict=False)
    for run in runs(page):
        row = line(page, run)
        if not row:
            continue
        lines.append(row)
    lines = reading_order(lines)
    for last, row in zip(lines, lines[1:]):
        # Short last lines of full-width captions remain in the same block.
        if last["c"] == 0 and row["c"] == 1:
            if (abs(last["x"][0] - row["x"][0]) < 0.003
                    and 0.9 < (row["y"] - last["y"]) / last["h"] < 1.45
                    and abs(row["h"] - last["h"]) < 0.0005):
                row["c"] = 0
    mark_hyphens(lines, vocabulary)
    return {"width": page.width, "height": page.height, "lines": lines}



def extract(pdf_bytes, vocabulary):
    """Read the same in-memory PDF for geometry, thumbnails and bookmarks."""
    try:
        import pdfplumber
        import pypdfium2 as pdfium
        import PIL  # noqa: F401
    except ImportError as exc:
        raise ValueError("生成审阅页需先安装 paperreview 的 pdf 依赖，详见 README。") from exc

    thumbs, outline, pages = [], [], []
    with pdfplumber.open(BytesIO(pdf_bytes)) as pdf, pdfium.PdfDocument(pdf_bytes) as render:
        if len(render) != len(pdf.pages) or not len(render):
            raise ValueError("无法核对 PDF 页数。")
        for i, page in enumerate(pdf.pages):
            row = geometry(page, vocabulary)
            page.close()
            with closing(render[i]) as surface:
                w, h = surface.get_size()
                if abs(w * row["height"] / (h * row["width"]) - 1) > .001:
                    raise ValueError(f"第 {i+1} 页的显示尺寸与文字索引不符。请用浏览器版生成。")
                scale = min(230 / w, 3200 / h)
                stream = BytesIO()
                with closing(surface.render(scale=scale)) as bitmap:
                    bitmap.to_pil().convert("RGB").save(stream, "JPEG", quality=82)
                thumbs.append(base64.b64encode(stream.getvalue()).decode("ascii"))
                row["width"], row["height"] = w, h
                pages.append(row)
        for mark in render.get_toc():
            dest = mark.get_dest()
            if dest and dest.get_index() is not None and 0 <= dest.get_index() < len(pages):
                outline.append([mark.level, mark.get_title(), dest.get_index()+1])
    return pages, thumbs, outline


def region_images(pdf_bytes, items):
    """Yield one PDF crop for each freehand area, in reader page coordinates."""
    try:
        import pypdfium2 as pdfium
        from PIL import ImageDraw
    except ImportError as exc:
        raise ValueError("导出框选截图需安装 pdf 依赖。") from exc
    with pdfium.PdfDocument(pdf_bytes) as pdf:
        for item in items:
            if item["type"] != "area":
                continue
            with closing(pdf[item["page"] - 1]) as page:
                scale = min(3, 3400 / max(page.get_size()))
                with closing(page.render(scale=scale)) as bitmap:
                    image = bitmap.to_pil().convert("RGB")
            x, y, w, h = item["rects"][0]
            W, H = image.size
            left, top, right, bottom = (round(x * W), round(y * H), round((x+w) * W), round((y+h) * H))
            margin = 40
            ImageDraw.Draw(image).rectangle((left, top, right, bottom), outline="#0b857b", width=3)
            cropped = image.crop((max(0, left-margin), max(0, top-margin),
                                  min(W, right+margin), min(H, bottom+margin)))
            stream = BytesIO()
            cropped.save(stream, "PNG")
            yield item["id"] + ".png", stream.getvalue()
