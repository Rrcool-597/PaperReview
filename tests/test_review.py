"""Local regression tests. Test manuscripts are synthetic and temporary."""
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import warnings
from zipfile import ZipFile

from paperreview.__main__ import build
from paperreview.geometry import mark_hyphens, reading_order
from paperreview.pack import reader_html, sample_app
from paperreview.review import (Manuscript, collect, load_review_page, save_once,
                                text_of, validate, verify_segments)
from paperreview.sources import read_sources
from tools.release import bundle, source_files

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / "examples"
NOW = "2026-01-01T12:34:56.000Z"
PDF_DEPS = all(importlib.util.find_spec(k) for k in ["pdfplumber", "pypdfium2", "PIL"])


def line(text, y, col=0):
    x = [.1]
    for ch in text:
        if ord(ch) > 65535:
            x.append(x[-1])
        x.append(round(x[-1]+.02, 5))
    return {"t": text, "x": x, "c": col, "y": y, "h": .02}


class LocalTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def put(self, name, content):
        path = self.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content if isinstance(content, bytes) else content.encode())
        return path


class SourceTests(LocalTest):
    def test_inputs_cycles_comments_and_bibliography(self):
        main = self.put("main.tex", "\\input{parts/a}\n% \\input{ignored}\n\\bibliography{refs}")
        self.put("parts/a.tex", "\\include{b}\n\\input{main}")
        self.put("parts/b.tex", "中文")
        self.put("ignored.tex", "ignored")
        self.put("refs.bib", "sample")
        digest, files = read_sources(main)
        self.assertEqual([n for n, _ in files], ["main.tex", "parts/a.tex", "parts/b.tex", "refs.bib"])
        hashes = sorted(sha256(content.encode()).hexdigest() for _, content in files)
        self.assertEqual(digest, sha256("\n".join(hashes).encode()).hexdigest())
        explicit = [self.folder / name for name, _ in reversed(files)]
        self.assertEqual(read_sources(extra=explicit)[0], digest)
        self.assertEqual(read_sources()[0], None)

    def test_never_follow_parent_or_dynamic_paths(self):
        main = self.put("project/main.tex", "\\input{../outside}\n\\input{\\myvar}\n\\include{missing}")
        self.put("outside.tex", "not requested")
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            _, files = read_sources(main)
        self.assertEqual(len(caught), 3)
        self.assertEqual([name for name, _ in files], ["main.tex"])

    def test_repeated_quote_and_shared_macro(self):
        tex = "\\newcommand{\\factor}{2.30}\n\\begin{document}\nFirst item here. \\factor\nSecond item here. \\factor"
        manuscript = Manuscript([("main.tex", tex)])
        self.assertIn("多处", manuscript.locate("item here", ""))
        self.assertIn("第 4 行", manuscript.locate("item here", "Second item here"))
        self.assertTrue(list(manuscript.warnings("2.30")))
        self.assertIn("未匹配", Manuscript([("a.tex", "left"), ("b.tex", "right")]).locate("left right", ""))

    def test_columns_and_hyphens(self):
        left = [line("left line", y) for y in [.1, .14, .18]]
        right = [line("right row", y) for y in [.1, .14, .18]]
        for row in right:
            row["x"] = [v+.45 for v in row["x"]]
        result = reading_order([v for pair in zip(left, right) for v in pair])
        self.assertEqual([r["c"] for r in result], [1, 1, 1, 2, 2, 2])
        for words, vocabulary, expected in [
            (("consis-", "tent"), "consistent", "consistent"),
            (("open-", "source"), "open-source", "open-source"),
            (("中文", "审阅"), "", "中文审阅")
        ]:
            rows = [line(word, .2) for word in words]
            mark_hyphens(rows, vocabulary)
            self.assertEqual(text_of(rows), expected)

    def test_output_never_overwrites_an_existing_file(self):
        dest = self.put("working.tex", "keep this")
        save_once(dest, b"keep this")
        with self.assertRaises(ValueError):
            save_once(dest, b"changed")
        self.assertEqual(dest.read_text(), "keep this")


