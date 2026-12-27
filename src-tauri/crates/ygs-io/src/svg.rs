use roxmltree::{Document as XmlDocument, Node};
use std::collections::HashMap;
use ygs_core::{
    BlendMode, ColorValue, Fill, FillRule, NativeArtboard, NativeDocumentV3, NativeLayer,
    NativeObject, NativeObjectKind, NativePath, NodeKind, PathNode, PathSegment, Point,
    Stroke, Transform, TextData,
};

pub const SVG_MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct ImportOptions { pub document_name: Option<String>, pub layer_name: Option<String> }
impl Default for ImportOptions {
    fn default() -> Self { Self { document_name: None, layer_name: None } }
}

#[derive(Debug, Clone)]
pub struct ImportReport { pub document: NativeDocumentV3, pub warnings: Vec<String>, pub imported_objects: usize }

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IoError { InputTooLarge, InvalidXml(String), NotSvg, InvalidDimensions, InvalidDocument(String) }
impl std::fmt::Display for IoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InputTooLarge => write!(f, "SVG exceeds the 64 MiB import limit"),
            Self::InvalidXml(e) => write!(f, "Invalid SVG/XML: {e}"),
            Self::NotSvg => write!(f, "The XML root element is not SVG"),
            Self::InvalidDimensions => write!(f, "SVG has no usable width/height or viewBox"),
            Self::InvalidDocument(e) => write!(f, "Imported YGS3 document is invalid: {e}"),
        }
    }
}
impl std::error::Error for IoError {}

pub fn import_svg(source: &str, options: ImportOptions) -> Result<ImportReport, IoError> {
    if source.len() > SVG_MAX_BYTES { return Err(IoError::InputTooLarge); }
    let xml = XmlDocument::parse(source).map_err(|e| IoError::InvalidXml(e.to_string()))?;
    let root = xml.root_element();
    if root.tag_name().name() != "svg" { return Err(IoError::NotSvg); }
    let (width, height) = dimensions(root).ok_or(IoError::InvalidDimensions)?;
    let doc_id = "svg-document".to_string();
    let layer_id = "svg-layer".to_string();
    let mut layer = NativeLayer {
        id: layer_id.clone(), name: options.layer_name.unwrap_or_else(|| "Imported SVG".into()),
        parent_id: None, object_ids: Vec::new(), visible: true, locked: false,
        opacity: 1.0, blend_mode: BlendMode::Normal,
    };
    let mut objects = Vec::new();
    let mut warnings = Vec::new();
    let mut next_id = 0usize;
    walk(root, &layer_id, &mut next_id, &mut objects, &mut layer.object_ids, &mut warnings);
    if objects.is_empty() { warnings.push("SVG 中没有识别到可编辑的基础图形对象。".into()); }
    let document = NativeDocumentV3 {
        magic: "YGS3".into(), schema_version: 3, id: doc_id,
        name: options.document_name.unwrap_or_else(|| "Imported SVG".into()),
        color_space: "srgb".into(),
        artboards: vec![NativeArtboard { id: "svg-artboard".into(), name: "SVG Artboard".into(),
            x: 0.0, y: 0.0, width, height, layer_ids: vec![layer_id] , background: None }],
        layers: vec![layer], objects, assets: vec![],
        source_payloads: HashMap::from([("image/svg+xml".into(), source.into())]),
    };
    document.validate().map_err(IoError::InvalidDocument)?;
    let imported_objects = document.objects.len();
    Ok(ImportReport { document, warnings, imported_objects })
}

fn dimensions(root: Node<'_, '_>) -> Option<(f64, f64)> {
    let parse = |s: Option<&str>| -> Option<f64> {
        let raw = s?.trim().trim_end_matches("px");
        let value: f64 = raw.parse().ok()?;
        (value.is_finite() && value > 0.0).then_some(value)
    };
    if let (Some(w), Some(h)) = (parse(root.attribute("width")), parse(root.attribute("height"))) {
        return Some((w, h));
    }
    let values: Vec<f64> = root.attribute("viewBox")?.split(|c: char| c.is_ascii_whitespace() || c == ',')
        .filter(|s| !s.is_empty()).filter_map(|s| s.parse().ok()).collect();
    if values.len() == 4 && values[2].is_finite() && values[3].is_finite() && values[2] > 0.0 && values[3] > 0.0 {
        Some((values[2], values[3]))
    } else { None }
}

