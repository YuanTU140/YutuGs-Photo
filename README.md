# YutuGs-Photo

**项目定位：** Rust 核心驱动的专业图形设计软件（开发预览版）  
**当前开发线：** Rust Core v2 · Foundation / Phase 2  
**桌面框架：** Tauri 2 + Rust  
**前端工作区：** React 18 + TypeScript + Vite  
**目标平台：** Windows x64  
**主要语言：** 简体中文

> YutuGs-Photo 的长期目标是把 Adobe Photoshop 的像素图像处理、Adobe Illustrator 的矢量插画，以及 CorelDRAW（CDR）的页面排版、曲线编辑和印前工作流整合到一个统一的桌面应用中。
>
> 当前仓库属于持续重构中的开发预览版。目标功能不等于已经全部实现；请以本文的“当前能力与限制”及代码和构建验证结果为准。

---

## 1. 项目目标与产品体验

重构后的 YutuGs-Photo 不再以旧版截图中的窄竖工具栏和简化属性面板作为最终产品界面，而是建设统一的专业图形设计工作区。

### 目标工作区

- **顶部菜单与控制栏：** 文件、编辑、查看、布局、对象、效果、位图/图像、文字、表格、工具、窗口等常用命令；显示与当前工具、选区和对象相关的上下文属性。
- **左侧专业工具箱：** 选择与变换、节点、钢笔/贝塞尔、形状、画笔、橡皮擦、填充、渐变、滴管、文字、缩放和导航等工具。
- **中央画布：** 多画板、缩放、平移、标尺、参考线、网格、吸附和画布导航。
- **右侧专业面板：** 图层/对象管理器、属性、颜色与色板、文字、对齐与分布、页面/画板管理、历史记录等。
- **工作模式：** 像素图像编辑、矢量设计、页面排版和印前输出，共用文档、画布和对象体系。
- **快捷键：** 逐步提供常用 Photoshop、Illustrator、CorelDRAW 工作习惯的统一映射，并支持后续自定义和配置导入。

界面目标是融合三类软件的工作流，不复制其商标、图标、专有界面资产或受保护的视觉设计。快捷键会提供可配置映射，不承诺所有软件的每个快捷键在同一上下文下都能完全一致。

### 设计原则

1. 一个文档模型承载像素、矢量、文字、图层、对象、画板和资源。
2. 编辑命令由 Rust 核心逐步接管，界面只负责交互与显示。
3. 像素处理、矢量绘制和印前处理采用各自适合的引擎，不以单张合成图代替可编辑对象。
4. 对文件格式分别说明“可预览、可导入、可编辑、可保存、可无损往返”，不混为一谈。
5. Windows 用户通过安装程序和桌面/开始菜单入口启动，不要求用户手动运行开发命令或以管理员身份打开 DOS 窗口。

---

## 2. 当前重构进度

当前分支：`rust-core-v2-foundation`

### 已进入代码的基础能力

- 新增独立 Rust crate：`src-tauri/crates/ygs-core`。
- 建立 Rust 文档数据模型：文档、画板、图层、图形对象和媒体资源。
- 增加文档 ID、引用关系、几何尺寸、图层不透明度等数据校验。
- 增加图层重命名、可见性、不透明度和画板内排序等编辑命令。
- 增加基础撤销/重做会话机制及 JSON 序列化往返测试。
- Tauri 增加 Rust 引擎信息、原生文档校验和系统字体枚举命令。
- 前端增加与 Rust 核心通信的桥接模块。
- 在现有工作区中增加像素编辑、矢量设计、页面排版、印前输出的模式入口，并推进专业化工作区样式调整。
- Windows CI 使用 Windows x64 runner 安装 Rust stable/MSVC target，并执行 Rust workspace 测试、TypeScript 检查、前端测试及 Tauri 安装包构建。

### 仍在迁移中的部分

