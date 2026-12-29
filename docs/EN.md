# PaperReview

PaperReview makes a standalone offline HTML review page from a PDF. Reviewers can suggest replacements, mark deletions, highlight passages, comment on text and draw rectangles around figures. The author receives a JSON file and checks every suggestion before editing the manuscript.

**[Download the portable ZIP](https://github.com/Rrcool-597/PaperReview/releases/download/v0.1.0/PaperReview-0.1.0-portable.zip)** · [Standalone HTML](https://github.com/Rrcool-597/PaperReview/releases/download/v0.1.0/PaperReview.html) · [Release files and checksums](https://github.com/Rrcool-597/PaperReview/releases/tag/v0.1.0)

The portable ZIP includes the application, a fictional two-page paper and its LaTeX source, guides, and licenses. The single HTML includes the same application and built-in example. Both work offline. The interface and generated checklist are in Simplified Chinese.

## Try it

1. Unzip the portable build and open **PaperReview.html** in a recent desktop Chrome or Edge. From a source checkout, run `python3 -m paperreview app` first. No server or account is required.
2. Choose **试用示例** (load the fictional example) or pick your PDF. Optionally add UTF-8 TeX and BibTeX files. Select **生成并下载审阅页** (create and download).
3. Keep the downloaded review HTML and send a copy to the reviewer. It contains the full original PDF and text index. Source files stay with you.
4. The reviewer opens the downloaded HTML locally, selects text and types a suggestion or chooses a tool. **保存** saves an edit. **导出批注** downloads a JSON file to return to the author. Keep the JSON as a backup. **导入批注** restores a previous review in the original review page.
5. In the author tool select **整理批注**. Load the original review HTML, returned JSON and optionally the same source files. Click **核对并整理批注**, then **下载待确认清单** for a Markdown checklist. No source changes are written.

| Reader control | Action |
| --- | --- |
| 选择 | Select text within one column of a single page |
| 修订 | Suggest a replacement |
| 高亮 | Highlight |
| 删除线 | Suggest deletion |
| 框选 | Draw a rectangular area |
| 批注 | Add a text comment |
| 撤销 / 重做 | Undo / redo |

For a first run, compare the claim on the first page of the sample with Table 1 on the second page. Suggest replacing **The middle desk** with **The far desk** and draw a rectangle around the supporting row. Export your JSON and check both entries in the author tool.

## Accuracy and privacy

The renderer uses the original PDF. Rotated text, unusual fonts, formulas and scanned documents may require area marks. Source line matches are suggestions. This release offers no OCR or automatic TeX edits. Export before closing. Local browser storage can be cleared and may be unavailable if you move the file. Keep a separate JSON file for each reviewer and round. Keep manuscripts and review files private. Only open trusted HTML, and verify JSON against your own saved copy.

## Optional command line

Use Python 3.9 or higher in a virtual environment from the source directory.

```sh
python3 -m pip install ".[pdf]"
paperreview build examples/sample.pdf --tex examples/sample.tex -o work/review.html
paperreview collect work/review.html work/return.json --tex examples/sample.tex --pdf examples/sample.pdf --crops -o work/round-1
```

After building, open the review HTML and save the exported JSON as `work/return.json` before running the last command. Use repeated `--source` options to supply an explicit set of files instead of tracing inputs with `--tex`. The plain collector without `--crops` runs with the Python standard library. See [format notes](FORMAT.md) and [third-party notices](../THIRD_PARTY.md).

## Feedback and license

Report issues with your browser version, operating system and steps to reproduce on the [issue tracker](https://github.com/Rrcool-597/PaperReview/issues). Please use the sample instead of posting private papers or real reviews.

Original code © 2026 Rrcool-597, released under the [MIT License](../LICENSE). Third-party components retain their respective licenses.