fn number(node: Node<'_, '_>, name: &str, default: f64) -> f64 {
    node.attribute(name).and_then(|v| v.trim().trim_end_matches("px").parse().ok()).filter(|v: &f64| v.is_finite()).unwrap_or(default)
}

fn color(value: &str) -> Option<ColorValue> {
    let value = value.trim();
    if value.eq_ignore_ascii_case("none") { return None; }
    let hex = value.strip_prefix('#')?;
    if !hex.is_ascii() { return None; }
    let (r, g, b) = match hex.len() {
        3 => (u8::from_str_radix(&hex[0..1].repeat(2),16).ok()?,u8::from_str_radix(&hex[1..2].repeat(2),16).ok()?,u8::from_str_radix(&hex[2..3].repeat(2),16).ok()?),
        6 => (u8::from_str_radix(&hex[0..2],16).ok()?,u8::from_str_radix(&hex[2..4],16).ok()?,u8::from_str_radix(&hex[4..6],16).ok()?),
        _ => return None,
    };
    Some(ColorValue::Rgb { r, g, b, a: 1.0 })
}

fn styles(node: Node<'_, '_>) -> HashMap<String, String> {
    let mut result = HashMap::new();
    for key in ["fill", "stroke", "stroke-width", "opacity", "fill-opacity", "stroke-opacity", "font-family", "font-size", "font-weight", "font-style"] {
        if let Some(value) = node.attribute(key) { result.insert(key.to_string(), value.to_string()); }
    }
    if let Some(style) = node.attribute("style") {
        for declaration in style.split(';') {
            if let Some((key, value)) = declaration.split_once(':') { result.insert(key.trim().into(), value.trim().into()); }
        }
    }
    result
}

