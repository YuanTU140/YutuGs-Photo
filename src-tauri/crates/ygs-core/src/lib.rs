//! Native document and command foundation for YutuGs-Photo.
//! This crate is intentionally UI-independent so the editor can move from
//! TypeScript-owned state to a Rust-owned document model incrementally.

mod command;
mod command_v3;
mod document;

// Versioned native vector document schema. The legacy Document remains available
// for compatibility while new importers target NativeDocumentV3.

mod document_v3;
mod migration;
mod session_v3;
pub use document_v3::{
    NativeDocumentV3, NativeArtboard, NativeLayer, NativeLayerKind, NativeObject, NativeObjectKind,
    NativePath, PathNode, PathSegment, Point, Matrix, Fill, Stroke, Gradient,
    GradientStop, Color, ColorValue, GroupData, ClipPath, Mask, NativeAsset,
    NativeAssetKind, NativeGuide, NativeSourceFileV3, TextData, Transform, BlendMode, FillRule, NodeKind, PsdLayerMetadata, PsdLayerBounds, PsdMaskMetadata, PsdChannelMetadata, PsdTaggedBlock, PsdVectorMaskMetadata, PsdLayerEffectKind, PsdLayerEffect, PsdLayerEffects, PsdSmartObjectKind, PsdSmartObjectMetadata, PsdAdjustmentKind, PsdCurvePoint, PsdAdjustmentData, PsdTextRun, PsdTextMetadata,
};

pub use migration::{migrate_legacy_document, MigrationResult, MigrationWarning};
pub use session_v3::{NativeSessionRegistryV3, NativeSessionSnapshotV3};
pub use command::{EditError, EditorSession, EditCommand};
pub use command_v3::{EditCommandV3, EditErrorV3, EditorSessionV3};
pub use document::{
    Artboard, Bounds, ColorSpace, Document, DocumentError, GraphicObject,
    GraphicObjectKind, Layer, LayerKind, MediaAsset,
};

/// Public engine version exposed to the desktop shell and diagnostics.
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_document() -> Document {
        Document {
            id: "doc-1".into(),
            name: "Untitled".into(),
            color_space: ColorSpace::Srgb,
            artboards: vec![Artboard {
                id: "board-1".into(),
                name: "Artboard 1".into(),
                width: 1200.0,
                height: 800.0,
                dpi: 300.0,
                layer_ids: vec!["layer-1".into()],
            }],
            layers: vec![Layer {
                id: "layer-1".into(),
                name: "Layer 1".into(),
                kind: LayerKind::Vector,
                visible: true,
                locked: false,
                opacity: 1.0,
                object_ids: vec!["object-1".into()],
            }],
            objects: vec![GraphicObject {
                id: "object-1".into(),
                layer_id: "layer-1".into(),
                bounds: Bounds { x: 10.0, y: 10.0, width: 100.0, height: 80.0 },
                kind: GraphicObjectKind::Rectangle,
                fill: Some("#ff0000".into()),
                stroke: None,
                stroke_width: 0.0,
            }],
            assets: vec![],
        }
    }

    #[test]
    fn valid_document_passes_validation() {
        assert!(sample_document().validate().is_ok());
    }

    #[test]
    fn invalid_layer_reference_is_rejected() {
        let mut doc = sample_document();
        doc.artboards[0].layer_ids[0] = "missing".into();
        assert!(doc.validate().is_err());
    }

    #[test]
    fn layer_visibility_is_undoable_and_redoable() {
        let mut session = EditorSession::new(sample_document()).unwrap();
        session.apply(EditCommand::SetLayerVisibility {
            layer_id: "layer-1".into(),
            visible: false,
        }).unwrap();
        assert!(!session.document().layers[0].visible);
        session.undo().unwrap();
        assert!(session.document().layers[0].visible);
        session.redo().unwrap();
        assert!(!session.document().layers[0].visible);
    }

    #[test]
    fn document_round_trips_as_json() {
        let doc = sample_document();
        let json = serde_json::to_string(&doc).unwrap();
        let decoded: Document = serde_json::from_str(&json).unwrap();
        assert!(decoded.validate().is_ok());
        assert_eq!(decoded.id, doc.id);
    }
}