- 当前 UI 仍由 React/TypeScript 驱动；并非整个软件已经改写为 Rust。
- 部分既有编辑命令和文档状态仍在 TypeScript 中，Rust 核心正在逐步接管。
- 当前 Rust 历史记录采用文档快照，尚未升级为适合大型像素文件的增量命令/分块历史系统。
- 专业工作区入口与布局改造不代表每一种工作模式的全部工具已经完成。
- GPU 渲染、像素图层引擎、完整蒙版与混合模式仍需继续开发。
- 目前没有宣称达到 Photoshop、Illustrator 或 CorelDRAW 的完整功能等价。

---

## 3. 当前能力与限制

下表区分已有工程能力和最终目标。具体功能以当前分支代码、测试和实际运行结果为准。

| 模块 | 当前状态 | 说明 |
|---|---|---|
| Tauri 桌面应用 | 已有 | Windows 桌面壳及安装构建配置 |
| Rust 文档核心 | 基础阶段 | 文档结构、校验、部分图层命令、基础撤销/重做 |
| 专业化统一工作区 | 迁移中 | 已增加模式入口及样式调整，仍需完成完整面板和交互 |
| SVG 矢量工作流 | 已有基础能力 | 既有 SVG 对象、路径和画板编辑功能继续迁移 |
| 选择与对象变换 | 已有部分能力 | 以现有实现和实际测试为准 |
| 图层与对象管理 | 部分支持 | 仍需完善分组、蒙版、混合模式和大型文档性能 |
| 系统字体枚举 | Rust 原生命令 | 通过 font-kit 查询系统字体，不依赖 PowerShell 字体扫描 |
| 原生像素编辑内核 | 未完成 | 目标包括像素画笔、选区、像素级擦除、修复和滤镜 |
| GPU 渲染内核 | 未完成 | 后续建设 GPU 合成与分块栅格渲染 |
| 完整快捷键配置系统 | 未完成 | 目标支持多工作流预设及用户自定义 |
| 专业 CMYK / RIP | 未完成 | 需要完整 ICC、专色、DeviceLink、陷印和印前预检能力 |
| PSD / AI / EPS / CDR 原生往返编辑 | 未完成 | 不得把合成图预览或转换导入称为原生格式编辑 |

### 现阶段文件格式能力说明

旧版工程曾提供部分格式转换与栅格化导入/导出。它们不等同于重构目标中的原生可编辑格式引擎。

| 格式 | 旧工程已有路径 / 当前重构目标 |
|---|---|
| YGS | 项目原生文档格式；继续完善版本化结构与资源存储 |
| SVG | 旧工程已有矢量导入/导出基础；逐步迁移到 Rust 文档模型 |
| PNG / JPG / JPEG / WEBP | 旧工程已有常见栅格图像导入和部分导出路径；需继续完善元数据、色彩和批量处理 |
| PDF | 旧工程存在页面栅格化导入及合成图导出路径；不是完整 PDF 矢量对象编辑 |
| PSD | 旧工程的能力限于部分 RGB/RGBA 合成图读写；不保留完整图层、蒙版、智能对象和文字图层 |
| AI | 旧工程可处理部分 SVG 内容或 PDF 兼容内容；不等于完整 Illustrator 原生文件解析 |
| EPS | 旧工程存在栅格化 EPS 导出或有限 SVG 兼容导入路径；不等于原生 PostScript 矢量编辑 |
| CDR | 旧工程仅有有限 SVG 兼容内容导入路径；尚无完整原生 CDR 读写引擎 |

**格式支持等级定义：**

- **预览：** 能显示文件内容，但不保证能编辑内部结构。
- **栅格化导入：** 将页面或合成图转换为图像对象。
- **对象级导入：** 将受支持的路径、文字或图层转换为应用内部对象。
- **可编辑保存：** 能修改对象并保存回对应格式。
- **无损往返：** 导入、编辑、保存后，能保留目标格式要求的对象结构、色彩、字体、效果和元数据。

只有通过对应格式的样本测试和往返验证后，才能把该格式标记为“可编辑保存”或“无损往返”。对于 AI 和 CDR 等专有格式，必须注明经过测试的文件版本及不支持的对象类型。

