# YutuGs Print Color Engine

本地印前色彩服务，使用 Pillow ImageCms 调用 LittleCMS 执行 ICC 色彩转换、软打样和 CMYK 四色分色。不会用通用 RGB→CMYK 算式替代设备 ICC。

## 启动

Windows 桌面版在用户切换到 CMYK 导出时会静默启动内部色彩引擎，不再显示“启动本地印前服务”按钮，也不要求用户手动上传默认 ICC。服务仅监听本机 `127.0.0.1:8767`。开发环境可使用下方命令手动启动。CMYK 导出由应用内 Chromium 渲染画板 PNG，不再依赖 Cairo/CairoSVG 原生运行库。仅辅助 SVG 软打样/分色 API 使用可选的 `requirements-svg.txt`，需另行安装 Cairo/GTK 运行库。

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8767
```

健康检查：`GET http://127.0.0.1:8767/health`

## 能力

- ICC/ICM 配置文件解析与描述、色彩空间、SHA-256 检查。
- 带源配置文件/嵌入配置文件的 RGB→CMYK ICC 转换，支持四种渲染意图和黑点补偿。
- CMYK TIFF 输出并嵌入输出 ICC。
- CMYK 文件导出由应用 WebView 按当前界面渲染为 PNG，再通过 LittleCMS 转换；辅助 SVG 软打样/分色 API 需可选 CairoSVG 依赖。
- ICC 软打样预览（输出 RGB 预览图）。
- 总墨量报告及可选保黑 CMY 比例限制。


## 多格式文件分析与位图 CMY 分色（新增）

- `POST /v1/documents/analyze`：上传 `artwork` 和可选 `dpi`，返回文件类型、读取模式、色彩模式、像素尺寸，以及可从文件显式元数据读取的专色/叠印数量。
- `POST /v1/separations/document`：上传 `artwork`、`output_profile`，并传入 `intent`、`black_point_compensation`、`total_ink_limit`、`dpi`；返回分色 ZIP、通道 TIFF、ICC 和 JSON 报告。
- JPG/JPEG/PNG：可读位图；嵌入 RGB ICC 会参与源色彩转换，CMYK 位图会保留/转换 CMYK 数值。
- PSD：当前仅读取 Pillow 能读取的合成图，不是图层级 PSD 解析。
- SVG：可栅格化；专色与叠印只统计显式标记（如 `data-spot-ink`、`overprint`、`fill-overprint`）。
- AI/EPS：依赖环境另行安装并配置 Ghostscript/PostScript 渲染器；只取得栅格化结果，不保留可编辑矢量对象。
- CDR：目前尚无原生解析器；界面允许选择文件，但服务会明确报错，需先从 CorelDRAW 导出 PDF/SVG。不能把 CDR 扩展名改名或按普通位图读取来冒充支持。
- 按当前“位图图像必须 CMY 三色出”的规则，文档导入分色会将 K 版置空，只输出 C/M/Y 三个有效工艺版。该做法会改变部分暗部色彩，必须由印前人员确认是否符合具体印厂工艺。

## 印前限制（必须知悉）

1. 软件内置公有领域 Argyll 通用 CMYK ICC，普通导出无需上传配置文件。它不代表具体印厂、纸张、油墨或设备条件；正式印刷仍应使用印厂提供的设备 ICC/DeviceLink，并完成打样。
2. 四色分色以 SVG 栅格化图像为输入，不保留可编辑矢量透明度、PDF/X-4 对象、专色对象或陷印。
3. 总墨量限制采用保黑比例缩减 CMY 的通用后处理，并报告限制前/后的最高与平均 TAC；这不等同于印厂专用 DeviceLink ICC 的黑版生成和分色策略。正式生产应使用印厂提供的 DeviceLink/输出配置文件并做打样确认。
4. 本服务尚不生成 PDF/X-1a、PDF/X-4，也不提供专色、白墨、烫金、网点角度、陷印、网花和 RIP 控制。不能宣称为完整商业印前 RIP。
5. SVG 内嵌图像的独立 ICC 源配置、SVG 滤镜与浏览器渲染一致性尚未完成；当前导出栅格化由应用 WebView 执行，并按 sRGB 处理。
6. 普通 CMYK 导出默认使用随软件分发的 Argyll 公有领域通用 ICC；高级分色/软打样 API 可接受用户提供的专用配置文件，用户需确认其授权和印刷条件。

## 接口

- `POST /v1/profiles/inspect`: `profile` ICC 文件。
- `POST /v1/convert/cmyk`: `image`, `output_profile`, 可选 `source_profile`; 表单 `intent`, `black_point_compensation`, `total_ink_limit`, `dpi`。
- `POST /v1/soft-proof`: `image`, `proof_profile`, 可选 `source_profile`。
- `POST /v1/soft-proof/svg`: `artwork` SVG 文件和 `proof_profile`，返回屏幕软打样 PNG。
- `POST /v1/separations/svg`: `artwork` SVG 文本文件和 `output_profile`; 返回包含 CMYK TIFF、四个分色 TIFF、ICC 和报告的 ZIP。


## YutuGs-Visual Communication 导出对话框的 CMYK 文件输出

1. 在软件中选择“文件 → 导出… → CMYK”。
2. 软件自动启动内部色彩引擎，并从安装包内读取 Argyll 通用 CMYK ICC；不显示服务启动按钮，也不要求手动选择 ICC 文件。
3. 设置 DPI、渲染意图、黑点补偿和总墨量上限后导出。
4. 支持 CMYK JPG、PSD v1（单一合成层）、PDF（单页 CMYK 位图并嵌入 ICCBased 输出配置）、EPS（CMYK 位图并嵌入 ICC DSC 信息）和 TIFF。

CMYK PNG/SVG 不属于标准格式能力，应用会拒绝伪造 CMYK 文件。当前 CMYK 导出以 SVG 画板栅格化结果为输入，不保留矢量对象、多图层或可编辑文字。AI/CDR 原生编码器不包含在此服务中。
