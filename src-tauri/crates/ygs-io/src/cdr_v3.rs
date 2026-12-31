//! CDR to YGS3 document adapter.
//!
//! Geometry supported by the native model is converted to editable YGS3 objects.
//! Unsupported TraceDraw shape kinds are retained as explicit Unknown objects
//! with their debug payload and are reported; they are never silently dropped.

use std::sync::Arc;
use tracedraw_core::{Color as TraceColor, Document as TraceDocument, Layer as TraceLayer, Page as TracePage, Shape, ShapeKind, TextSpan};
use tracedraw_core::geometry::{Affine, BezPath, PathEl, Point as TracePoint, Rect as TraceRect, Size as TraceSize};
use tracedraw_core::{Fill as TraceFill, LineCap, LineJoin, Stroke as TraceStroke};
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


/// Convert the editable YGS3 document into TraceDraw's native document model.
/// Unsupported YGS3 features fail explicitly; no objects are silently flattened or dropped.
pub fn convert_ygs3_to_trace_document(source: &NativeDocumentV3) -> Result<TraceDocument, String> {
    source.validate()?;
    let unit_scale = match source.units.as_str() {
        "mm" => 1.0, "cm" => 10.0, "in" => 25.4, "pt" => 25.4 / 72.0,
        "px" => 25.4 / source.resolution_dpi,
        other => return Err(format!("CDR 导出不支持文档单位：{other}")),
    };
    if source.artboards.is_empty() { return Err("CDR 导出要求至少有一个画板。".into()); }
    if !source.guides.is_empty() || source.color_management.is_some() || !source.spot_inks.is_empty() { return Err("当前文档含参考线、色彩管理配置或专色定义；这些文档级属性尚未完成 CDR 无损映射，已停止导出。".into()); }
    if source.objects.iter().any(|o| o.projective_transform.is_some() || o.clip_path.is_some() || o.mask.is_some()) {
        return Err("当前文档含透视变换、裁剪路径或蒙版；该类对象尚未建立无损 CDR 映射，已停止导出以避免内容丢失。".into());
    }
    if source.layers.iter().any(|l| l.opacity != 1.0 || l.blend_mode != BlendMode::Normal || l.parent_id.is_some() || !matches!(l.kind, NativeLayerKind::Vector | NativeLayerKind::Text)) {
        return Err("当前文档含图层透明度、混合模式或嵌套图层；这些属性尚未建立无损 CDR 映射，已停止导出。".into());
    }
    let mut document = TraceDocument::new(
        source.name.clone(),
        TraceSize::new(source.artboards[0].width * unit_scale, source.artboards[0].height * unit_scale),
    );
    document.pages.clear();
    let mut next_id = 1u64;
    for artboard in &source.artboards {
        let mut page_layers = Vec::new();
        for layer_id in &artboard.layer_ids {
            let layer = source.layers.iter().find(|l| &l.id == layer_id)
                .ok_or_else(|| format!("画板“{}”引用了不存在的图层：{layer_id}", artboard.name))?;
            let mut trace_layer = TraceLayer::new(tracedraw_core::LayerId(next_id), layer.name.clone());
            next_id += 1;
            trace_layer.visible = layer.visible;
            trace_layer.locked = layer.locked;
            for object_id in &layer.object_ids {
                let object = source.objects.iter().find(|o| &o.id == object_id)
                    .ok_or_else(|| format!("图层“{}”引用了不存在的对象：{object_id}", layer.name))?;
                let shape = ygs3_object_to_trace_shape(object, &source.assets, unit_scale, next_id)?;
                next_id += 1;
                trace_layer.shapes.push(shape);
            }
            page_layers.push(trace_layer);
        }
        if page_layers.is_empty() {
            page_layers.push(TraceLayer::new(tracedraw_core::LayerId(next_id), "图层 1"));
            next_id += 1;
        }
        document.pages.push(TracePage {
            id: tracedraw_core::PageId(next_id),
            name: artboard.name.clone(),
            size: TraceSize::new(artboard.width * unit_scale, artboard.height * unit_scale),
            layers: page_layers,
            guides: Vec::new(),
            background: None,
        });
        next_id += 1;
    }
    document.ids_mut().reserve(next_id);
    Ok(document)
}

