# PSD Engine Audit: PhotoCraft vs YutuGs

Date: 2026-12-28
Scope: PSD/PSB only. Other interchange formats are deliberately out of scope.

## Executive conclusion

PhotoCraft contains a mature, dedicated PSD/PSB pipeline. Its reusable format engine is the standalone `craft-psd` crate from `storytold/craft-libs` (MIT OR Apache-2.0, pinned by PhotoCraft at `1e872cb47ad5b32bf2d2e3c5aa30e2b9eec913f3`). The application-level importer/exporter is `photocraft-io`, especially `crates/io/src/psd_import.rs` and `crates/io/src/psd_export/`.

The 109 KB importer and 82 KB exporter are **not** drop-in files for Yutu: they depend on PhotoCraft's own document, color, raster, text, smart-object, composition and memory-budget crates. Copying them into Yutu would import a large part of another editor's architecture and would not compile against YGS2/YGS3.

The correct reuse boundary is:
1. Reuse/adapt the standalone `craft-psd` format parser/writer and its PSD/PSB data model.
2. Implement a focused YGS3 adapter that maps PSD layer records, groups, channel pixels, masks, text descriptors, adjustment descriptors, smart-object payloads and resources to YGS3.
3. Keep the editor UI and command/history implementation in Yutu. Do not transplant PhotoCraft's entire application or UI.

## PhotoCraft source findings

| Source | Responsibility | Reuse decision |
|---|---|---|
| `crates/psd/src/lib.rs` in craft-libs | Standalone PSD/PSB parser/writer, channel decoders, descriptors, text engine data, smart-object and adjustment metadata views | Primary format engine candidate |
| `crates/psd/src/file.rs` | PSD/PSB file structure, image resources, layer info and merged image | Use through public `PsdFile` API |
| `crates/psd/src/layer.rs` | Layer records, channels, channel rectangles, masks, blending ranges, compression | Use through public API |
| `crates/psd/src/tree.rs` | Reconstructs nested groups from PSD section dividers; handles malformed nesting | Reuse tree algorithm/API |
| `crates/io/src/psd_import.rs` | Maps PSD records and channel planes into PhotoCraft's native document; supports masks, vector masks, groups, type layers, smart objects, adjustment/fill layers, extra channels, metadata and damage recovery | Port concepts selectively; do not copy wholesale |
| `crates/io/src/psd_export.rs` and `psd_export/*` | Builds PSD/PSB from native layers, writes masks/resources/text/smart-object data, merged preview, compression, PSB size fallback | Port concepts selectively after YGS3 model parity |
| `crates/io/src/psd_budget.rs`, `psd_gate.rs` | Memory estimate, hard/soft limits and explicit approval for large PSDs | Adopt safety design in Yutu |
| `crates/io/tests/it/psd_*.rs` | Structural, channel, compression, mask, text, color-depth and round-trip regression tests | Build a smaller YGS3-specific corpus and round-trip suite |

The `craft-psd` README documents:
- PSD v1 and PSB v2 headers and files.
- 1/8/16/32-bit channels and all standard PSD color modes.
- Raw, RLE, ZIP and ZIP-prediction channel compression.
- Nested layer groups, layer masks and real masks.
- Unknown tagged blocks/resources retained raw; unmodified files can be byte-for-byte round-tripped.
- Lazy channel decoding and file-source reading.
- ActionDescriptor and EngineData parsing.
- Text, smart-object, adjustment and fill metadata views.
- RGBA layer extraction and a PSD builder.

Important boundary: the low-level format crate does not composite the document. It parses/decodes channels and writes the merged image supplied by the caller. PhotoCraft's `photocraft-io` adapter supplies the document-model and compositing logic.

PhotoCraft's own importer deliberately falls back to flattened import for Indexed, Bitmap, Duotone and Multichannel modes in some cases; its documentation and warnings do not claim every PSD feature is fully editable. This is a useful standard for Yutu: report degradations instead of silently pretending that unsupported features remain editable.

## Yutu current implementation findings

