# 知识库 PDF 按页翻译

AI 工作台的引文预览和知识库详情页都可按需翻译 PDF。已授权的 PDF 支持整篇、当前页和页码范围，完成后可连续阅读、对照和下载译文。

在运行 Java worker 的主机上，把 PDFMathTranslate-next 安装到独立的 Python 3.12 环境。

```sh
python3.12 -m venv /opt/aird-pdf-translation
/opt/aird-pdf-translation/bin/pip install 'pdf2zh-next==2.10.2' 'BabelDOC==0.7.1'
/opt/aird-pdf-translation/bin/pdf2zh_next --version
```

给 API 和 worker 配置下列环境变量。Windows 下可使用虚拟环境的 `Scripts/pdf2zh_next.exe` 绝对路径。缓存目录需由 worker 用户独占和写入。

| 环境变量 | 设置 |
| --- | --- |
| `JSD_PDF_TRANSLATION_EXECUTABLE` | `pdf2zh_next` 的绝对路径 |
| `JSD_PDF_TRANSLATION_BASE_URL` | 已获准处理知识库内容的 OpenAI 兼容服务地址 |
| `JSD_PDF_TRANSLATION_MODEL` | 翻译模型名 |
| `JSD_PDF_TRANSLATION_API_KEY` | 从部署密钥存储注入 |
| `JSD_PDF_TRANSLATION_CACHE_DIR` | worker 专用的绝对缓存路径 |
| `JSD_PDF_TRANSLATION_REVISION` | 默认 `1`。切换模型、引擎版本或翻译配置时递增，API 和 worker 使用同一个值 |
| `APP_KNOWLEDGE_PDF_TRANSLATION_TIMEOUT` | 默认 `10m`，单页引擎执行的最长时间，同时受 worker 作业上限约束 |
| `JSD_PDF_TRANSLATION_OCR_FONT` | 扫描页用的 TrueType 字体绝对路径，可用分号或逗号分隔多个 TTF。配置后还会尝试常用 Linux 路径的 DroidSansFallback 和 DejaVuSans，按字符回退。留空时仅处理已有文字层的页面 |
| `JSD_PDF_TRANSLATION_MINERU_ON_DEMAND` | 默认 `true`。缓存缺失且已配置 OCR 字体和 MinerU 精准通道时，提交待翻译页进行 OCR。设为 `false` 可关闭按需识别 |
| `JSD_PDF_TRANSLATION_OCR_REVISION` | 默认 `1`。改动 MinerU 服务、模型或坐标转换规则后更新，与历史译文缓存版本独立 |
| `JSD_PDF_TRANSLATION_LAYOUT_PYTHON` | 可选。上述固定版本虚拟环境的 Python 绝对路径。配置后记录逐页版面检测耗时 |
| `JSD_PDF_TRANSLATION_LAYOUT_CACHE` | 默认 `false`。同时配置版面 Python 后，启用同版本 MinerU 版面缓存 |

启用入口前，以 worker 身份向同一个缓存目录预下载模型和字体。Linux 示例使用专用进程的主目录，Windows 对应设置该进程的 `USERPROFILE`。

```sh
env HOME="$JSD_PDF_TRANSLATION_CACHE_DIR" /opt/aird-pdf-translation/bin/python \
  -c 'from babeldoc.assets.assets import warmup; warmup()'
```

缺少必需配置时，翻译请求不可提交。后台仅接收显式提交的页码。应用根据原文读取权限、文档启用状态和 AI 授权控制提交及译文读取。worker 从原始文件版本提取该页后调用翻译引擎，完成的单页译文保存在对象存储。队列沿用 worker 容量配置。

扫描页优先复用同一版本和文件指纹的 MinerU 中间结果。原版排版使用临时 PDF 不可见文字层及 `--ocr-workaround`。旋转、裁剪或自定义单位的扫描页先按可见区域渲染临时副本，再按需识别。源文件和入库归档不变。

