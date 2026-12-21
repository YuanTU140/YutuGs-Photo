# Rust Native Rewrite - alpha.3

The desktop executable now launches a native eframe/egui workspace instead of the legacy React editor. React sources remain in the repository as migration reference; they are still built by the existing Tauri packaging pipeline but are no longer the interactive desktop window.

Delivered: dark professional workspace, menu bar, context controls, tool rail, artboard, layer panel, properties panel, rectangle/ellipse drag creation, object selection, fill color, numeric X/Y/W/H, zoom and native UI tests.

This is a first native milestone, not Photoshop/Illustrator/CorelDRAW parity. Text and path editing, raster brush engine, transform handles, full undo/redo, ICC-managed CMYK, Pantone, PSD/AI/CDR round-trip remain migration tasks.
