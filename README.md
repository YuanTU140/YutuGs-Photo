# YutuGs-Visual Communication

**版本：** 2.1.0（正式版）  
**正式发布分支：** `main`  
**桌面框架：** Tauri 2 + Rust  
**界面：** React 18 + TypeScript + Vite  
**目标平台：** Windows 10/11 x64

> YutuGs-Visual Communication 的产品目标是将 Photoshop 风格的像素图像工作流、Illustrator 风格的矢量创作工作流，以及 CorelDRAW 风格的页面排版与印前工作流整合到一个桌面应用中。当前仍处于重构阶段，不代表已达到上述商业软件的完整功能等价。

## 项目定位与界面方向

最终工作区采用专业图形软件常见的统一布局：

- 顶部：文件、编辑、图像、图层、文字、对象、效果、视图、窗口等菜单和上下文属性栏。
- 左侧：选择、节点、钢笔/贝塞尔、形状、画笔、橡皮擦、文字、渐变、滴管、缩放和导航工具。
- 中央：画布、画板、标尺、参考线、网格与吸附。
- 右侧：图层/对象、属性、颜色/色板、文字、对齐、页面和历史面板。
- 工作流：像素编辑、矢量设计、页面排版和印前输出。

界面与快捷键是工作流融合设计，不复制 Adobe/Corel 的商标、图标、专有资产或受保护界面。快捷键预设、自定义和完整上下文映射仍在开发中。

## 本次版本变更（2.1.0）

### 构建与工程

- 修复印前工作区 `PrintColorWorkspace.tsx` 的正则表达式和换行转义语法问题。
- 修复 PSD 导入代码写入 `sourceFiles`、但 YGS 文档类型未声明该字段造成的 TypeScript 构建失败。
- 为 YGS 文档增加可选的原始源文件存储字段；YGS 编码/解码以 JSON 序列化，因此会随文档保存。
- 统一 package、Tauri、Rust app crate、ygs-core crate 和新建文档版本为 `2.1.0`。
- Windows CI 使用 Windows x64 runner 安装 Rust stable/MSVC target，运行 Rust workspace 测试、TypeScript 检查、Vitest 和 NSIS 安装包构建。

### PSD 图层导入与导出

- 使用 `ag-psd` 读取 PSD 图层树。
- 可读取的像素图层作为独立图层/图像对象导入；组层级、名称、可见性、锁定状态、不透明度和混合模式字段会映射到 YGS 图层模型。
- 原始 PSD 文件作为嵌入源文件保存在 YGS 文档中，便于保留源文件数据。
- PSD 导出会按 YGS 图层/组结构写出多图层 PSD；每个 YGS 图层的当前画面会栅格化到相应 PSD 图层。
- 导入端设置 250 MB 文件大小上限、512 MB 解码内存上限、画布尺寸/像素数限制、500 层限制及单层尺寸检查。

**PSD 兼容性边界：** 这不是 Photoshop 全部图层语义的无损往返实现。当前 YGS 模型不能完整表达 PSD 的图层蒙版/矢量蒙版、智能对象链接、文字引擎数据、调整层参数、剪贴组、图层效果、通道、16/32 位精度及所有特殊混合模式。上述内容即使存在于嵌入的原始 PSD 中，也不会自动转化为可编辑 YGS 对象；导出新 PSD 时也不能保证完整保留。PSD 读写依赖 ag-psd 的实际支持范围，必须使用真实样本做 Photoshop 往返验收。

## 当前功能状态