若有同页文字但缺少文字框、坐标重复、尺寸或缩放不兼容，改用独立的单页文本重排版翻译。该模式不保留原图、公式及表格版式，建议对照原页阅读。上限为 50,000 个 UTF-16 单元和 240 行，超限时停止，避免截断。按需 OCR 结果在排版前缓存。结果字段 `ocrNormalized`、`ocrReflow` 和 `ocrReflowReason` 可用于核对处理路径。失败时检查任务 `last_error` 中归档和按需识别的原因。缺字会显示 Unicode 码位，补充相应 TTF 后重试。

部署翻译 worker 前应用 `V139__knowledge_pdf_translation_batches.sql` 和 `V140__knowledge_pdf_translation_ocr.sql`。同一组织、版本、源文件指纹、页码和 OCR 版本共享识别结果，各目标语言可直接复用。后台任务结果的 `textSource` 区分 `PDF_TEXT`、`MINERU_ARCHIVE` 和 `MINERU_ON_DEMAND`。

版面缓存按实际 PDF 的 SHA-256 和原始页码定位。启用时，worker 将可用的 MinerU 版面框传给单任务 loopback RPC，并通过 `--rpc-doclayout` 注入 BabelDOC。缺少归档、版面框不合法、PDF 已重排或存在不兼容的裁切和旋转时使用本地检测。扫描页仍需要 MinerU 逐行 OCR 数据。只有段落框的 VLM 结果可以用于版面识别，扫描页补文字层需要能返回逐行坐标的结果。

任务结果记录 `layoutSource`、`layoutRpcHits`、`layoutCacheMs`、`layoutMs` 和 `engineMs`。`layoutCacheMs` 包含从对象存储读取归档和转换坐标的时间。扫描页共用同一份归档读取。`layoutMs` 包含页面渲染和本地推理或 RPC 调用。对比须使用同一份 OCR 文字层、相同模型和配置，并用单独的测试译文版本避免命中旧译文。

上游项目使用 [AGPL-3.0](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next/blob/v2.10.2/LICENSE)。部署前确认上游软件的使用方式与模型服务的数据处理范围。

## 知识库其他文件翻译

列表「更多 → 翻译」、文献详情页「翻译」和 AI 工作台引文侧栏的入口使用同一文件版本。提交和读取结果均校验文档查看权限、启用状态和 AI 授权。文件必须已有发布版。后台队列按组织、文件版本、发布版本、语言和翻译修订号复用结果。

| 原文件 | 译文 |
| --- | --- |
| DOC / DOCX | DOCX |
| XLS / XLSX | 原工作簿格式，保留公式和数值 |
| PPT / PPTX | PPTX |
| CSV / TXT / MD / MARKDOWN | 原格式 |
| PNG / JPG / JPEG / GIF / WEBP / BMP / TIF / TIFF | PNG。识别为多帧或多页时下载逐帧 PNG 压缩包 |
| WAV / MP3 / M4A / AAC / FLAC / OGG / OPUS | 转写原文与译文对照，译文下载为 TXT |

文件翻译默认使用 PDF 翻译已配置的模型地址、密钥和模型名。可分别用 `JSD_DOCUMENT_TRANSLATION_BASE_URL`、`JSD_DOCUMENT_TRANSLATION_API_KEY` 和 `JSD_DOCUMENT_TRANSLATION_MODEL` 覆盖。修改模型或写回策略后更新 `JSD_DOCUMENT_TRANSLATION_REVISION`。旧版 DOC、PPT 转换需要 worker 能运行 `app.template-normalization.libreoffice.executable`。图片需要 MinerU 服务和覆盖目标语言的系统字体。对于本机 ImageIO 无法解码的图片，配置 `JSD_DOCUMENT_TRANSLATION_FFMPEG` 指向受信任的 FFmpeg 程序。

图片优先读取同一文件版本的 MinerU 归档和已发布的区域坐标。任务结果的 `cachedOcrFrames`、`newOcrFrames` 记录复用和新识别的帧数。音频翻译使用已发布的转写文字，存在转写才可生成译文。PPTX 和多帧图片压缩包通过下载查看。
