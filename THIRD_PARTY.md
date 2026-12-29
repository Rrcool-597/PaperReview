# Third-party notices

The local HTML files are built without downloading resources. The distribution keeps the following notices alongside the vendored assets. The HTML builder embeds the license texts in both the author and review pages.

| Component | Origin | Included resources | Notices |
| --- | --- | --- | --- |
| PDF.js 5.6.205 | [Mozilla PDF.js](https://github.com/mozilla/pdf.js) / pdfjs-dist | Legacy minified main module and worker, unchanged | [Apache 2.0](paperreview/vendor/PDFjs-LICENSE.txt) |
| PDF.js runtime data | Same pdfjs-dist package | Adobe binary CMaps, standard Foxit/PDFium and Liberation fonts, JBIG2 and OpenJPEG WebAssembly modules. Original bytes encoded as Base64 in data.json | [Resource notices](paperreview/vendor/data-LICENSE.txt) |
| Lucide 1.8.0 | [Lucide](https://github.com/lucide-icons/lucide) | Selected SVG path elements serialized in icons.json | [ISC and MIT notices](paperreview/vendor/Lucide-LICENSE.txt) |

The optional Python PDF workflow uses pdfplumber, pypdfium2 and Pillow installed separately. Playwright and NumPy are optional testing tools. The source example is typeset with pdfLaTeX and Latin Modern. The original sample TeX is included.

PaperReview's original application code is distributed under the [MIT License](LICENSE), copyright © 2026 Rrcool-597. Each third-party resource retains its own license. These terms apply to the tool and its dependencies. Authors and reviewers retain their rights to their documents and comments.