| 模块 | 当前状态 | 说明 |
|---|---|---|
| Windows/Tauri 桌面壳 | 已有 | Tauri 2，NSIS/MSI 配置；安装包以 CI 和实际安装测试为准 |
| Rust 文档核心 | 基础已实现 | 文档结构、校验、图层命令、基础撤销/重做和 JSON 测试 |
| React 专业工作区 | 迁移中 | 仍由 React/TypeScript 承担 UI 与部分文档状态 |
| PSD | 部分图层导入/导出 | 可读取像素层与组；不保证蒙版、文字、智能对象等无损 |
| SVG | 基础导入/导出 | 对受支持 SVG 元素进行对象级处理；复杂 CSS、滤镜和外部资源需逐项验证 |
| PNG/JPG/JPEG/WebP | 基础位图导入/导出 | 色彩配置、元数据和大图性能仍需回归测试 |
| PDF | 有限页面/栅格路径 | 不是完整多页 PDF 矢量对象编辑器 |
| AI | 有限兼容导入路径 | SVG/PDF-compatible 内容；不解析全部 Illustrator 私有结构 |
| EPS | 有限兼容/栅格路径 | 不等于完整 PostScript 矢量编辑 |
| CDR | 未完成 | 尚无 CDR 原生读写引擎；请从 CorelDRAW 导出 PDF/SVG 作为中间格式 |
| CMYK/ICC | 部分实现 | Pillow ImageCms/LittleCMS 色彩转换、软打样、TAC 检查及分色路径；不是完整 RIP |
| GPU 编辑渲染 | 未完成 | wgpu、分块栅格和专业像素编辑内核仍是后续工作 |
| 完整快捷键系统 | 未完成 | 多软件快捷键映射、自定义和工作区预设仍需开发 |
| 无 DOS/管理员启动依赖 | 部分完成 | Tauri 桌面入口不要求用户以管理员打开 DOS；旧 Python 印前服务尚未完成随应用隐藏托管 |

## CMYK 色彩管理与印刷分色

### 已有能力

印前服务使用 Pillow ImageCms 调用 LittleCMS，读取用户提供的 ICC/ICM 配置文件，不以通用 RGB→CMYK 算式冒充设备色彩转换。已有路径包括：

- ICC/ICM 配置文件解析、描述信息与 SHA-256 检查。
- RGB→CMYK ICC 转换、渲染意图、黑点补偿。
- CMYK TIFF 输出与输出 ICC 嵌入。
- 软打样预览、总墨量（TAC）统计和可选 CMY 比例限制。
- SVG 栅格化与现有四色分色路径。
- 文档导入分色接口：按当前产品规则将位图图像输出到 C/M/Y，K 版留空；统计文件中可明确识别的专色名称与叠印标记。

### 格式读取边界

- JPG/JPEG/PNG：读取图像；嵌入 ICC 可参与色彩转换。
- SVG：栅格化；仅统计文件中明确标记的专色/叠印元数据。
- PSD：印前 Python 服务目前仅读取合成图；桌面编辑器另有基于 ag-psd 的图层导入功能，两者不可混为一谈。
- AI/EPS：依赖可用的 Ghostscript/PostScript/PDF 渲染环境；目前是栅格化处理，不保留完整矢量对象。
- CDR：未集成原生解析器，需先导出 PDF/SVG。
- 专色不会根据相近 RGB 颜色猜测；未写入可识别元数据的专色/叠印无法保证被统计。

### 印刷风险与限制

- 位图强制 CMY、K 版留空会改变暗部和中性色表现，必须由印前人员/印厂确认。
- TAC 的 CMY 比例缩减不是印厂专用 DeviceLink 分色策略。
- 当前不提供完整专色通道 RIP、白墨/烫金、陷印、网点角度、PDF/X-1a/PDF/X-4 验证。
- 必须使用印厂、纸张和油墨组合对应的 ICC/DeviceLink，并打样确认。

## 技术架构

```text
YutuGs-Visual Communication
├── Tauri 2 desktop shell
├── React 18 + TypeScript workspace
├── Rust workspace
│   └── ygs-core (document model, validation, commands, history foundation)
├── Format adapters
│   ├── YGS / SVG / raster
│   ├── PSD (ag-psd; partial layered interchange)
│   └── PDF / AI / EPS / CDR (limited adapters / conversion paths)
└── Print color service
    └── Python FastAPI + Pillow ImageCms + LittleCMS + CairoSVG
```

### 关键约束

- Rust 核心正在逐步接管文档状态和编辑命令；当前并非全 Rust UI。
- 当前旧渲染/导出路径仍存在 Canvas 2D 使用，不应将其描述为已完成的 GPU 专业编辑内核。
- Python 印前服务仍是独立辅助服务。Tauri 配置不再打包旧服务脚本作为资源，但目前尚未完成 Python 运行时、依赖和服务进程的隐藏式随应用部署。因此，不能声称安装后所有印前能力都已无需外部运行环境。
- 不要求普通用户安装 Rust/Cargo/Node.js；这些仅用于开发与 CI。

## Windows 构建

工作流：[`.github/workflows/main.yml`](.github/workflows/main.yml)