---

## 4. 技术架构

```text
YutuGs-Photo Desktop
├── Tauri 2 Desktop Shell
│   ├── Windows installer / application lifecycle
│   └── Typed Tauri commands
├── Professional Workspace UI
│   ├── React 18 + TypeScript
│   ├── Toolbars / panels / shortcuts
│   └── Canvas viewport and interaction
├── Rust Native Workspace
│   └── ygs-core
│       ├── Document / Artboard / Layer / Object
│       ├── Validation and serialization
│       ├── Editing commands
│       └── Undo / Redo
├── Rendering Engines (planned / migration)
│   ├── GPU raster compositor
│   ├── Vector scene renderer
│   └── Text and color pipeline
└── Format Adapters (incremental)
    ├── YGS / SVG
    ├── PNG / JPEG / WebP
    ├── PDF
    └── PSD / AI / EPS / CDR
```

### 主要技术

- **Rust**：文档模型、校验、编辑命令及后续图形处理核心。
- **Tauri 2**：Windows 桌面容器、窗口生命周期和 Rust/前端通信。
- **React 18 + TypeScript**：迁移期间继续承担工作区界面与交互。
- **Vite**：前端开发和构建。
- **Serde / serde_json**：Rust 文档结构序列化。
- **font-kit**：原生系统字体枚举。
- **Vitest**：前端自动化测试。
- **wgpu（规划）**：后续 GPU 渲染方向，当前不能视为已集成完成。

### 渲染约束

专业编辑内核不应依赖 HTML Canvas 2D 作为像素绘画、擦除、图像合成和矢量编辑的底层实现。后续将建设独立的 GPU/栅格分块与矢量场景渲染模块。界面中的普通 WebView UI 不等于图形编辑内核。

---

## 5. Windows 安装与启动

### 普通用户

目标交付形式为 Windows x64 安装程序（NSIS EXE）。安装后通过桌面快捷方式或 Windows 开始菜单启动。

- NSIS 安装配置使用当前用户安装模式（`currentUser`）。
- 普通用户日常启动不应要求打开管理员 DOS/PowerShell 窗口。
- 不要求用户安装 Rust、Cargo、Node.js 或执行开发命令。
- Rust 核心随桌面应用一起编译进应用程序。
- 当前分支仍处于开发预览阶段，安装包必须以 GitHub Actions 成功构建并通过实际安装测试为准。

### 开发人员

环境要求：

- Windows 10/11 x64
- Node.js 22
- Rust stable
- MSVC C++ Build Tools / Windows SDK
- Tauri 2 所需系统依赖

本地开发命令：

```powershell
npm install
npm run typecheck
npm test
npm run build
npm run tauri dev
```

Rust workspace 测试：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --workspace
```

> 上述命令仅供开发人员使用，不是普通用户的启动方式。

### 关于本地辅助服务

旧工程包含 Python AI / 印前辅助服务。当前重构方向是逐步将必要的核心服务迁移到 Rust，并由桌面应用管理生命周期。当前分支已清除 Tauri 资源包中的旧 Python 印前服务启动脚本配置，但这不代表所有旧服务代码都已迁移或全部运行时依赖都已清除。未迁移的辅助服务不能被描述为已实现“完全内置”。

---

## 6. GitHub Actions 构建

工作流文件：`.github/workflows/main.yml`

当前 Windows 构建流程包含：

1. Windows x64 runner 初始化。
2. 检出项目源码。
3. 安装 Node.js 22。
4. 安装 Rust stable 和 `x86_64-pc-windows-msvc` target。
5. 执行 `cargo test --manifest-path src-tauri/Cargo.toml --workspace`。
6. 安装 NSIS。
7. 安装前端依赖。
8. 执行 TypeScript 类型检查。
9. 执行 Vitest。
10. 执行 Tauri Windows NSIS 安装包构建。
11. 上传 EXE 安装包构建产物。

运行入口：

- [GitHub Actions 工作流](https://github.com/YuanTU140/YutuGs-Photo/actions)
- [Rust 重构分支](https://github.com/YuanTU140/YutuGs-Photo/tree/rust-core-v2-foundation)
- [Rust 重构 Pull Request](https://github.com/YuanTU140/YutuGs-Photo/pull/1)

只有当工作流全部必要步骤成功，且安装包在干净 Windows 环境中完成安装、启动和基本功能测试后，才可宣布该构建可交付。构建成功不自动代表全部文件格式兼容或功能完整。

---

## 7. 版本与发布规范

重构期间必须统一以下版本字段，避免前端、Tauri、Rust crate、安装包和文档各自显示不同版本：

- `package.json`
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`
- Rust workspace crates
- README、变更记录和验证报告
- GitHub Actions artifact 名称