class ReviewTests(LocalTest):
    def setUp(self):
        super().setUp()
        self.source = self.put("private-source.tex", "% private marker\nWe compare three desks.\n")
        fingerprint = read_sources(self.source)[0]
        self.rows = [line("We compare", .1), line("three desks.", .15), line("🌱中文", .2)]
        self.pages = [{"width": 480, "height": 640, "lines": self.rows}]
        title = "试用 <tag> @@JSON@@.pdf"
        self.pdf = b"%PDF-synthetic"
        self.page = self.put("sent.html", reader_html(title, self.pdf, fingerprint,
                                                       self.pages, [""], []))
        self.doc, _, _ = load_review_page(self.page)
        self.note = dict(id="R001", type="replace", page=1, segments=[[0, 3, 10], [1, 0, 5]],
                         rects=[[.16, .1, .14, .02], [.1, .15, .1, .02]],
                         quote="compare three", visibleQuote="compare\nthree", comment="请核对",
                         replacement="assess three", context=text_of(self.rows),
                         createdAt=NOW, updatedAt=NOW)
        self.data = dict(schema="paperreview/v1", document=self.doc, annotations=[self.note],
                         exportedAt=NOW, nextId=2)
        self.returned = self.put("review.json", json.dumps(self.data, ensure_ascii=False))
        self.out = self.folder / "result"

    def test_round_trip_and_no_tex_leak(self):
        before = self.source.read_bytes()
        html = self.page.read_text("utf-8")
        self.assertNotIn("private-source.tex", html)
        self.assertNotIn("private marker", html)
        self.assertIn((ROOT / "LICENSE").read_text("utf-8"), html)
        self.assertNotIn(str(self.folder), html)
        self.assertIn("试用 &lt;tag&gt; @@JSON@@<span>.pdf</span>", html.split("</h1>")[0][-96:])
        collect(self.page, self.returned, self.out, self.source)
        report = (self.out / "待确认.md").read_text("utf-8")
        self.assertIn("第 2 行", report)
        self.assertIn("待作者确认", report)
        self.assertEqual((self.out / "review.json").read_bytes(), self.returned.read_bytes())
        self.assertEqual(self.source.read_bytes(), before)
        (self.out / "待确认.md").write_text("edited", "utf-8")
        with self.assertRaises(ValueError):
            collect(self.page, self.returned, self.out, self.source)
        self.assertEqual((self.out / "待确认.md").read_text(), "edited")

    def test_changed_source_and_pdf_rejected(self):
        self.source.write_text("changed", "utf-8")
        with self.assertRaisesRegex(ValueError, "源文件版本"):
            collect(self.page, self.returned, self.out, self.source)
        with self.assertRaisesRegex(ValueError, "PDF"):
            collect(self.page, self.returned, self.out, original=self.put("new.pdf", b"updated"))
        self.assertFalse(self.out.exists())

    def test_invalid_segments_and_quotes(self):
        verify_segments(self.note, self.pages)
        for change in [
            {"rects": [[.16, .101, .14, .02], [.1, .15, .1, .02]]},
            {"segments": [[0, 3, 10], [0, 0, 5]]}, {"segments": None},
            {"quote": "changed"}, {"visibleQuote": "changed"}, {"context": "changed"},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                verify_segments(dict(self.note, **change), self.pages)
        without = self.note.copy()
        del without["segments"]
        with self.assertRaises(ValueError):
            verify_segments(without, self.pages)

    def test_unicode_offsets(self):
        note = dict(self.note, segments=[[2, 0, 4]], rects=[[.1, .2, .06, .02]],
                    quote="🌱中文", visibleQuote="🌱中文", context=text_of(self.rows[1:]))
        verify_segments(note, self.pages)
        note["segments"] = [[2, 1, 4]]
        with self.assertRaises(ValueError):
            verify_segments(note, self.pages)

    def test_wrong_types_dates_numbers_and_duplicate_ids(self):
        validate(self.data, self.doc)
        for field, value in [("id", "R000"), ("page", True), ("page", 2), ("type", "unknown"),
                             ("rects", [[.5, .2, .7, .3]]), ("updatedAt", "bad"), ("replacement", "")]:
            bad = deepcopy(self.data)
            bad["annotations"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate(bad, self.doc)
        with self.assertRaises(ValueError):
            validate(dict(self.data, annotations=[self.note, self.note]), self.doc)

    def test_area_context(self):
        area = dict(id="R002", type="area", quote="", page=1,
                    rects=[[.15, .09, .11, .022]], context="We compare three desks.")
        verify_segments(area, self.pages)
        with self.assertRaises(ValueError):
            verify_segments(dict(area, context="mismatch"), self.pages)

    def test_duplicate_json_keys(self):
        bad = self.put("duplicate.json", '{"schema":"a","schema":"b"}')
        with self.assertRaisesRegex(ValueError, "重复字段"):
            collect(self.page, bad, self.out)

    def test_index_tampering(self):
        altered = self.page.read_bytes().replace(b"We compare", b"We changed")
        with self.assertRaisesRegex(ValueError, "文字索引"):
            load_review_page(self.put("changed.html", altered))

    @unittest.skipUnless(PDF_DEPS, "optional pdf dependencies")
    def test_real_sample_geometry(self):
        out = self.folder / "test.html"
        self.assertEqual(build(DEMO / "sample.pdf", out, DEMO / "sample.tex"), (2, 1, []))
        doc, pages, pdf = load_review_page(out)
        self.assertEqual(pdf, (DEMO / "sample.pdf").read_bytes())
        self.assertEqual(doc["sourceSha256"], sha256((DEMO / "sample.tex").read_bytes()).hexdigest())
        self.assertTrue(any(l["c"] == 2 and "far desk" in l["t"] for l in pages[1]["lines"]))
        for page in pages:
            for row in page["lines"]:
                self.assertEqual(len(row["x"]), len(row["t"].encode("utf-16-le")) // 2 + 1)
                self.assertEqual(sorted(row["x"]), row["x"])


class PackagingTests(unittest.TestCase):
    def test_source_and_portable_allowlists(self):
        files = source_files()
        outputs = bundle(False)
        self.assertEqual(outputs["PaperReview.html"], sample_app().encode())
        self.assertIn(files["LICENSE"], outputs["PaperReview.html"])
        for name, data in outputs.items():
            if not name.endswith(".zip"):
                continue
            with ZipFile(BytesIO(data)) as z:
                contents = {n.split("/", 1)[1] for n in z.namelist()}
                if "source" in name:
                    self.assertEqual(contents, set(files))
                else:
                    self.assertEqual(contents, {"PaperReview.html", "LICENSE", "快速开始.txt", "THIRD_PARTY.txt",
                                                "docs/EN.md", "docs/FORMAT.md",
                                                "examples/sample.tex", "examples/sample.pdf"})


if __name__ == "__main__":
    unittest.main()