Current code already includes `ag-psd@^34.2.8`:
- `src/App.tsx` imports `readPsd` and `writePsd`.
- `importPsdFile()` reads the PSD, creates one YGS layer per source record and embeds the original PSD bytes in `sourceFiles`.
- Pixel-bearing source layers are converted to PNG assets and YGS image objects; group parent IDs, visibility, lock and blend-mode labels are copied.
- `exportPsd()` walks YGS layers and uses `writePsd()` to write a PSD with separate rasterized layer canvases and nested groups.

Current limitations found directly in code:
1. PSD text layers are imported as pixel layers; editable text data is not mapped.
2. Adjustment layers are only represented as empty adjustment layer shells; adjustment parameters are not mapped.
3. User masks and vector masks are not applied or represented as native YGS masks.
4. Layer effects, clipping relationships, smart objects, embedded links, extra alpha/spot channels, color profiles and many resources are not mapped to editable YGS fields.
5. The source PSD is embedded in YGS, but the current PSD exporter rebuilds from the YGS model rather than updating the original PSD structure. Thus the embedded source is recovery data, not a lossless edit-back mechanism.
6. PSD import goes through browser Canvas/PNG conversion, so it is an 8-bit raster path and cannot preserve 16/32-bit channel precision.
7. PSD import had an opacity conversion defect: `ag-psd` reports PSD layer opacity as a byte (0..255), but Yutu clamped the raw number to 0..1. For example, 128 became fully opaque. The import now normalizes byte opacity to 0..1.
8. Group composite canvases could be imported on top of their child layers, causing duplicated visual content. Group records now remain structural containers; only leaf pixel layers create raster objects.
9. A flattened PSD with no layer records now falls back to its merged canvas when the parser supplies one; otherwise the user is warned that no pixels were imported.

## Implementation order for PSD only

### PSD-1: safe layered import foundation (this increment)
- Audit PSD layer tree depth/count/bounds before allocation.
- Normalize PSD byte opacity correctly.
- Keep groups structural and do not duplicate group composite canvases.
- Report text, adjustment, mask, vector mask, effects, clipping and smart-object features that are not yet editable.
- Add unit tests for layer audit, bounds, depth and opacity.

### PSD-2: native YGS3 PSD layer model
- Add first-class pixel layer content and per-layer pixel assets.
- Add layer mask/vector mask, clipping relation, layer effects, adjustment parameters, type-layer payload and smart-object payload.
- Preserve PSD layer IDs, source layer identity, resources and unknown tagged blocks in a structured, checksummed source payload.
- Make edits go through the YGS3 command/history system.

### PSD-3: real PSD channel import
- Use `craft-psd::PsdFile` and its channel decoders rather than routing all data through browser Canvas.
- Preserve layer offsets, channel data, 8/16/32-bit precision where YGS3 supports it, compression and PSD/PSB metadata.
- Add bounded-memory import, cancellation and explicit approval for high-memory files.

### PSD-4: native PSD/PSB export
- Build PSD layers and groups from YGS3, including per-layer channels, masks, blend/clipping data, text/adjustment/smart-object blocks where supported.
- Generate a correct merged composite.
- Write PSD when it fits the format limit and PSB when it exceeds the PSD limit.
- Emit precise warnings for any unsupported YGS feature.

### PSD-5: interoperability certification
- Test real Photoshop-generated fixtures plus generated synthetic cases.
- Open in Yutu → edit → save PSD/PSB → reopen in Yutu.
- Open exported PSD in Photoshop or another independent reader and compare layer tree, visibility, opacity, offsets, masks and composite.
- Keep a feature-by-feature compatibility ledger; do not call PSD “complete” until the relevant tests pass.

## Current increment changed

- Added `src/io/psd.ts`: reusable PSD layer-tree safety audit, feature-gap reporting and correct opacity normalization.
- Updated `importPsdFile()` to use the audit, fix byte-opacity conversion, avoid importing group composite canvases as duplicate raster content, handle a merged-only PSD canvas and report unsupported layer features.
- Added `tests/psdImport.test.ts` for opacity, group/adjustment/pixel classification, feature reporting and safety limits.

No PhotoCraft application code was copied. The next major PSD step is to add `craft-psd` as a narrowly scoped Rust dependency and implement the YGS3 adapter only after the PSD-1 increment passes CI.