每次发布至少应附带：

- 本次新增、修改和暂未实现的功能清单。
- Rust、TypeScript、前端测试结果。
- Windows 安装包构建结果。
- 安装、启动、卸载和升级测试结果。
- 文件格式样本、导入/导出及往返验证报告。
- 已知问题和兼容性限制。

当前仓库的 package、Tauri 和 Rust crate 版本字段仍需统一；本 README 不将旧版本号误写成已经发布的统一正式版本。

---

## 8. 重构路线图

### Phase 1 — Rust 文档基础（已开始）

- 文档模型、画板、图层、对象和资源结构。
- 数据校验、序列化、图层命令及基础撤销/重做。
- Tauri 命令桥接。

### Phase 2 — 原生编辑引擎（进行中）

- Rust 接管文档状态和编辑命令。
- 对象选择、移动、缩放、旋转和矩阵变换。
- 贝塞尔路径、节点编辑、路径布尔和分组。
- 图层蒙版、对象关系和增量历史。
- 统一专业工作区与快捷键系统。

### Phase 3 — 渲染引擎

- GPU 渲染和大画布分块。
- 像素图层、画笔、选区、橡皮擦和图像滤镜。
- 矢量场景渲染、文字排版和字体管理。
- 色彩管理与 ICC 工作流。

### Phase 4 — 通用文件格式

- PNG、JPEG、WebP、SVG 的可靠导入导出。
- PDF 多页、矢量、字体和透明度处理。
- 文件损坏检测、资源管理和格式回归测试。

### Phase 5 — 专业格式

- PSD 图层、蒙版、文字和混合模式。
- PDF 兼容 AI 与 Illustrator 专有内容的能力边界。
- EPS 矢量结构与 PostScript 兼容性。
- CDR 按 CorelDRAW 版本建立导入、转换和测试矩阵。

### Phase 6 — 专业工作流与发布

- Photoshop / Illustrator / CorelDRAW 风格工作区预设。
- 快捷键配置、面板布局和用户偏好保存。
- CMYK、ICC、专色、出血、PDF/X 和印前检查。
- Windows 安装、升级、卸载和稳定性验收。

---

## 9. 贡献与问题反馈

提交问题时请尽量提供：

- Windows 版本及系统架构。
- 软件构建编号或 Git commit。
- 复现步骤、预期结果和实际结果。
- 相关文件格式及文件来源软件版本。
- GitHub Actions 构建链接或错误日志。

请勿在公开 Issue 中上传包含个人隐私、商业机密或未授权字体/素材的文件。

---

## 10. 项目声明

YutuGs-Photo 是独立开发项目，与 Adobe 或 Corel 公司没有隶属、授权或官方合作关系。Photoshop、Illustrator、CorelDRAW 及相关商标归各自权利人所有。

“融合 Photoshop、Illustrator、CorelDRAW 工作流”是产品设计目标，不表示复制其专有代码、资源或全部功能，也不表示当前开发预览版已经达到这些商业软件的完整功能水平。

**当前状态：Rust 核心与专业工作区持续重构中。请勿将开发分支或未通过安装验收的构建用于关键生产任务。**
