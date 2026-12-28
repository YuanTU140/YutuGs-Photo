# YGS3 Unified Vector Engine & Five-Format Compatibility

## Project decision

The project is now in the **YGS3 Unified Vector Engine & Five-Format Compatibility** workstream. Stop adding unrelated editor features until the migration gates below are met. Preserve the existing desktop UI, tools, shortcuts, infinite canvas, multi-document tabs, and working YGS2 files while the engine is migrated.

A successful CI run proves only that the tested source builds. It does not prove format compatibility.

## Verified baseline (branch: rename-yutugs-visual-communication)

- The live React editor state is still `HistoryState<YgsDocument>` from `src/core/history.ts`; `App.tsx` reads and edits `history.document`.
- `App.tsx` converts that YGS2 document to YGS3 and calls `validate_native_document_v3` in an effect. This is validation of a projection, not YGS3 ownership of the editor.
- SVG import calls `import_svg_to_native_document_v3`, but the current canvas is populated from the TypeScript `importSvgText()` result. The Rust YGS3 document is not used as the canvas document.
- `NativeDocumentV3Controller` exists but is not connected to the main canvas command/history path.
- The current YGS2→YGS3 converter is not lossless: it substitutes object IDs for names, hardcodes several stroke fields, does not encode projective transforms and several YGS2-only object features, and the reverse adapter does not fully apply object transforms, layer changes, or newly inserted native objects.
- The current YGS3 model is a useful foundation, but it does not yet represent every YGS2 document feature required by the existing application.

## Non-negotiable migration rules

1. Do not switch the canvas to YGS3 until the compatibility audit reports no unhandled data-loss blockers for the document being migrated.
2. Do not silently discard fields. Unsupported content must be preserved in a typed extension/compatibility payload or produce a clear blocker/warning.
3. Do not claim an import is editable merely because a parser returned a YGS3 JSON value. The returned document must become the actual canvas document and all supported tools must operate on it.
4. Keep legacy YGS2 read/write compatibility during migration. Existing user documents must not be destructively rewritten.
5. Every command must update the canonical YGS3 state, pass Rust validation, update undo/redo, and update the canvas projection from that same committed state.
6. Save/reopen tests must validate the actual saved document, not only an in-memory conversion.
7. No format is complete until real-file import → object-level edit → native vector export → close → reopen → edit again succeeds.

## Work phases and exit gates

### Phase 1 — Make YGS3 the real editor document model

- Inventory every YGS2 document, layer, object, asset, artboard, color, print, adjustment, and metadata field used by the app.
- Extend YGS3 and its TypeScript schema so all required fields have explicit representations or versioned extension payloads.
- Implement loss-aware YGS2↔YGS3 migration with stable IDs, names, transforms, projective transforms, paints, stroke attributes, groups, layer types, artboard origins, assets, guides, print settings, and metadata.
- Build a YGS3-backed history/session for each document tab.
- Route editor commands through the Rust YGS3 command engine; keep only a deliberate rendering/UI compatibility projection where needed.
- Make the canvas, selection, hit testing, layer panel, node editor, save/load, and undo/redo consume the same committed YGS3 document.
- Remove the misleading “YGS3 connected” status until this gate is met.

**Exit gate:** existing tools still work; all supported commands operate on YGS3; undo/redo and multi-tab switching are correct; representative legacy YGS2 documents round-trip without loss; CI and runtime smoke tests pass.

### Phase 2 — Complete shared vector editing/rendering

- Support path subpaths, cubic/quadratic curves, groups, text, images, gradients, patterns, clips, masks, blend modes, and transforms in the shared document/rendering pipeline.
- Verify selection, node editing, object transforms, layer operations, copy/paste, alignment, boolean operations, and undo/redo against YGS3.
- Preserve the current UI and shortcuts; do not replace working interaction design during the engine migration.

**Exit gate:** representative vector documents can be edited object-by-object without falling back to a flattened page image.

### Phase 3 — Format importers

Implement and test independent import paths:
- SVG: complete CSS cascade, transforms, gradients, patterns, clipping, masks, text, groups, images, and path semantics.
- PDF: content-stream interpretation, paths, text/font handling, images, clipping, shadings/patterns, transparency, and multi-page handling.
- EPS/PS: bounded PostScript interpreter with explicit operator/resource support and security limits.
- AI: detect PDF-compatible AI versus classic Postscript-based AI and route to the correct parser; report unsupported Illustrator features.
- CDR: implement a version-aware native reader or a clearly identified supported interchange route. Do not treat extension detection or PDF preview as native CDR support.

**Exit gate:** real fixture files for each declared supported version produce editable YGS3 objects and a precise warning report.

### Phase 4 — Vector exporters and native save

- Implement separate SVG, PDF, EPS, AI, and CDR exporters.
- Do not wrap a raster image in PDF/EPS and call it vector export.
- Report features that cannot be represented in a target format.
- Preserve the editable YGS3 source document independently of lossy interchange exports.

**Exit gate:** export files contain real vector/text/image structures and reopen in Yutu as editable objects for the declared compatibility subset.

### Phase 5 — Compatibility and regression certification

For each format and supported version, automate:
1. Open a real fixture.
2. Assert object/layer/artboard counts and key geometry/style values.
3. Move/transform objects and edit path nodes and text.
4. Change paint/stroke/opacity and layer state.
5. Undo and redo.
6. Export to the same format.
7. Close and reopen the exported file.
8. Re-check geometry, text, styles, and editability.
9. Run the same fixtures against Windows x64 packaged builds.

Publish a compatibility matrix distinguishing full, partial, and unsupported features. Never use “fully compatible” without passing the relevant round-trip suite.

## Current status

- CI baseline: Actions run #806 succeeded for commit `fdecf01b28b2e72fac766321131ee3e615e53e63`. This proves build/package success only; it is not format-compatibility certification.
- Phase 1 is **active and not complete**. The field-by-field inventory is maintained in [`YGS3-PHASE1-FIELD-PARITY.md`](./YGS3-PHASE1-FIELD-PARITY.md).
- Initial Phase 1 hardening: the YGS2→YGS3 migration audit now executes the real projection and turns conversion exceptions into explicit blockers; it also identifies raster assets with neither embedded bytes nor a storage reference. Regression tests cover malformed stroke dash data and missing raster payloads.
- The React canvas, command/history path and document tabs are still YGS2-owned. Do not switch the canvas source of truth until the native schema, per-tab Rust sessions, render/edit path, save/load and legacy roundtrip gates are complete.