fn ygs3_color_to_trace(color: &ColorValue) -> Result<TraceColor, String> {
    Ok(match color {
        ColorValue::Rgb { r, g, b, a } => { if (*a - 1.0).abs() > 1e-9 { return Err("含透明度的 RGB 颜色暂不能无损转换为 CDR。".into()); } TraceColor::Rgb { r: *r as f32 / 255.0, g: *g as f32 / 255.0, b: *b as f32 / 255.0 } },
        ColorValue::Cmyk { c, m, y, k, a } => { if (*a - 1.0).abs() > 1e-9 { return Err("含透明度的 CMYK 颜色暂不能无损转换为 CDR。".into()); } TraceColor::Cmyk { c: *c as f32, m: *m as f32, y: *y as f32, k: *k as f32 } },
        ColorValue::Gray { value, a } => { if (*a - 1.0).abs() > 1e-9 { return Err("含透明度的灰度颜色暂不能无损转换为 CDR。".into()); } TraceColor::Gray { v: *value as f32 } },
        ColorValue::Spot { .. } => return Err("专色定义尚未与 CDR 墨色表建立无损映射。".into()),
        ColorValue::Icc { .. } => return Err("ICC 专色/设备色尚不能无损转换为 CDR 原生颜色。".into()),
    })
}

fn ygs3_fill_to_trace(fill: Option<&Fill>) -> Result<TraceFill, String> {
    match fill {
        None | Some(Fill::None) => Ok(TraceFill::None),
        Some(Fill::Solid { color }) => Ok(TraceFill::Solid(ygs3_color_to_trace(color)?)),
        Some(Fill::Gradient { .. }) => Err("渐变填充的完整 CDR 映射尚未完成，已停止导出以避免将渐变错误转换为纯色。".into()),
        Some(Fill::Pattern { .. }) => Err("图案填充的完整 CDR 映射尚未完成，已停止导出。".into()),
    }
}

fn ygs3_path_to_trace(path: &NativePath, scale: f64) -> Result<BezPath, String> {
    let mut result = BezPath::new();
    for segment in &path.segments {
        match segment {
            PathSegment::Move { to } => {
                let p = path.nodes.get(*to).ok_or("路径 Move 节点索引越界")?.anchor;
                result.move_to(TracePoint::new(p.x * scale, p.y * scale));
            }
            PathSegment::Line { to } => {
                let p = path.nodes.get(*to).ok_or("路径 Line 节点索引越界")?.anchor;
                result.line_to(TracePoint::new(p.x * scale, p.y * scale));
            }
            PathSegment::Cubic { from, to } => {
                let a = path.nodes.get(*from).ok_or("路径曲线起点索引越界")?;
                let b = path.nodes.get(*to).ok_or("路径曲线终点索引越界")?;
                let c1 = a.out_handle.ok_or("路径三次曲线缺少起点控制柄")?;
                let c2 = b.in_handle.ok_or("路径三次曲线缺少终点控制柄")?;
                result.curve_to(
                    TracePoint::new(c1.x * scale, c1.y * scale),
                    TracePoint::new(c2.x * scale, c2.y * scale),
                    TracePoint::new(b.anchor.x * scale, b.anchor.y * scale),
                );
            }
            PathSegment::Quadratic { control, to } => {
                let p = path.nodes.get(*to).ok_or("路径二次曲线终点索引越界")?.anchor;
                result.quad_to(
                    TracePoint::new(control.x * scale, control.y * scale),
                    TracePoint::new(p.x * scale, p.y * scale),
                );
            }
        }
    }
    if path.closed { result.close_path(); }
    Ok(result)
}

