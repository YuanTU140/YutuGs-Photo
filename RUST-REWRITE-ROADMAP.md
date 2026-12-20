# YutuGs-Photo Rust Rewrite Roadmap

## Product objective

Build one professional desktop editor combining three workflows:
- Raster/photo editing (Photoshop-class workflow).
- Vector illustration and typography (Illustrator-class workflow).
- Page layout, curves, prepress and packaging artwork (CorelDRAW-class workflow).

This is a staged engineering target, not a claim of feature parity with those commercial products.

## Architecture decisions

- Desktop shell: Tauri 2.
- Native document/editing core: Rust workspace crates, beginning with `ygs-core`.
- UI: retain the existing React/TypeScript shell during migration; move document truth and editing commands into Rust through typed Tauri commands. This avoids a risky all-at-once rewrite of the interface.
- Rendering: move toward a GPU-backed renderer (wgpu) with explicit raster tiles and vector scene graph. Do not use Canvas 2D as the editing/rendering core.
- Persistence: versioned YGS project container with manifest, structured document graph, and separately stored binary assets.
- File I/O: format-specific adapters. Import/export capability must be described separately from native round-trip editability.
- Tests: Rust unit/integration tests, golden-file format tests, malformed-file fuzz tests, and Windows installer CI.

## Migration phases

1. **Native document foundation** — stable document graph, validation, command transactions, undo/redo, serialization contracts.
2. **Native editing engine** — object selection, transforms, bezier paths, boolean geometry, text layout, layer/group/mask model.
3. **Renderer** — GPU compositing, raster tile engine, vector scene renderer, color management and ICC pipeline.
4. **Portable formats** — PNG/JPEG/WebP/SVG/PDF import/export with round-trip fixtures.
5. **Professional formats** — PSD layered import/export, PDF-compatible AI, EPS, and CDR versioned import/conversion. Each format gets an explicit support matrix.
6. **Unified workspace** — Photoshop/Illustrator/CorelDRAW-inspired panels, tool modes, context-sensitive property bar, customizable shortcuts and workspaces.
7. **Prepress and release** — CMYK/ICC, bleed, spot-color roadmap, PDF/X validation, Windows installer and regression suite.

## Format honesty and acceptance

- PNG/JPEG/WebP: pixel fidelity and metadata tests.
- SVG: object-level editability for supported SVG elements; unsupported filters/CSS/external resources reported.
- PDF: page count, vector/text preservation and font substitution reported.
- PSD: distinguish flattened preview, merged composite, and editable layers; never label a flattened import as layered PSD support.
- AI: distinguish PDF-compatible files from Illustrator-private content.
- EPS: distinguish editable paths from rasterized preview.
- CDR: record tested CorelDRAW file versions and object types; unsupported versions must fail safely or offer a conversion path.
- Save/export acceptance requires opening the exported file in independent readers and comparing geometry, appearance, text and color.

## Initial crate

`src-tauri/crates/ygs-core` establishes a UI-independent Rust document graph, validation, layer editing commands, JSON round-trip tests, and undo/redo. It is a foundation only; it does not yet implement raster painting, GPU rendering, advanced typography, or the listed interchange formats.
