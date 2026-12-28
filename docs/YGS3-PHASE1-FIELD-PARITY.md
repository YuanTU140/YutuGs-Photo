# YGS3 Phase 1 — Document Model Parity Ledger

This ledger is the implementation checklist for making YGS3 the canonical editor document. It is based on the YGS2 model and the #806 source baseline. A green CI build is not a migration gate.

## Rules

- Every field must be represented as a first-class YGS3 field or preserved in a typed, versioned extension with defined edit semantics.
- A converter that silently substitutes defaults is not lossless.
- The canvas must not switch to YGS3 while any required field is only preserved as an opaque YGS2 snapshot.
- The legacy snapshot is a recovery bridge, not the future canonical data model.
- Each document tab must own an isolated YGS3 session and history.
- Rendering, hit testing, selection, commands, undo/redo, save and reopen must consume the same committed YGS3 state.

## Field parity inventory

| YGS2 area | Fields / behavior | #806 mapping status | Required work before canonical switch |
|---|---|---|---|
| Document identity | magic, schema, id, name, app version | Partial | Define YGS3 app/version metadata and migration policy. |
| Document geometry | units, resolution DPI | Mapped | Validate unit conversion and persist through native save/load. |
| Color model | RGB/CMYK/Grayscale | Incomplete | Native color-space semantics and profile-aware conversions. |
| Color management | working RGB profile, output CMYK profile, rendering intent, black-point compensation, ink limit | Snapshot only | First-class color-management model and tests. |
| Document setup | application mode, preset, orientation, bit depth, pixel aspect, profile, artboard layout/spacing, bleed, raster PPI, preview mode, pixel-grid alignment | Snapshot only | Native print/setup schema and roundtrip tests. |
| Packaging metadata | bag type, capacity, dimensions, folds, bleed | Snapshot only | Typed packaging extension or native domain schema. |
| Artboards | id, name, origin, dimensions, background, layer membership | Partial | Preserve all artboards and support insert/delete/reorder without fallback failure. |
| Layers | id, name, parent, object order, visibility, lock, opacity, fill opacity, blend mode, kind | Partial | Complete layer tree commands and exact kind/blend-mode mapping. |
| Vector objects | id, name, layer, affine transform, opacity, visibility, lock | Partial | Stable IDs and full command coverage. |
| Projective transforms | 3×3 projective matrix | Not mapped | Native projective transform representation and renderer/hit-test support. |
| Paths | nodes, handles, node kinds, segments, subpaths, closure, fill rule | Partial | Mixed-subpath semantics and renderer/editor parity. |
| Text | content, baseline, family, size, weight, style, spacing | Partial | Full text layout, font fallback/embedding and text-on-path semantics. |
| Paints | solid colors and legacy two-stop linear gradients | Partial | Native gradient coordinate systems, spread, transforms, multi-stop and radial/mesh/pattern support. |
| Strokes | paint, width, cap, join, miter, dash array | Partial | Preserve all stroke semantics and avoid implicit defaults. |
| Effects | object filters, adjustment stacks and masks | Snapshot/blocker | Native effect graph, mask assets and deterministic rendering. |
| Raster assets | asset ids, MIME, byte length, hash, storage key, dimensions, bytes | Partial | Native asset store, deduplication, external URI resolution and edit-safe replacement. |
| Source files | original imported files and metadata | Snapshot only | Versioned source-asset records and persistence policy. |
| Guides | axis, position, lock, visibility, color, artboard/canvas scope | Mapped | Validate all guide operations in native session. |
| Spot inks | plate ids, names, colors and process/spot kind | Snapshot/blocker | Native separation/spot-color model and export semantics. |
| Adjustments | levels, curves, hue/saturation, brightness/contrast, blur, masks | Snapshot/blocker | Native adjustment stack and non-destructive render pipeline. |
| Metadata | created/modified timestamps and future provenance | Snapshot only | Native metadata schema and save/update policy. |
| Multi-document state | tab identity, viewport, active artboard, selection, undo/redo | UI currently YGS2 | Per-tab YGS3 session lifecycle and isolation tests. |

## Phase 1 implementation order

1. Make the migration audit execute the actual YGS2→YGS3 projection and convert thrown conversion errors into explicit blockers. The audit must never throw or report safe when projection fails.
2. Add focused tests for unsupported/malformed paints, missing raster assets, malformed dash values, source-file preservation and every snapshot-only field.
3. Complete YGS3 first-class fields and serde validation, including document setup, color management, metadata, spot inks, adjustments, projective transforms and source assets.
4. Implement complete bidirectional adapters only for the transitional YGS2 compatibility projection. Fail loudly on unsupported edits; do not silently coerce.
5. Replace per-command stateless Rust session construction with persistent per-tab YGS3 sessions supporting apply/undo/redo/replace/snapshot.
6. Move the main canvas and command dispatcher to YGS3 after the parity audit has no blockers for supported documents.
7. Add representative YGS2 fixture roundtrip tests and Windows packaged runtime smoke tests.

## Current gate

**Phase 1 is active and not complete.** The main editor remains YGS2. The current YGS3 conversion and Rust validation are groundwork only. Do not advertise YGS3 as the canonical editor until the above gates pass.

## Persistent Rust session implementation status (2026-12-28)

Implemented in the current branch:
- `NativeSessionRegistryV3` owns a process-lifetime map of `session_id → EditorSessionV3`, guarded by a mutex.
- Tauri commands create, apply, undo, redo, snapshot, replace and close a specific session.
- Replacing a document validates it before mutation and clears only that session's undo/redo history.
- The frontend `NativeDocumentV3Controller.open(sessionId, document)` binds to the Rust session and delegates all edits/history/snapshots to it. It serializes calls per controller and rejects use after close.
- Added a checksummed `.ygs3` persistence envelope (`magic=YGS3`, schema version 3, SHA-256 payload checksum) that embeds native asset bytes. Controller helpers `openFile` and `saveBlob` reopen/save the authoritative Rust session snapshot.
- Rust tests cover two-tab isolation, independent undo/redo, replacement/history reset, duplicate IDs, unknown IDs and closing one session without affecting another. Frontend tests cover command routing and controller lifecycle.

Not yet complete:
- The React tab store still uses YGS2 `HistoryState` as the live editing model. The new Rust sessions/controller are infrastructure, not yet the canvas source of truth.
- Existing App `.ygs` save/open remains the YGS2 format. The new `.ygs3` file serializer and controller-level open/save APIs are implemented and tested, but the App file dialogs and current document tab model have not yet been switched to them.
- Canvas rendering, hit testing, selection, path-node editing, layer panels and all existing commands are not yet routed through the YGS3 session.
- Closing/reopening tabs in the current App does not yet create/restore/close the corresponding Rust session automatically.

Next gate:
1. Define and test a versioned YGS3 save envelope (document + schema + asset payload integrity).
2. Add per-tab controller ownership to the App tab model, with lifecycle cleanup and session restoration after opening files.
3. Introduce a command adapter for the subset of YGS2 editor commands that can be represented losslessly; block unsupported commands rather than silently desynchronize models.
4. Move canvas rendering and selection to YGS3 only after document parity and command coverage gates pass.
