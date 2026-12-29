# PaperReview

把论文 PDF 变成一份能离线审阅的网页。老师或合作者可以在排版好的原文上选词、写改法、圈出图表。作者收回批注后，可以对照原文和 LaTeX 候选行号，逐条决定怎么改。

**[下载便携包 ZIP](https://github.com/Rrcool-597/PaperReview/releases/download/v0.1.0/PaperReview-0.1.0-portable.zip)** · [只下载 HTML](https://github.com/Rrcool-597/PaperReview/releases/download/v0.1.0/PaperReview.html) · [全部下载与校验值](https://github.com/Rrcool-597/PaperReview/releases/tag/v0.1.0) · [English guide](docs/EN.md)

用电脑上的新版 Chrome 或 Edge 打开 `PaperReview.html`。无需安装软件、登录账号或启动服务器。制作、审阅和整理批注都在本机完成。

![在 PDF 上提出跨行修订和区域批注，右侧按条列出原文和改法](docs/review.png)

## 从送审到改稿

| 谁来操作 | 怎么做 | 要保留或发送的文件 |
| --- | --- | --- |
| 作者制作 | 选一个 PDF。可选同版的 UTF-8 `.tex` 和 `.bib`，方便回收意见时定位。点击「生成并下载审阅页」。 | 留存当时的稿件和审阅页，把 `论文名_审阅.html` 发给审阅人。 |
| 审阅人标记 | 下载后用浏览器打开。拖选文字直接输入改法，或用高亮、删除线、批注和框选。 | 离开前点「导出批注」，确认下载成功，把 JSON 发回作者。 |
| 作者核对 | 在「整理批注」中选择自己保存的审阅页和收到的 JSON。需要候选行号时再选同一组源文件。 | 下载 Markdown 待确认清单。逐条复核后自行修改源码。 |

**亲自试一遍**　点「试用示例」，生成审阅页。样稿第一页的摘要与第二页表格有一处矛盾。将 `The middle desk` 改为 `The far desk`，圈出表格里的依据，导出 JSON，再用制作工具核对。详见[快速开始](docs/快速开始.md)。

![制作工具载入内置的虚构样稿，预览页面并生成审阅文件](docs/author.png)

## 交给老师的简短说明

> 请先将审阅 HTML 下载到电脑，用 Chrome 或 Edge 打开。拖选一段原文即可写出建议改法。要指出公式或图表问题，请用「框选」写批注。结束前点击「导出批注」，把下载的 JSON 文件发回给我。要继续审阅，可在原审阅页里点「导入批注」载入上次的 JSON。

## 从源码生成制作工具

在解压后的项目根目录运行以下命令。只需要 Python 3.9 及以上版本的标准库。Windows 可把 `python3` 换成 `py -3`。

```sh
python3 -m paperreview app -o PaperReview.html
```

之后可以把 `PaperReview.html` 单独复制到其他电脑。制作、审阅和整理批注均无需本地服务器、账号或联网。首次安装下面的可选开发依赖可能需要网络。

## 可选的命令行工作流

适合多文件稿件、需要从 PDF 逐字提取坐标、逐批核验或需要导出框选截图的作者。请在虚拟环境中运行。

```sh
python3 -m pip install ".[pdf]"
paperreview build examples/sample.pdf --tex examples/sample.tex -o work/review.html
```

打开 `work/review.html`，添加批注并导出 JSON。将下载的 JSON 保存在 `work/return.json`，再执行以下命令。

```sh
paperreview collect work/review.html work/return.json --pdf examples/sample.pdf --tex examples/sample.tex --crops -o work/round-1
```

输出包括原样保存的 `review.json`、`待确认.md` 和可选的 `regions/R002.png` 等截图。没有框选则没有截图。新一轮使用新目录，已有不同内容不会被覆盖。

- `--tex` 追踪主文件目录内的普通 `\input`、`\include`、`\subfile`、`\bibliography` 和 `\addbibresource`。动态引用、宏和外部目录可用重复的 `--source` 手工补充。不会执行 LaTeX。
- 如用网页版制作，可用 `--source` 逐个指定当时选中的文件，省略 `--tex` 避免额外追踪。文件顺序不影响校验。只核对文字与选区时可省略源码。
- 仅运行 `python3 -m paperreview collect` 且不带 `--crops` 时，无需第三方 Python 依赖。可以核对网页制作工具和命令行制作的文件，始终与本轮实际发出的 HTML 配对。
- `examples/` 中的 PDF 和 LaTeX 是专为试用编写的虚构样稿，故意保留了一处摘要与表格矛盾。

## 精度和隐私边界

网页嵌入 PDF 的原始字节，用 PDF.js 绘制页面。透明文字层负责选择和标记。文字修订保留原始版式，建议显示在侧栏。每条文字标注保存页码、分行原文、合并后的引文、上下文、字符范围和页面归一化坐标。导入时会重算引文和矩形。

- 推荐可复制文字且已嵌入字体的 PDF。网页根据字符宽度和行边界定位，部分字宽需要估计。单次选区限一页一栏。没有 OCR，扫描页、复杂公式、竖排、跨栏和特殊字体建议框选。请对照原 PDF 抽查图表和选词。
- 行号是候选位置。LaTeX 宏、断行、参考文献、重复短语或重编译都可能影响定位。对数字、公式和共享宏须复核原意。校验值用于发现文件混用和数据损坏，不能证明审阅人的身份。
- 本机暂存无法代替备份。离开前导出并确认下载成功。每位审阅人、每一轮单独留存。一次最多 3000 条批注，单个 JSON 上限 16 MiB。
- HTML 内含完整 PDF、原有元数据和选字索引。JSON、清单和截图也可能包含敏感稿件内容。浏览器只在本地处理，请妥善保管并仅向相关人员分享。用自己保存的审阅 HTML 核对返回的 JSON。
- 文件越大，生成时占用的内存越多。建议使用桌面浏览器。邮件或聊天窗口的预览通常不能运行完整审阅功能。

## 文档与反馈

- [快速开始](docs/快速开始.md) · [批注文件格式与校验](docs/FORMAT.md) · [开发、测试与打包](docs/DEVELOPMENT.md)
- 欢迎通过 [GitHub Issues](https://github.com/Rrcool-597/PaperReview/issues) 报告问题。请写明操作系统、浏览器版本和复现步骤，尽量用内置示例复现。请勿公开上传未发表论文、真实审阅页或批注。

## 开源许可

PaperReview 原创代码采用 [MIT 许可证](LICENSE)，版权归 Rrcool-597 所有。PDF.js、字体、图标等资源保留各自的许可，详见 [第三方声明](THIRD_PARTY.md)。
