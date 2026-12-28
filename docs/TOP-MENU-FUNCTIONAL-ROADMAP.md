# Top Menu Functional Development Roadmap

## Purpose

Replace disabled or placeholder top-menu actions with real editor operations. Menu items must not be enabled until their operation is connected to the document model, undo/redo, selection rules, persistence, and regression tests.

## Delivery order

### Track A — Raster and image adjustments (highest priority)

**A1. Image Size / Bitmap Resampling**
- Define whether the command targets the selected raster object, the active artboard/document, or both; expose separate, unambiguous actions.
- Selected raster object: preserve aspect-ratio lock, independent width/height, interpolation choice (nearest, bilinear, bicubic), and position; update its embedded asset and geometry in one undoable transaction.
- Document image size: update pixel dimensions and resolution metadata without conflating this with artboard/canvas size. Define resampling on/off semantics.
- Preserve source asset until the replacement is committed; guard memory/pixel limits and report failures without damaging the document.
- Acceptance: pixel dimensions, object geometry, DPI, aspect ratio, undo/redo, save/reopen and PNG export tests.

**A2. Levels**
- RGB composite and per-channel input black/white points plus gamma; clamp and validate ranges.
- Implement deterministic 8-bit pixel processing first; keep algorithm interfaces ready for higher bit depths.
- Non-destructive adjustment record and/or reversible raster result; preview must not mutate the source before Apply.
- Acceptance: known pixel fixtures, neutral settings identity, channel isolation, clipping/gamma, undo/redo and reopen.

**A3. Curves**
- RGB composite and individual channel curves with editable control points.
- Stable monotone interpolation or documented cubic interpolation; enforce finite points and [0,255] output.
- Preview, reset, apply/cancel and undo/redo.
- Acceptance: identity curve, endpoints, monotonicity, channel isolation, reference pixel fixtures and persistence.

**A4. Invert**
- Invert RGB channels while preserving alpha; define behavior for grayscale and transparent pixels.
- Apply to selected raster objects first; vector fills/strokes require a separate vector-aware command and must not be silently rasterized.
- Acceptance: exact pixel tests including alpha and undo/redo.

**A5. Desaturate**
- Convert RGB to grayscale using a documented luminance formula (linear-light or sRGB-weighted behavior explicitly specified).
- Preserve alpha and source dimensions; optional later extension for channel-mixer controls.
- Acceptance: neutral gray fixtures, alpha preservation and undo/redo.

**A6. Feather**
- Define the supported selection model. First support feathering a raster selection/mask with a radius in document units; do not approximate it by blurring the entire selected object.
- Implement a soft alpha mask with edge-distance falloff, preview and apply/cancel.
- Vector path feathering is a separate non-destructive appearance/effect feature; do not silently convert paths to bitmaps.
- Acceptance: edge alpha fixtures, zero-radius identity, mask bounds, undo/redo and save/reopen.

### Track B — Additional image effects

- Auto adjustment and histogram equalization.
- Brightness/contrast with consistent raster and vector semantics.
- Channel mixer and replace color.
- Noise generation/reduction, median/minimum/maximum and moiré reduction.
- Directional, motion, radial, zoom and smart blur.
- Each effect needs a defined pixel domain, parameter bounds, alpha behavior, performance limits, preview and regression fixtures before menu enablement.

### Track C — Slices and annotations

**Slices**
- Slice objects with stable IDs, bounds, export format/scale, name, and optional optimization settings.
- Create/edit/move/resize/delete, layer-aware and document-bound snapping, slice export.
- Persist in YGS and include in undo/redo.

**Annotations**
- Anchored comment/annotation objects with author, timestamp, text, color, visibility, and target object/artboard reference.
- Repositioning and orphan handling when targets are deleted.
- Save/reopen and export visibility rules.

### Track D — Multi-document management

- Per-tab document session, dirty state, save path, undo/redo stack, active selection and viewport.
- New/open/import, tab switching, close one/close all, save/save as, unsaved-change confirmation.
- Cross-document copy/paste with asset ID remapping and format-aware paste.
- Acceptance: two or more documents remain isolated through edits, undo/redo, switching, save/reopen and close flows.

### Track E — AI/CDR format engines

- AI: distinguish PDF-compatible AI from classic PostScript-based AI; use vector parsers, preserve objects, text, clipping, gradients and supported effects; report unsupported features.
- CDR: build a version-aware reader with fixtures from multiple CorelDRAW generations; determine native container/records, text/font handling, curves, fills, outlines, effects and linked assets.
- Export only after the matching object model and writer exist; no raster-in-PDF/EPS/AI masquerading as vector output.
- Acceptance: import → object edit → native/vector export → close → reopen → edit, with fixture-based compatibility matrix.

## Engineering constraints

- Keep menu actions disabled until the corresponding task passes its acceptance tests.
- All edits must use the existing document/history transaction path or a deliberate equivalent; no direct DOM-only visual changes.
- Large raster operations must enforce pixel/memory limits and avoid blocking the UI; use worker/off-thread processing when the size warrants it.
- Preserve original assets for cancel and undo; avoid repeated lossy recompression.
- Add tests for algorithm correctness, alpha handling, invalid inputs, history, persistence, and Windows packaging.
- A green CI build is necessary but is not proof of image fidelity or format compatibility.

## Initial implementation sequence

1. Raster pixel-processing core and deterministic tests.
2. Selected raster image resize/resample.
3. Invert and desaturate (simple, fully testable pixel operations).
4. Levels and curves (preview + parameterized controls).
5. Raster selection feathering (mask-based, not whole-object blur).
6. Document image-size/DPI semantics.
7. Enable each menu item only after its task is integrated and tested.

## Implementation status (2026-12-28)

### Implemented in the first raster pass
- Pure RGBA processing core: RGB inversion, weighted-luminance desaturation, composite RGB levels, composite RGB curves, alpha-edge feathering, and nearest/bilinear/bicubic resampling.
- Selected raster objects can be processed through the menu; each result is stored as a new embedded asset and committed through one undoable batch command. Original assets remain available for undo.
- The current “羽化” action feathers the selected bitmap's existing alpha silhouette and canvas boundary. It is explicitly not presented as vector-path selection feathering.
- Added deterministic pixel-algorithm tests and history/undo/redo tests for asset replacement.

### Still open before calling Track A complete
- Preview/cancel controls and dedicated parameter dialogs instead of prompt-based input.
- Per-channel levels/curves controls and curve-graph interaction.
- A true selection-mask model and feathering of arbitrary raster selections; vector-path feathering remains separate.
- Document-level image dimensions/DPI semantics, distinct from artboard resizing.
- More resampling quality fixtures, large-image performance tests, and Windows runtime validation.
- Non-destructive adjustment-layer previews and full persistence of editable adjustment parameters.