流程：
1. Windows x64 runner 检出源码。
2. 安装 Node.js 22 和 Rust stable/MSVC target。
3. 执行 `cargo test --manifest-path src-tauri/Cargo.toml --workspace`。
4. 安装 NSIS 并安装前端依赖。
5. 执行 `npm run typecheck`、`npm test`。
6. 执行 `npx tauri build --bundles nsis`。
7. 上传 `YutuGs-Visual-Communication-2.1.0-Windows-x64-NSIS` 构建产物。

- [GitHub Actions](https://github.com/YuanTU140/YutuGs-Photo/actions)
- [开发分支](https://github.com/YuanTU140/YutuGs-Photo/tree/rust-core-v2-foundation)
- [Pull Request #1](https://github.com/YuanTU140/YutuGs-Photo/pull/1)

构建工作流成功不等于完成 Photoshop/Illustrator/CorelDRAW 格式兼容，也不替代在干净 Windows 环境中的安装、启动、卸载和样本文件验收。

## 开发环境

- Windows 10/11 x64
- Node.js 22
- Rust stable + MSVC C++ Build Tools / Windows SDK
- Tauri 2 所需系统依赖

```powershell
npm install
npm run typecheck
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --workspace
npm run tauri dev
```

以上命令仅供开发人员使用。普通用户应使用经过验证的 Windows 安装包。

## 未完成事项与后续验收清单

以下是明确尚未完成的工程任务，不以 README 修改或接口占位视为完成：

### P0 — 构建、安装和运行稳定性
- [ ] 在本次最新提交上完成 Windows CI 全流程，确认 TypeScript、Vitest、Tauri/NSIS 均通过。
- [ ] 建立并提交锁定依赖版本的 `package-lock.json`，CI 改用 `npm ci`。
- [ ] 在干净 Windows 10/11 环境验收安装、启动、升级、卸载。
- [ ] 将 Python 印前服务及其 Python/Cairo 原生依赖打包为受 Tauri 管理的隐藏子进程/sidecar；启动失败时显示明确错误，不要求用户打开 DOS/管理员终端。

### P1 — PSD 与格式互操作
- [ ] 增加 PSD 样本回归集，覆盖图层组、空组、蒙版、剪贴组、文字、智能对象、调整层、图层样式、CMYK、16/32 位和大文件。
- [ ] 为 YGS 图层模型补齐蒙版、剪贴关系、文字属性、色彩配置和混合模式语义。
- [ ] PSD 导出后在 Photoshop 中打开并与原文件比较；记录不支持对象和降级结果。
- [ ] 为 AI/EPS/PDF 建立基于版本和样本的兼容矩阵；CDR 先确定合法的转换/解析方案，不得只靠扩展名识别。

### P2 — 编辑器核心
- [ ] Rust 接管文档状态、命令事务和编辑历史，避免 TypeScript/Rust 双重数据源。
- [ ] 增量/分块历史记录和大型文档资源存储。
- [ ] 像素画笔、选区、擦除、修复、滤镜、图层蒙版和混合模式。
- [ ] 完整贝塞尔节点编辑、非凸/曲线布尔运算、文字排版和字体回退。
- [ ] GPU 合成、分块渲染和大画布性能测试。
- [ ] Photoshop/Illustrator/CorelDRAW 风格快捷键预设、上下文冲突处理和自定义配置。

### P3 — 专业印前
- [ ] 独立专色通道、对象级叠印识别和可验证的分色板输出。
- [ ] DeviceLink、专色、陷印、出血、PDF/X 验证及印厂工作流。
- [ ] 对 PSD/AI/CDR/EPS/SVG 中嵌入位图和矢量对象分别进行色彩管理。
- [ ] 印厂 ICC/DeviceLink 样本与实际 RIP 打样验收。

## 贡献与问题反馈

请提供 Windows 版本、软件版本/commit、文件来源软件及版本、复现步骤、预期与实际结果，以及对应 GitHub Actions 日志。公开 Issue 请勿上传个人隐私、商业机密或未授权素材。

## 项目声明

YutuGs-Photo 为独立开发项目，与 Adobe 或 Corel 公司没有隶属、授权或官方合作关系。Photoshop、Illustrator、CorelDRAW 及相关商标归各自权利人所有。

**当前状态：Rust 文档核心、专业工作区和格式适配器持续迭代。正式版及未通过安装验收的构建不应直接用于关键生产任务。**