fn ygs3_object_to_trace_shape(
    object: &NativeObject,
    assets: &[NativeAsset],
    scale: f64,
    raw_id: u64,
) -> Result<Shape, String> {
    if object.blend_mode != BlendMode::Normal {
        return Err(format!("对象“{}”使用了非标准混合模式，暂不能无损导出 CDR。", object.name));
    }
    let kind = match &object.geometry {
        NativeObjectKind::Rectangle { x, y, width, height, rx, ry } => {
            if (rx - ry).abs() > 1e-9 { return Err(format!("对象“{}”的矩形圆角 X/Y 半径不同，暂不能无损导出。", object.name)); }
            ShapeKind::Rect { rect: TraceRect::new(x * scale, y * scale, (x + width) * scale, (y + height) * scale), radius: rx * scale, corners: None }
        }
        NativeObjectKind::Ellipse { cx, cy, rx, ry } => {
            ShapeKind::Ellipse { rect: TraceRect::new((cx-rx)*scale, (cy-ry)*scale, (cx+rx)*scale, (cy+ry)*scale), arc: None }
        }
        NativeObjectKind::Path { path } => ShapeKind::Path { path: ygs3_path_to_trace(path, scale)?, closed: path.closed },
        NativeObjectKind::Text { data } => {
            if data.text_path_id.is_some() || data.outlined { return Err(format!("文字对象“{}”含文字路径或轮廓化状态，暂不能无损导出。", object.name)); }
            let mut span = TextSpan::new(data.text.clone(), data.font_family.clone(), data.font_size);
            span.bold = data.font_weight.eq_ignore_ascii_case("bold") || data.font_weight == "700";
            span.italic = data.font_style.eq_ignore_ascii_case("italic");
            span.tracking_pct = data.letter_spacing;
            ShapeKind::Text {
                spans: vec![span],
                origin: TracePoint::new(data.x * scale, data.y * scale),
                frame: None,
                align: Default::default(),
                para: Default::default(),
                on_path: None,
            }
        }
        NativeObjectKind::Image { asset_id, x, y, width, height } => {
            let asset = assets.iter().find(|a| &a.id == asset_id)
                .ok_or_else(|| format!("图片对象“{}”缺少资源数据：{asset_id}", object.name))?;
            if asset.mime_type != "image/png" { return Err(format!("图片对象“{}”不是 PNG 资源，暂不能无损导出。", object.name)); }
            let png = asset.data.as_slice();
            if png.len() < 24 || png[..8] != [137, 80, 78, 71, 13, 10, 26, 10] { return Err(format!("图片对象“{}”的 PNG 数据无效。", object.name)); }
            let width_px = u32::from_be_bytes(png[16..20].try_into().map_err(|_| "PNG 宽度字段无效")?);
            let height_px = u32::from_be_bytes(png[20..24].try_into().map_err(|_| "PNG 高度字段无效")?);
            if width_px == 0 || height_px == 0 || u64::from(width_px) * u64::from(height_px) > 500_000_000 { return Err("PNG 图片尺寸无效或超过 CDR 导出安全限制。".into()); }
            ShapeKind::Bitmap {
                rect: TraceRect::new(x * scale, y * scale, (x+width)*scale, (y+height)*scale),
                width_px, height_px, png: asset.data.as_slice().into(), fx: None,
            }
        }
        NativeObjectKind::Group { .. } => return Err(format!("组合对象“{}”的嵌套结构映射尚未完成，已停止导出以避免丢失子对象。", object.name)),
        NativeObjectKind::SymbolInstance { .. } => return Err(format!("符号对象“{}”尚未映射为 CDR 原生符号。", object.name)),
        NativeObjectKind::Unknown { .. } => return Err(format!("对象“{}”是未识别格式对象，不能保证 CDR 可编辑性，因此拒绝导出。", object.name)),
    };
    let mut shape = Shape::new(tracedraw_core::ShapeId(raw_id), kind);
    shape.name = Some(object.name.clone());
    let [a,b,c,d,e,f] = object.transform.matrix.0;
    shape.transform = Affine::new([a,b,c,d,e*scale,f*scale]);
    shape.opacity = object.transform.opacity.clamp(0.0, 1.0);
    shape.visible = object.visible;
    shape.locked = object.locked;
    shape.fill = ygs3_fill_to_trace(object.fill.as_ref())?;
    if object.stroke.width > 0.0 {
        let color = match &object.stroke.paint {
            Fill::Solid { color } => ygs3_color_to_trace(color)?,
            Fill::None => TraceColor::BLACK,
            _ => return Err(format!("对象“{}”的描边不是纯色，暂不能无损导出。", object.name)),
        };
        let mut stroke = TraceStroke::default();
        stroke.color = color;
        stroke.width = object.stroke.width * scale;
        stroke.cap = match object.stroke.line_cap.as_str() { "round" => LineCap::Round, "square" => LineCap::Square, _ => LineCap::Butt };
        stroke.join = match object.stroke.line_join.as_str() { "round" => LineJoin::Round, "bevel" => LineJoin::Bevel, _ => LineJoin::Miter };
        stroke.dash = object.stroke.dash_array.iter().map(|v| v / object.stroke.width.max(1e-9)).collect();
        shape.stroke = Some(stroke);
    } else { shape.stroke = None; }
    Ok(shape)
}

/// Export a validated YGS3 document using the pinned TraceDraw CDR writer.
pub fn export_ygs3_to_cdr_bytes(source: &NativeDocumentV3, version: u16) -> Result<Vec<u8>, String> {
    if !(7..=27).contains(&version) { return Err(format!("不支持的 CDR 版本：{version}；当前写入器支持 7–27。")); }
    let trace = convert_ygs3_to_trace_document(source)?;
    let bytes = crate::cdr::write_cdr_bytes(&crate::cdr::CdrDocument { inner: trace }, version);
    if bytes.is_empty() { return Err("CDR 写入器返回了空文件。".into()); }
    Ok(bytes)
}

#[cfg(test)]
#[path = "cdr_v3_tests.rs"]
mod tests;
