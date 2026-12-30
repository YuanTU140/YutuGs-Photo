//! CDR to YGS3 document adapter.
//!
//! Geometry supported by the native model is converted to editable YGS3 objects.
//! Unsupported TraceDraw shape kinds are retained as explicit Unknown objects
//! with their debug payload and are reported; they are never silently dropped.

use std::sync::Arc;
use tracedraw_core::{Color as TraceColor, Document as TraceDocument, Shape, ShapeKind};
use tracedraw_core::geometry::PathEl;
use ygs_core::{
    BlendMode, ColorValue, Fill, Matrix, NativeArtboard, NativeAsset, NativeAssetKind,
    NativeDocumentV3, NativeLayer, NativeLayerKind, NativeObject, NativeObjectKind,
    NativePath, PathNode, PathSegment, Point, Stroke, TextData, Transform,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CdrYgs3ImportReport {
    pub pages: usize,
    pub layers: usize,
    pub editable_objects: usize,
    pub preserved_unknown_objects: usize,
    pub warnings: Vec<String>,
}

pub struct CdrYgs3Import {
    pub document: NativeDocumentV3,
    pub report: CdrYgs3ImportReport,
}

fn color_to_ygs(color: TraceColor) -> ColorValue {
    let [r, g, b] = color.to_rgb_f32();
    ColorValue::Rgb {
        r: (r.clamp(0.0, 1.0) * 255.0).round() as u8,
        g: (g.clamp(0.0, 1.0) * 255.0).round() as u8,
        b: (b.clamp(0.0, 1.0) * 255.0).round() as u8,
        a: 1.0,
    }
}

fn fill_to_ygs(fill: &tracedraw_core::style::Fill) -> Option<Fill> {
    match fill {
        tracedraw_core::style::Fill::None => Some(Fill::None),
        tracedraw_core::style::Fill::Solid(color) => Some(Fill::Solid {
            color: color_to_ygs(*color),
        }),
        _ => None,
    }
}

fn path_to_ygs(path: &tracedraw_core::geometry::BezPath, closed: bool) -> NativePath {
    let mut nodes: Vec<PathNode> = Vec::new();
    let mut segments = Vec::new();
    let mut is_closed = closed;
    for element in path.elements() {
        match *element {
            PathEl::MoveTo(p) => {
                let to = nodes.len();
                nodes.push(PathNode {
                    anchor: Point { x: p.x, y: p.y },
                    in_handle: None,
                    out_handle: None,
                    kind: ygs_core::NodeKind::Corner,
                });
                segments.push(PathSegment::Move { to });
            }
            PathEl::LineTo(p) => {
                let to = nodes.len();
                nodes.push(PathNode {
                    anchor: Point { x: p.x, y: p.y },
                    in_handle: None,
                    out_handle: None,
                    kind: ygs_core::NodeKind::Corner,
                });
                segments.push(PathSegment::Line { to });
            }
            PathEl::QuadTo(control, p) => {
                let to = nodes.len();
                nodes.push(PathNode {
                    anchor: Point { x: p.x, y: p.y },
                    in_handle: None,
                    out_handle: None,
                    kind: ygs_core::NodeKind::Smooth,
                });
                segments.push(PathSegment::Quadratic {
                    control: Point { x: control.x, y: control.y },
                    to,
                });
            }
            PathEl::CurveTo(c1, c2, p) => {
                let from = nodes.len().saturating_sub(1);
                if let Some(previous) = nodes.last_mut() {
                    previous.out_handle = Some(Point { x: c1.x, y: c1.y });
                    previous.kind = ygs_core::NodeKind::Smooth;
                }
                let to = nodes.len();
                nodes.push(PathNode {
                    anchor: Point { x: p.x, y: p.y },
                    in_handle: Some(Point { x: c2.x, y: c2.y }),
                    out_handle: None,
                    kind: ygs_core::NodeKind::Smooth,
                });
                segments.push(PathSegment::Cubic { from, to });
            }
            PathEl::ClosePath => is_closed = true,
        }
    }
    NativePath {
        nodes,
        segments,
        closed: is_closed,
        fill_rule: ygs_core::FillRule::Nonzero,
    }
}

fn convert_shape(
    shape: &Shape,
    layer_id: &str,
    assets: &mut Vec<NativeAsset>,
    warnings: &mut Vec<String>,
) -> NativeObject {
    let id = format!("cdr-object-{}", shape.id.raw());
    let (geometry, fill, stroke) = match &shape.kind {
        ShapeKind::Rect { rect, radius, .. } => (
            NativeObjectKind::Rectangle {
                x: rect.x0,
                y: rect.y0,
                width: rect.width(),
                height: rect.height(),
                rx: *radius,
                ry: *radius,
            },
            fill_to_ygs(&shape.fill),
            shape.stroke.as_ref().map(|s| s.width),
        ),
        ShapeKind::Ellipse { rect, .. } => (
            NativeObjectKind::Ellipse {
                cx: (rect.x0 + rect.x1) / 2.0,
                cy: (rect.y0 + rect.y1) / 2.0,
                rx: rect.width() / 2.0,
                ry: rect.height() / 2.0,
            },
            fill_to_ygs(&shape.fill),
            shape.stroke.as_ref().map(|s| s.width),
        ),
        ShapeKind::Path { path, closed } => (
            NativeObjectKind::Path { path: path_to_ygs(path, *closed) },
            fill_to_ygs(&shape.fill),
            shape.stroke.as_ref().map(|s| s.width),
        ),
        ShapeKind::Text { spans, origin, .. } => {
            let text = spans.iter().map(|span| span.text.as_str()).collect::<String>();
            let first = spans.first();
            (
                NativeObjectKind::Text {
                    data: TextData {
                        text,
                        font_family: first.map(|s| s.font_family.clone()).unwrap_or_else(|| "sans-serif".into()),
                        font_size: first.map(|s| s.size_pt).unwrap_or(12.0),
                        x: origin.x,
                        y: origin.y,
                        font_weight: if first.is_some_and(|s| s.bold) { "bold".into() } else { "normal".into() },
                        font_style: if first.is_some_and(|s| s.italic) { "italic".into() } else { "normal".into() },
                        letter_spacing: first.map(|s| s.tracking_pct).unwrap_or(0.0),
                        line_height: 0.0,
                        text_path_id: None,
                        outlined: false,
                    },
                },
                fill_to_ygs(&shape.fill),
                shape.stroke.as_ref().map(|s| s.width),
            )
        }
        ShapeKind::Bitmap { rect, png, .. } => {
            let asset_id = format!("cdr-image-{}", shape.id.raw());
            assets.push(NativeAsset {
                id: asset_id.clone(),
                mime_type: "image/png".into(),
                kind: NativeAssetKind::Image,
                data: Arc::new(png.as_ref().to_vec()),
                external_uri: None,
                content_hash: None,
            });
            (
                NativeObjectKind::Image {
                    asset_id,
                    x: rect.x0,
                    y: rect.y0,
                    width: rect.width(),
                    height: rect.height(),
                },
                fill_to_ygs(&shape.fill),
                shape.stroke.as_ref().map(|s| s.width),
            )
        }
        _ => {
            warnings.push(format!(
                "对象 {}（{}）的复合/特殊类型暂未映射为原生几何；已保留为 Unknown 对象，源数据摘要附在对象 payload 中。",
                shape.id,
                shape.name.as_deref().unwrap_or("未命名")
            ));
            (
                NativeObjectKind::Unknown {
                    format: "cdr".into(),
                    payload: format!("{shape:#?}"),
                },
                None,
                None,
            )
        }
    };

    let coeffs = shape.transform.as_coeffs();
    let transform = Transform {
        matrix: Matrix(coeffs),
        opacity: shape.opacity.clamp(0.0, 1.0),
    };
    let stroke = if let Some(width) = stroke {
        if let Some(source) = &shape.stroke {
            Stroke {
                paint: Fill::Solid { color: color_to_ygs(source.color) },
                width: width.max(0.0),
                line_cap: format!("{:?}", source.cap).to_lowercase(),
                line_join: format!("{:?}", source.join).to_lowercase(),
                miter_limit: source.miter_limit.max(0.0),
                dash_array: source.dash.clone(),
                dash_offset: 0.0,
            }
        } else {
            Stroke::default()
        }
    } else {
        Stroke::default()
    };
    if fill.is_none() {
        warnings.push(format!("对象 {} 的渐变/图案/纹理填充暂未转换为 YGS3 原生填充；原对象已保留为几何对象。", shape.id));
    }
    NativeObject {
        id,
        name: shape.name.clone().unwrap_or_else(|| format!("对象 {}", shape.id.raw())),
        layer_id: layer_id.to_string(),
        transform,
        projective_transform: None,
        geometry,
        fill,
        stroke,
        clip_path: None,
        mask: None,
        blend_mode: BlendMode::Normal,
        visible: shape.visible,
        locked: shape.locked,
    }
}

/// Convert the audited TraceDraw document into a validated YGS3 document.
///
/// TraceDraw uses millimetres with a bottom-left origin; YGS3 is therefore
/// created in mm units and keeps the original page coordinate system.
pub fn convert_trace_document_to_ygs3(
    source: &TraceDocument,
    document_name: &str,
) -> Result<CdrYgs3Import, String> {
    let mut artboards = Vec::new();
    let mut layers = Vec::new();
    let mut objects = Vec::new();
    let mut assets = Vec::new();
    let mut warnings = Vec::new();
    let mut editable_objects = 0usize;
    let mut preserved_unknown_objects = 0usize;

    for page in &source.pages {
        let artboard_id = format!("cdr-artboard-{}", page.id.raw());
        let mut artboard_layer_ids = Vec::new();
        for layer in &page.layers {
            let layer_id = format!("cdr-layer-{}", layer.id.raw());
            artboard_layer_ids.push(layer_id.clone());
            let mut object_ids = Vec::new();
            for shape in &layer.shapes {
                let object = convert_shape(shape, &layer_id, &mut assets, &mut warnings);
                if matches!(object.geometry, NativeObjectKind::Unknown { .. }) {
                    preserved_unknown_objects += 1;
                } else {
                    editable_objects += 1;
                }
                object_ids.push(object.id.clone());
                objects.push(object);
            }
            layers.push(NativeLayer {
                id: layer_id,
                name: layer.name.clone(),
                parent_id: None,
                object_ids,
                visible: layer.visible,
                locked: layer.locked,
                opacity: 1.0,
                blend_mode: BlendMode::Normal,
                kind: NativeLayerKind::Vector,
                fill_opacity: None,
                psd: None,
            });
        }
        artboards.push(NativeArtboard {
            id: artboard_id,
            name: page.name.clone(),
            x: 0.0,
            y: 0.0,
            width: page.size.width,
            height: page.size.height,
            layer_ids: artboard_layer_ids,
            background: None,
        });
    }

    let document = NativeDocumentV3 {
        magic: "YGS3".into(),
        schema_version: 3,
        id: "cdr-document".into(),
        name: if document_name.trim().is_empty() { source.title.clone() } else { document_name.to_string() },
        color_space: "RGB".into(),
        units: "mm".into(),
        resolution_dpi: source.metadata.resolution_dpi.max(1.0),
        artboards,
        layers,
        objects,
        assets,
        guides: Vec::new(),
        color_management: None,
        document_setup: Some(serde_json::json!({
            "sourceFormat": "CDR",
            "sourceEngine": "TraceDraw",
            "sourceTitle": source.title,
        })),
        packaging: None,
        spot_inks: Vec::new(),
        adjustments: Default::default(),
        source_files: Vec::new(),
        source_payloads: Default::default(),
    };
    document.validate()?;
    let report = CdrYgs3ImportReport {
        pages: document.artboards.len(),
        layers: document.layers.len(),
        editable_objects,
        preserved_unknown_objects,
        warnings,
    };
    Ok(CdrYgs3Import { document, report })
}