fn walk(node: Node<'_, '_>, layer_id: &str, next_id: &mut usize, objects: &mut Vec<NativeObject>,
         object_ids: &mut Vec<String>, warnings: &mut Vec<String>) {
    for child in node.children().filter(Node::is_element) {
        let tag = child.tag_name().name();
        if matches!(tag, "defs" | "title" | "desc" | "metadata" | "style") { continue; }
        if matches!(tag, "g" | "a" | "switch") {
            if child.attribute("transform").is_some() { warnings.push("当前导入器尚未应用 SVG 分组 transform；相关子对象按原始坐标导入。".into()); }
            if child.attribute("opacity").is_some() { warnings.push("当前导入器尚未将 SVG 分组 opacity 传播到子对象。".into()); }
            walk(child, layer_id, next_id, objects, object_ids, warnings);
            continue;
        }
        let style = styles(child);
        if child.attribute("transform").is_some() || child.attribute("clip-path").is_some() || child.attribute("mask").is_some() {
            warnings.push(format!("SVG 元素 <{tag}> 含 transform/clip/mask 效果；本阶段未完整保留该效果。"));
        }
        let fill_value = style.get("fill").map(String::as_str).unwrap_or("#000000");
        if fill_value.starts_with("url(") { warnings.push(format!("SVG 元素 <{tag}> 使用渐变或图案填充；本阶段尚未转换该填充。")); }
        let fill = color(fill_value).map(|color| Fill::Solid { color });
        let stroke_color = style.get("stroke").and_then(|s| color(s));
        let stroke_width = style.get("stroke-width").and_then(|s| s.parse::<f64>().ok()).filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(1.0);
        let stroke = Stroke { paint: stroke_color.map(|color| Fill::Solid { color }).unwrap_or(Fill::None),
            width: stroke_width, ..Stroke::default() };
        let geometry = match tag {
            "rect" => {
                let w = number(child,"width",0.0); let h = number(child,"height",0.0);
                if w <= 0.0 || h <= 0.0 { continue; }
                NativeObjectKind::Rectangle { x:number(child,"x",0.0), y:number(child,"y",0.0), width:w, height:h,
                    rx:number(child,"rx",0.0), ry:number(child,"ry",0.0) }
            }
            "circle" => {
                let r=number(child,"r",0.0); if r<=0.0 { continue; }
                NativeObjectKind::Ellipse { cx:number(child,"cx",0.0), cy:number(child,"cy",0.0), rx:r, ry:r }
            }
            "ellipse" => {
                let rx=number(child,"rx",0.0); let ry=number(child,"ry",0.0); if rx<=0.0 || ry<=0.0 { continue; }
                NativeObjectKind::Ellipse { cx:number(child,"cx",0.0), cy:number(child,"cy",0.0), rx, ry }
            }
            "line" => {
                let a=Point{x:number(child,"x1",0.0),y:number(child,"y1",0.0)};
                let b=Point{x:number(child,"x2",0.0),y:number(child,"y2",0.0)};
                NativeObjectKind::Path { path: NativePath { nodes: vec![
                    PathNode{anchor:a,in_handle:None,out_handle:None,kind:NodeKind::Corner},
                    PathNode{anchor:b,in_handle:None,out_handle:None,kind:NodeKind::Corner}],
                    segments:vec![PathSegment::Move{to:0},PathSegment::Line{to:1}],closed:false,fill_rule:FillRule::Nonzero } }
            }
            "text" => {
                let text = child.descendants().filter(Node::is_text).filter_map(|n| n.text()).collect::<String>();
                if text.is_empty() { continue; }
                NativeObjectKind::Text { data: TextData { text, font_family:style.get("font-family").cloned().unwrap_or_else(||"Arial".into()),
                    font_size:style.get("font-size").and_then(|s|s.parse::<f64>().ok()).filter(|v|v.is_finite() && *v>0.0).unwrap_or(16.0),
                    font_weight:style.get("font-weight").cloned().unwrap_or_default(),
                    font_style:style.get("font-style").cloned().unwrap_or_default(), letter_spacing:0.0,
                    line_height:0.0, text_path_id:None, outlined:false } }
            }
            "path" | "polyline" | "polygon" => {
                warnings.push(format!("SVG <{tag}> 路径数据将在后续曲线解析阶段接入；该元素本次未转换为可编辑路径。"));
                continue;
            }
            "image" => { warnings.push("SVG 外部/嵌入图片尚未接入资源提取，本次跳过 image 元素。".into()); continue; }
            _ => { warnings.push(format!("暂不支持 SVG 元素 <{tag}>，已跳过。")); continue; }
        };
        *next_id += 1;
        let id = format!("svg-object-{next_id}");
        let name = child.attribute("id").map(str::to_string).unwrap_or_else(|| format!("{tag} {next_id}"));
        let opacity = style.get("opacity").and_then(|s|s.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
        objects.push(NativeObject { id:id.clone(), name, layer_id:layer_id.into(), transform:Transform{opacity,..Transform::default()},
            geometry, fill, stroke, clip_path:None, mask:None, blend_mode:BlendMode::Normal, visible:true, locked:false });
        object_ids.push(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn imports_editable_primitives_and_text() {
        let svg=r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="box" x="2" y="3" width="40" height="20" fill="#ff0000"/><circle cx="80" cy="40" r="12"/><text x="10" y="70">Yutu</text></svg>"##;
        let report=import_svg(svg,ImportOptions::default()).unwrap();
        assert_eq!(report.imported_objects,3);
        assert!(report.document.validate().is_ok());
        assert!(matches!(report.document.objects[0].geometry,NativeObjectKind::Rectangle{..}));
        assert!(matches!(report.document.objects[1].geometry,NativeObjectKind::Ellipse{..}));
        assert!(matches!(report.document.objects[2].geometry,NativeObjectKind::Text{..}));
    }
    #[test] fn uses_viewbox_when_dimensions_are_missing() {
        let report=import_svg(r#"<svg viewBox="0 0 640 480"><rect width="10" height="10"/></svg>"#,ImportOptions::default()).unwrap();
        assert_eq!(report.document.artboards[0].width,640.0);
        assert_eq!(report.document.artboards[0].height,480.0);
    }
    #[test] fn preserves_source_payload_and_warns_for_unimplemented_path() {
        let report=import_svg(r#"<svg width="20" height="20"><path d="M0 0 L10 10"/></svg>"#,ImportOptions::default()).unwrap();
        assert_eq!(report.imported_objects,0);
        assert!(report.warnings.iter().any(|w|w.contains("路径数据将在后续曲线解析阶段接入")));
        assert!(report.document.source_payloads.contains_key("image/svg+xml"));
    }
}
