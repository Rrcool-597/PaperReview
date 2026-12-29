# 开发和本地打包

## 目录

| 位置 | 用途 |
| --- | --- |
| paperreview/web/author | 制作工具、PDF 文字定位和回传清单 |
| paperreview/web/reader | 审阅器、工具栏、批注与本地暂存 |
| paperreview/web/shared | 两个页面共用的离线资源加载和选区重放校验 |
| paperreview/pack.py | 在本地内联 CSS、脚本、字体、字符表、解码器和许可声明 |
| paperreview/geometry.py | 命令行版逐字提取、预览与框选截图 |
| paperreview/review.py | 核对网页与 JSON，生成待确认清单 |
| paperreview/sources.py | 只读 LaTeX 和 BibTeX 的文件收集与版本摘要 |
| examples | 二页虚构样稿及其源码 |
| tools/release-files.txt | 源码 ZIP 的显式文件清单 |

## 构建

开发时仅生成单文件制作工具，执行 `python3 -m paperreview app -o work/PaperReview.html`。输出同名文件内容不一致时使用新路径。制作工具不需要 npm 或 Python 运行环境。

在源码根目录运行以下命令，无需网络。第一条仅用 Python 标准库。第二条增加可选的 wheel，要求环境事先安装 pip、setuptools 77.0.3 或更高版本和 wheel。

```sh
python3 tools/release.py --out work/bundle
python3 tools/release.py --wheel --out work/bundle-with-wheel
```

打包只读取显式文件。源码、示例文件和第三方资源各有固定位置。不要把真实论文、回传 JSON、审阅 HTML、含私有文件的截图或编译缓存放进软件仓库。示例输入另有摘要检查，更新示例前需检查内容和元数据。新增源文件时同步检查 `tools/release-files.txt`、`.gitignore` 与 `pyproject.toml`。

可用 `shasum -a 256 -c SHA256SUMS` 在输出目录核对文件。可选的本地 Python 包只附软件和网页资源。批注核对不带截图时无需第三方依赖，逐字提取和截图需要 pdf 依赖。

## 测试

以下命令从新的工作目录开始。使用从虚拟环境安装的 Python 依赖和本地 Playwright。首次安装依赖和浏览器时可能联网，浏览器用例本身强制断网，并断言没有外部 HTTP 请求。已有 Chrome 时可设置环境变量 `PAPERREVIEW_BROWSER=chrome`。

```sh
python3 -m pip install ".[pdf,test]"
python3 -m unittest discover -s tests -v
python3 -m paperreview app -o work/PaperReview.html
python3 -m paperreview build examples/sample.pdf --tex examples/sample.tex -o work/cli.html
npm install
npx playwright install chromium
node tests/browser.cjs work/PaperReview.html work/e2e work/cli.html
python3 -m paperreview collect work/e2e/sample-review.html work/e2e/return.json --tex examples/sample.tex --pdf examples/sample.pdf --crops -o work/checked
node tests/render.cjs work/e2e/sample-review.html work/render "reading desks"
python3 tests/compare.py examples/sample.pdf work/e2e/sample-review.html work/render
```

`tests/browser.cjs` 会生成审阅页、操作五种工具、导入导出、核对多栏选区、缩放、坐标偏移、坏文件和源稿版本。`tests/render.cjs` 只用于本机检查，生成逐页 PNG。`tests/compare.py` 核验 PDF 原始字节，用 PDFium 与每页浏览器画布比较亮度相关性及局部缺失。它只能提示可疑页面。特殊字体、符号、图表和文字选择还需目视抽查。

## 依赖与发布检查

本地已包含运行所需的 PDF.js 和 SVG 图标。在已有对应版本的 pdfjs-dist 安装目录时，运行 `python3 tools/vendor.py path/to/pdfjs-dist` 可重新提取 PDF.js 资源。更新第三方软件时重新检查运行时接口、许可证、示例与跨端回传，详见 [第三方说明](../THIRD_PARTY.md)。

发布前请核对文件清单、示例与截图，确认无真实稿件及个人路径。从源码 ZIP 在空目录构建并运行测试，核对 HTML、ZIP 和 wheel 中的 MIT 许可及第三方声明。打包脚本只生成本地文件。
