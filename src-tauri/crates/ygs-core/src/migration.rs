//! Compatibility migration helpers for legacy YGS2/Rust documents.
use crate::{
    Artboard, ColorSpace, Document, GraphicObjectKind, LayerKind, NativeArtboard,
    NativeAsset, NativeAssetKind, NativeDocumentV3, NativeLayer, NativeObject,
    NativeObjectKind, Stroke, Transform, BlendMode, Fill, ColorValue, NativeLayerKind,
};
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MigrationWarning {
    pub object_id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MigrationResult {
    pub document: NativeDocumentV3,
    pub warnings: Vec<MigrationWarning>,
}

/// Converts the Rust legacy document representation into YGS3 without silently
/// discarding unsupported legacy path data or embedded asset bytes.
pub fn migrate_legacy_document(source: &Document) -> Result<MigrationResult, String> {
    source.validate().map_err(|e| format!("拒绝迁移无效的旧文档：{e}"))?;
    let assets: Vec<NativeAsset> = source.assets.iter().map(|asset| NativeAsset {
        id: asset.id.clone(),
        mime_type: asset.mime_type.clone(),
        kind: NativeAssetKind::Image,
        data: Arc::new(asset.data.clone()),
        external_uri: None,
        content_hash: None,
    }).collect();

    let layers: Vec<NativeLayer> = source.layers.iter().map(|layer| NativeLayer {
        id: layer.id.clone(),
        name: layer.name.clone(),
        parent_id: None,
        object_ids: layer.object_ids.clone(),
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        blend_mode: BlendMode::Normal,
        kind: match layer.kind { LayerKind::Raster => NativeLayerKind::Raster, LayerKind::Vector => NativeLayerKind::Vector, LayerKind::Text => NativeLayerKind::Text, LayerKind::Adjustment => NativeLayerKind::Adjustment, LayerKind::Group => NativeLayerKind::Group },
        fill_opacity: None, psd: None,
    }).collect();

    let artboards: Vec<NativeArtboard> = source.artboards.iter().map(|board| NativeArtboard {
        id: board.id.clone(),
        name: board.name.clone(),
        x: 0.0,
        y: 0.0,
        width: board.width,
        height: board.height,
        layer_ids: board.layer_ids.clone(),
        background: None,
    }).collect();

    let mut warnings = Vec::new();
    let objects: Vec<NativeObject> = source.objects.iter().map(|object| {
        let geometry = match &object.kind {
            GraphicObjectKind::Rectangle => NativeObjectKind::Rectangle {
                x: object.bounds.x, y: object.bounds.y,
                width: object.bounds.width, height: object.bounds.height, rx: 0.0, ry: 0.0,
            },
            GraphicObjectKind::Ellipse => NativeObjectKind::Ellipse {
                cx: object.bounds.x + object.bounds.width / 2.0,
                cy: object.bounds.y + object.bounds.height / 2.0,
                rx: object.bounds.width / 2.0, ry: object.bounds.height / 2.0,
            },
            GraphicObjectKind::Path { data, .. } => {
                warnings.push(MigrationWarning {
                    object_id: object.id.clone(),
                    message: "旧版路径以原始 SVG path 数据保留；完成路径解析前不转换为节点，以避免几何损失。".into(),
                });
                NativeObjectKind::Unknown { format: "legacy-svg-path".into(), payload: data.clone() }
            }
            GraphicObjectKind::Text { text, font_family, font_size } => NativeObjectKind::Text {
                data: crate::TextData {
                    text: text.clone(), font_family: font_family.clone(), font_size: *font_size, x: object.bounds.x, y: object.bounds.y,
                    font_weight: "normal".into(), font_style: "normal".into(),
                    letter_spacing: 0.0, line_height: 0.0, text_path_id: None, outlined: false,
                },
            },
            GraphicObjectKind::Image { asset_id } => NativeObjectKind::Image {
                asset_id: asset_id.clone(), x: object.bounds.x, y: object.bounds.y,
                width: object.bounds.width, height: object.bounds.height,
            },
        };
        NativeObject {
            id: object.id.clone(),
            name: object.id.clone(),
            layer_id: object.layer_id.clone(),
            transform: Transform::default(),
            projective_transform: None,
            geometry,
            fill: object.fill.as_deref().and_then(parse_hex_color).map(|color| Fill::Solid { color }),
            stroke: Stroke {
                paint: object.stroke.as_deref().and_then(parse_hex_color)
                    .map(|color| Fill::Solid { color }).unwrap_or(Fill::None),
                width: object.stroke_width,
                ..Stroke::default()
            },
            clip_path: None,
            mask: None,
            blend_mode: BlendMode::Normal,
            visible: true,
            locked: false,
        }
    }).collect();

    let document = NativeDocumentV3 {
        magic: "YGS3".into(),
        schema_version: 3,
        id: source.id.clone(),
        name: source.name.clone(),
        color_space: match source.color_space {
            ColorSpace::Srgb => "srgb",
            ColorSpace::DisplayP3 => "display_p3",
            ColorSpace::Cmyk => "cmyk",
            ColorSpace::Gray => "gray",
        }.into(),
        units: "px".into(),
        resolution_dpi: source.artboards.first().map(|board| board.dpi).unwrap_or(300.0),
        artboards, layers, objects, assets, guides: vec![],
        color_management: None, document_setup: None, packaging: None, spot_inks: vec![], adjustments: HashMap::new(), source_files: vec![], source_payloads: HashMap::new(),
    };
    document.validate()?;
    Ok(MigrationResult { document, warnings })
}

fn parse_hex_color(value: &str) -> Option<ColorValue> {
    let raw = value.trim().strip_prefix('#')?;
    let (r, g, b, a) = match raw.len() {
        3 => {
            let mut chars = raw.chars();
            let r = u8::from_str_radix(&format!("{}{}", chars.next()?, chars.clone().next()?), 16).ok()?;
            let g = u8::from_str_radix(&format!("{}{}", chars.next()?, chars.clone().next()?), 16).ok()?;
            let b = u8::from_str_radix(&format!("{}{}", chars.next()?, chars.clone().next()?), 16).ok()?;
            (r, g, b, 1.0)
        }
        6 => (u8::from_str_radix(&raw[0..2],16).ok()?,u8::from_str_radix(&raw[2..4],16).ok()?,u8::from_str_radix(&raw[4..6],16).ok()?,1.0),
        8 => (u8::from_str_radix(&raw[0..2],16).ok()?,u8::from_str_radix(&raw[2..4],16).ok()?,u8::from_str_radix(&raw[4..6],16).ok()?,u8::from_str_radix(&raw[6..8],16).ok()? as f64 / 255.0),
        _ => return None,
    };
    Some(ColorValue::Rgb { r, g, b, a })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Bounds, GraphicObject, Layer, MediaAsset};

    fn legacy() -> Document {
        Document {
            id: "doc".into(), name: "legacy".into(), color_space: ColorSpace::Srgb,
            artboards: vec![Artboard { id: "board".into(), name: "Board".into(), width: 640.0, height: 480.0, dpi: 300.0, layer_ids: vec!["layer".into()] }],
            layers: vec![Layer { id: "layer".into(), name: "Layer".into(), kind: LayerKind::Vector, visible: true, locked: false, opacity: 1.0, object_ids: vec!["rect".into(), "path".into()] }],
            objects: vec![
                GraphicObject { id: "rect".into(), layer_id: "layer".into(), bounds: Bounds { x: 10.0, y: 20.0, width: 100.0, height: 80.0 }, kind: GraphicObjectKind::Rectangle, fill: Some("#ff0000".into()), stroke: None, stroke_width: 0.0 },
                GraphicObject { id: "path".into(), layer_id: "layer".into(), bounds: Bounds { x: 0.0, y: 0.0, width: 50.0, height: 50.0 }, kind: GraphicObjectKind::Path { data: "M0 0 L50 50".into(), closed: false }, fill: None, stroke: Some("#000000".into()), stroke_width: 2.0 },
            ],
            assets: vec![MediaAsset { id: "asset".into(), mime_type: "image/png".into(), data: vec![1,2,3] }],
        }
    }

    #[test]
    fn migrates_geometry_and_preserves_legacy_path_payload() {
        let result = migrate_legacy_document(&legacy()).unwrap();
        assert_eq!(result.document.magic, "YGS3");
        assert!(matches!(result.document.objects[0].geometry, NativeObjectKind::Rectangle { .. }));
        assert!(matches!(&result.document.objects[1].geometry, NativeObjectKind::Unknown { payload, .. } if payload == "M0 0 L50 50"));
        assert_eq!(result.warnings.len(), 1);
        assert!(result.document.validate().is_ok());
    }

    #[test]
    fn migrates_embedded_asset_bytes() {
        let result = migrate_legacy_document(&legacy()).unwrap();
        assert_eq!(result.document.assets[0].data.as_slice(), &[1,2,3]);
    }

    #[test]
    fn rejects_invalid_legacy_document() {
        let mut doc = legacy();
        doc.layers[0].opacity = f64::NAN;
        assert!(migrate_legacy_document(&doc).is_err());
    }
}
