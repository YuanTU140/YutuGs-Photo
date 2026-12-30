use roxmltree::{Document as XmlDocument, Node};
use std::collections::HashMap;
use ygs_core::{
    BlendMode, ColorValue, Fill, FillRule, NativeArtboard, NativeDocumentV3, NativeLayer,
    NativeObject, NativeObjectKind, NativePath, NodeKind, PathNode, PathSegment, Point,
    Stroke, Transform, Matrix, TextData, Gradient, GradientStop, GroupData, ClipPath, Mask,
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
        kind: ygs_core::NativeLayerKind::Vector, fill_opacity: None, psd: None,
    };
    let mut objects = Vec::new();
    let gradients = parse_gradients(root, width, height);
    let mut warnings = Vec::new();
    if root.descendants().any(|node|node.is_element()&&node.tag_name().name()=="style") {
        warnings.push("SVG 包含 CSS 样式表；当前导入器读取 presentation attributes 与内联 style，尚未完整执行 CSS 选择器级联。".into());
    }
    for gradient in root.descendants().filter(|node|node.is_element()&&matches!(node.tag_name().name(),"linearGradient"|"radialGradient")) {
        if gradient.attribute("gradientTransform").is_some() { warnings.push(format!("渐变 #{} 的 gradientTransform 尚未应用。",gradient.attribute("id").unwrap_or("unnamed"))); }
        if gradient.attribute("href").is_some() || gradient.attribute(("http://www.w3.org/1999/xlink","href")).is_some() { warnings.push(format!("渐变 #{} 使用 href 继承；当前尚未解析渐变继承链。",gradient.attribute("id").unwrap_or("unnamed"))); }
    }
    let mut next_id = 0usize;
    let (clips, masks) = parse_clip_and_mask_definitions(root, &layer_id, &mut next_id, &mut objects, &mut layer.object_ids, &mut warnings);
    let mut root_styles = styles(root);
    let root_opacity = root_styles.remove("opacity").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
    let root_matrix = root.attribute("transform").map(parse_transform).unwrap_or([1.0,0.0,0.0,1.0,0.0,0.0]);
    walk(root, &layer_id, &mut next_id, &mut objects, &mut layer.object_ids, &mut warnings, &gradients, &clips, &masks, root_matrix, root_opacity, root_styles);
    if objects.is_empty() { warnings.push("SVG 中没有识别到可编辑的基础图形对象。".into()); }
    let document = NativeDocumentV3 {
        magic: "YGS3".into(), schema_version: 3, id: doc_id,
        name: options.document_name.unwrap_or_else(|| "Imported SVG".into()),
        color_space: "srgb".into(), units: "px".into(), resolution_dpi: 96.0,
        artboards: vec![NativeArtboard { id: "svg-artboard".into(), name: "SVG Artboard".into(),
            x: 0.0, y: 0.0, width, height, layer_ids: vec![layer_id] , background: None }],
        layers: vec![layer], objects, assets: vec![], guides: vec![],
        // SVG imports do not define application-level print/color metadata, but the
        // native document must initialize every YGS3 field explicitly.
        color_management: None,
        document_setup: None,
        packaging: None,
        spot_inks: Vec::new(),
        adjustments: HashMap::new(),
        source_files: Vec::new(),
        source_payloads: HashMap::from([("image/svg+xml".into(), source.into())]),
    };
    document.validate().map_err(IoError::InvalidDocument)?;
    let imported_objects = document.objects.len();
    Ok(ImportReport { document, warnings, imported_objects })
}

fn parse_length(value:&str)->Option<f64>{
    let value=value.trim();
    let units=[("px",1.0),("in",96.0),("cm",96.0/2.54),("mm",96.0/25.4),("pt",96.0/72.0),("pc",16.0),("q",96.0/101.6)];
    let (raw,factor)=units.iter().find_map(|(unit,factor)|value.strip_suffix(unit).map(|raw|(raw,*factor))).unwrap_or((value,1.0));
    let number=raw.trim().parse::<f64>().ok()?;
    let result=number*factor;
    result.is_finite().then_some(result)
}

fn dimensions(root: Node<'_, '_>) -> Option<(f64, f64)> {
    let parse = |s: Option<&str>| -> Option<f64> { parse_length(s?).filter(|value|*value>0.0) };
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
    node.attribute(name).and_then(parse_length).unwrap_or(default)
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
    for key in ["fill", "stroke", "stroke-width", "opacity", "fill-opacity", "stroke-opacity", "font-family", "font-size", "font-weight", "font-style", "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset"] {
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
         object_ids: &mut Vec<String>, warnings: &mut Vec<String>, gradients: &HashMap<String, ParsedGradient>, clips: &HashMap<String,String>, masks: &HashMap<String,(String,bool)>, parent_matrix:[f64;6], parent_opacity:f64, inherited_styles:HashMap<String,String>) {
    for child in node.children().filter(Node::is_element) {
        let tag = child.tag_name().name();
        if matches!(tag, "defs" | "title" | "desc" | "metadata" | "style") { continue; }
        let local_matrix = child.attribute("transform").map(parse_transform).unwrap_or([1.0,0.0,0.0,1.0,0.0,0.0]);
        let matrix = multiply_transform(parent_matrix, local_matrix);
        let mut style = inherited_styles.clone();
        style.extend(styles(child));
        let own_opacity = style.get("opacity").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
        let inherited_opacity = (parent_opacity * own_opacity).clamp(0.0,1.0);
        if matches!(tag, "g" | "a" | "switch") {
            style.remove("opacity");
            walk(child, layer_id, next_id, objects, object_ids, warnings, gradients, clips, masks, matrix, inherited_opacity, style);
            continue;
        }
        let clip_ref = child.attribute("clip-path").and_then(reference_id).and_then(|id| clips.get(&id)).cloned();
        let mask_ref = child.attribute("mask").and_then(reference_id).and_then(|id| masks.get(&id)).cloned();
        if child.attribute("clip-path").is_some() && clip_ref.is_none() { warnings.push(format!("SVG 元素 <{tag}> 的 clip-path 引用无法解析。")); }
        if child.attribute("mask").is_some() && mask_ref.is_none() { warnings.push(format!("SVG 元素 <{tag}> 的 mask 引用无法解析。")); }
        let fill_value = style.get("fill").map(String::as_str).unwrap_or("#000000");
        let gradient_id = reference_id(fill_value);
        let mut fill = color(fill_value).map(|color| Fill::Solid { color });
        if fill_value.starts_with("url(") && gradient_id.as_ref().and_then(|id| gradients.get(id)).is_none() { warnings.push(format!("SVG 元素 <{tag}> 使用尚未解析的渐变/图案引用：{fill_value}")); }
        let mut stroke_color = style.get("stroke").and_then(|s| color(s));
        let stroke_opacity = style.get("stroke-opacity").and_then(|s|s.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
        if let Some(ColorValue::Rgb{a,..})=stroke_color.as_mut(){*a*=stroke_opacity;}
        let stroke_width = style.get("stroke-width").and_then(|s|parse_length(s)).filter(|v| v.is_finite() && *v >= 0.0).unwrap_or(1.0);
        let dash_array=style.get("stroke-dasharray").filter(|v|v.as_str()!="none").map(|v|v.split(|c:char|c==','||c.is_ascii_whitespace()).filter(|s|!s.is_empty()).filter_map(|s|s.parse::<f64>().ok()).filter(|v|v.is_finite()&&*v>=0.0).collect()).unwrap_or_default();
        let stroke = Stroke { paint: stroke_color.map(|color| Fill::Solid { color }).unwrap_or(Fill::None),
            width: stroke_width, line_cap:style.get("stroke-linecap").cloned().unwrap_or_else(||"butt".into()),
            line_join:style.get("stroke-linejoin").cloned().unwrap_or_else(||"miter".into()),
            miter_limit:style.get("stroke-miterlimit").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()&&*v>=0.0).unwrap_or(4.0),
            dash_array,dash_offset:style.get("stroke-dashoffset").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(0.0) };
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
                    font_size:style.get("font-size").and_then(|s|parse_length(s)).filter(|v|v.is_finite() && *v>0.0).unwrap_or(16.0),
                    x:number(child,"x",0.0), y:number(child,"y",0.0),
                    font_weight:style.get("font-weight").cloned().unwrap_or_default(),
                    font_style:style.get("font-style").cloned().unwrap_or_default(), letter_spacing:0.0,
                    line_height:0.0, text_path_id:None, outlined:false } }
            }
            "path" => {
                let data = child.attribute("d").unwrap_or("");
                let Some(path) = parse_path_data(data, style.get("fill-rule").map(String::as_str).unwrap_or("nonzero")) else {
                    warnings.push("SVG path 数据无效或包含不支持的命令，本次跳过该路径。".into());
                    continue;
                };
                if path.nodes.is_empty() { continue; }
                NativeObjectKind::Path { path }
            }
            "polyline" | "polygon" => {
                let points = child.attribute("points").unwrap_or("");
                let Some(path) = parse_points(points, tag == "polygon", style.get("fill-rule").map(String::as_str).unwrap_or("nonzero")) else {
                    warnings.push(format!("SVG <{tag}> 点集无效，本次跳过。"));
                    continue;
                };
                NativeObjectKind::Path { path }
            }
            "image" => { warnings.push("SVG 外部/嵌入图片尚未接入资源提取，本次跳过 image 元素。".into()); continue; }
            _ => { warnings.push(format!("暂不支持 SVG 元素 <{tag}>，已跳过。")); continue; }
        };
        if let Some(gradient) = gradient_id.as_ref().and_then(|id| gradients.get(id)) {
            fill = Some(Fill::Gradient { gradient: gradient_for_geometry(gradient.gradient.clone(), &geometry, gradient.object_bounding_box) });
        }
        let fill_opacity=style.get("fill-opacity").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
        if let Some(paint)=fill.as_mut(){apply_fill_opacity(paint,fill_opacity);}
        *next_id += 1;
        let id = format!("svg-object-{next_id}");
        let name = child.attribute("id").map(str::to_string).unwrap_or_else(|| format!("{tag} {next_id}"));
        let style_opacity = style.get("opacity").and_then(|s|s.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
        let opacity = (parent_opacity * style_opacity).clamp(0.0,1.0);
        objects.push(NativeObject { id:id.clone(), name, layer_id:layer_id.into(), transform:Transform{matrix:Matrix(matrix),opacity}, projective_transform:None,
            geometry, fill, stroke, clip_path:clip_ref.map(|object_id|ClipPath{object_id,inverted:false}), mask:mask_ref.map(|(object_id,luminance)|Mask{object_id,luminance}), blend_mode:BlendMode::Normal, visible:true, locked:false });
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
    #[test] fn imports_editable_path_and_preserves_source_payload() {
        let report=import_svg(r#"<svg width="20" height="20"><path d="M0 0 L10 10"/></svg>"#,ImportOptions::default()).unwrap();
        assert_eq!(report.imported_objects,1);
        assert!(matches!(report.document.objects[0].geometry,NativeObjectKind::Path{..}));
        assert!(report.document.source_payloads.contains_key("image/svg+xml"));
        assert!(report.document.validate().is_ok());
    }
}


/// Parse SVG path commands into editable YGS3 nodes and segments. Cubic control
/// points are stored as the outgoing/incoming handles of their endpoint nodes.
fn parse_path_data(data: &str, fill_rule: &str) -> Option<NativePath> {
    let tokens = tokenize_path(data);
    if tokens.is_empty() { return None; }
    let mut path = NativePath { nodes: Vec::new(), segments: Vec::new(), closed: false,
        fill_rule: if fill_rule.eq_ignore_ascii_case("evenodd") { FillRule::Evenodd } else { FillRule::Nonzero } };
    let mut i = 0usize;
    let mut command = ' ';
    let mut current = Point::default();
    let mut subpath_start = None::<usize>;
    let mut current_node = None::<usize>;
    let mut subpath_count=0usize;
    let mut closed_subpath_count=0usize;
    let mut active_subpath_closed=false;
    let mut previous_cubic = None::<Point>;
    let mut previous_quad = None::<Point>;
    let mut previous_command = ' ';
    let is_command = |s: &str| s.len() == 1 && s.as_bytes()[0].is_ascii_alphabetic();
    let read = |i: &mut usize| -> Option<f64> { let value = tokens.get(*i)?.parse::<f64>().ok()?; *i += 1; value.is_finite().then_some(value) };
    let add_node = |path: &mut NativePath, point: Point| -> usize {
        path.nodes.push(PathNode { anchor: point, in_handle: None, out_handle: None, kind: NodeKind::Corner });
        path.nodes.len() - 1
    };
    while i < tokens.len() {
        if is_command(&tokens[i]) { command = tokens[i].chars().next()?; i += 1; }
        else if command == ' ' { return None; }
        let relative = command.is_ascii_lowercase();
        let upper = command.to_ascii_uppercase();
        if upper == 'Z' {
            let start = subpath_start?;
            let start_point=path.nodes[start].anchor;
            if (start_point.x-current.x).abs() > 1e-10 || (start_point.y-current.y).abs() > 1e-10 {
                path.segments.push(PathSegment::Line { to: start });
            }
            current = path.nodes[start].anchor;
            current_node = Some(start);
            if !active_subpath_closed { closed_subpath_count+=1; active_subpath_closed=true; }
            previous_command = command;
            previous_cubic = None; previous_quad = None;
            command = ' ';
            continue;
        }
        let start_i = i;
        match upper {
            'M' | 'L' | 'T' => {
                let x = read(&mut i)?; let y = read(&mut i)?;
                let p = if relative { Point{x:current.x+x,y:current.y+y} } else { Point{x,y} };
                if upper == 'M' {
                    let ix = add_node(&mut path, p);
                    path.segments.push(PathSegment::Move { to: ix });
                    subpath_start = Some(ix);
                    current_node = Some(ix);
                    subpath_count+=1;
                    active_subpath_closed=false;
                    command = if relative { 'l' } else { 'L' };
                } else if upper == 'T' {
                    let control = if matches!(previous_command.to_ascii_uppercase(), 'Q'|'T') {
                        let q = previous_quad.unwrap_or(current); Point{x:2.0*current.x-q.x,y:2.0*current.y-q.y}
                    } else { current };
                    let ix = add_node(&mut path, p);
                    path.segments.push(PathSegment::Quadratic { control, to: ix });
                    current_node = Some(ix);
                    previous_quad = Some(control);
                } else {
                    let ix = add_node(&mut path, p);
                    path.segments.push(PathSegment::Line { to: ix });
                    current_node = Some(ix);
                }
                current = p;
                if upper != 'T' { previous_quad = None; }
                previous_cubic = None;
            }
            'H' | 'V' => {
                let v = read(&mut i)?;
                let p = if upper == 'H' { Point{x:if relative {current.x+v}else{v},y:current.y} }
                    else { Point{x:current.x,y:if relative {current.y+v}else{v}} };
                let ix = add_node(&mut path,p); path.segments.push(PathSegment::Line{to:ix});
                current_node=Some(ix); current=p; previous_cubic=None; previous_quad=None;
            }
            'C' => {
                let x1=read(&mut i)?;let y1=read(&mut i)?;let x2=read(&mut i)?;let y2=read(&mut i)?;let x=read(&mut i)?;let y=read(&mut i)?;
                let base=current; let p1=if relative{Point{x:base.x+x1,y:base.y+y1}}else{Point{x:x1,y:y1}};
                let p2=if relative{Point{x:base.x+x2,y:base.y+y2}}else{Point{x:x2,y:y2}};
                let p=if relative{Point{x:base.x+x,y:base.y+y}}else{Point{x,y}};
                let from=current_node?;path.nodes[from].out_handle=Some(p1);
                let to=add_node(&mut path,p);path.nodes[to].in_handle=Some(p2);
                path.nodes[from].kind=NodeKind::Smooth;path.nodes[to].kind=NodeKind::Smooth;
                path.segments.push(PathSegment::Cubic{from,to});current_node=Some(to);current=p;previous_cubic=Some(p2);previous_quad=None;
            }
            'S' => {
                let x2=read(&mut i)?;let y2=read(&mut i)?;let x=read(&mut i)?;let y=read(&mut i)?;
                let base=current;let p1=if matches!(previous_command.to_ascii_uppercase(),'C'|'S'){let q=previous_cubic.unwrap_or(base);Point{x:2.0*base.x-q.x,y:2.0*base.y-q.y}}else{base};
                let p2=if relative{Point{x:base.x+x2,y:base.y+y2}}else{Point{x:x2,y:y2}};
                let p=if relative{Point{x:base.x+x,y:base.y+y}}else{Point{x,y}};
                let from=current_node?;path.nodes[from].out_handle=Some(p1);
                let to=add_node(&mut path,p);path.nodes[to].in_handle=Some(p2);
                path.nodes[from].kind=NodeKind::Smooth;path.nodes[to].kind=NodeKind::Smooth;
                path.segments.push(PathSegment::Cubic{from,to});current=p;previous_cubic=Some(p2);previous_quad=None;
            }
            'Q' => {
                let x1=read(&mut i)?;let y1=read(&mut i)?;let x=read(&mut i)?;let y=read(&mut i)?;
                let base=current;let control=if relative{Point{x:base.x+x1,y:base.y+y1}}else{Point{x:x1,y:y1}};
                let p=if relative{Point{x:base.x+x,y:base.y+y}}else{Point{x,y}};
                let to=add_node(&mut path,p);path.segments.push(PathSegment::Quadratic{control,to});
                current=p;previous_quad=Some(control);previous_cubic=None;
            }
            'A' => {
                let rx=read(&mut i)?;let ry=read(&mut i)?;let rotation=read(&mut i)?;
                let large=read(&mut i)?;let sweep=read(&mut i)?;let x=read(&mut i)?;let y=read(&mut i)?;
                if !matches!(large,0.0|1.0)||!matches!(sweep,0.0|1.0) { return None; }
                let end=if relative{Point{x:current.x+x,y:current.y+y}}else{Point{x,y}};
                append_svg_arc(&mut path,current_node?,current,end,rx.abs(),ry.abs(),rotation,large==1.0,sweep==1.0)?;
                current_node=Some(path.nodes.len()-1);current=end;previous_cubic=path.nodes.last().and_then(|n|n.in_handle);previous_quad=None;
            }
            _ => return None,
        }
        if i == start_i { return None; }
        previous_command = upper;
    }
    path.closed=subpath_count>0&&closed_subpath_count==subpath_count;
    (!path.nodes.is_empty()).then_some(path)
}

fn tokenize_path(data: &str) -> Vec<String> {
    let chars: Vec<char> = data.chars().collect();
    let mut out=Vec::new();let mut i=0;
    while i<chars.len() {
        if chars[i].is_ascii_whitespace()||chars[i]==',' { i+=1;continue; }
        if chars[i].is_ascii_alphabetic() { out.push(chars[i].to_string());i+=1;continue; }
        let start=i;
        if chars[i]=='+'||chars[i]=='-' { i+=1; }
        while i<chars.len()&&chars[i].is_ascii_digit(){i+=1;}
        if i<chars.len()&&chars[i]=='.' { i+=1;while i<chars.len()&&chars[i].is_ascii_digit(){i+=1;} }
        if i<chars.len()&&(chars[i]=='e'||chars[i]=='E') {
            let exponent=i;i+=1;if i<chars.len()&&(chars[i]=='+'||chars[i]=='-'){i+=1;}
            let digits=i;while i<chars.len()&&chars[i].is_ascii_digit(){i+=1;}if digits==i{i=exponent;}
        }
        if i==start { return Vec::new(); }
        out.push(chars[start..i].iter().collect());
    }
    out
}

fn append_svg_arc(path:&mut NativePath,mut from:usize,start:Point,end:Point,mut rx:f64,mut ry:f64,rotation:f64,large:bool,sweep:bool)->Option<()> {
    if (start.x-end.x).abs()<1e-12&&(start.y-end.y).abs()<1e-12{return Some(());}
    if rx<1e-12||ry<1e-12 { let to=path.nodes.len();path.nodes.push(PathNode{anchor:end,in_handle:None,out_handle:None,kind:NodeKind::Corner});path.segments.push(PathSegment::Line{to});return Some(()); }
    let phi=rotation.to_radians();let (cp,sp)=(phi.cos(),phi.sin());
    let dx=(start.x-end.x)/2.0;let dy=(start.y-end.y)/2.0;
    let xp=cp*dx+sp*dy;let yp=-sp*dx+cp*dy;
    let lambda=xp*xp/(rx*rx)+yp*yp/(ry*ry);
    if lambda>1.0 {let scale=lambda.sqrt();rx*=scale;ry*=scale;}
    let numerator=(rx*rx*ry*ry-rx*rx*yp*yp-ry*ry*xp*xp).max(0.0);
    let denominator=rx*rx*yp*yp+ry*ry*xp*xp;
    let sign=if large==sweep{-1.0}else{1.0};
    let factor=if denominator.abs()<1e-20{0.0}else{sign*(numerator/denominator).sqrt()};
    let cxp=factor*rx*yp/ry;let cyp=factor*(-ry*xp/rx);
    let cx=cp*cxp-sp*cyp+(start.x+end.x)/2.0;let cy=sp*cxp+cp*cyp+(start.y+end.y)/2.0;
    let ux=(xp-cxp)/rx;let uy=(yp-cyp)/ry;let vx=(-xp-cxp)/rx;let vy=(-yp-cyp)/ry;
    let mut theta=uy.atan2(ux);let mut delta=(ux*vy-uy*vx).atan2(ux*vx+uy*vy);
    if !sweep&&delta>0.0{delta-=std::f64::consts::TAU;}if sweep&&delta<0.0{delta+=std::f64::consts::TAU;}
    let count=(delta.abs()/(std::f64::consts::FRAC_PI_2)).ceil().max(1.0) as usize;let step=delta/count as f64;
    let point=|a:f64|Point{x:cx+rx*cp*a.cos()-ry*sp*a.sin(),y:cy+rx*sp*a.cos()+ry*cp*a.sin()};
    let deriv=|a:f64|Point{x:-rx*cp*a.sin()-ry*sp*a.cos(),y:-rx*sp*a.sin()+ry*cp*a.cos()};
    for index in 0..count {
        let next=theta+step;let alpha=4.0/3.0*(step/4.0).tan();
        let p0=if index==0{start}else{point(theta)};let p3=if index+1==count{end}else{point(next)};
        let d0=deriv(theta);let d1=deriv(next);
        let c1=Point{x:p0.x+alpha*d0.x,y:p0.y+alpha*d0.y};let c2=Point{x:p3.x-alpha*d1.x,y:p3.y-alpha*d1.y};
        path.nodes[from].out_handle=Some(c1);path.nodes[from].kind=NodeKind::Smooth;
        let to=path.nodes.len();path.nodes.push(PathNode{anchor:p3,in_handle:Some(c2),out_handle:None,kind:NodeKind::Smooth});
        path.segments.push(PathSegment::Cubic{from,to});from=to;theta=next;
    }
    Some(())
}

fn parse_points(data:&str,closed:bool,fill_rule:&str)->Option<NativePath>{
    let values:Vec<f64>=data.split(|c:char|c.is_ascii_whitespace()||c==',').filter(|s|!s.is_empty()).map(str::parse).collect::<Result<_,_>>().ok()?;
    if values.len()<4||values.len()%2!=0||values.iter().any(|v|!v.is_finite()){return None;}
    let nodes:Vec<PathNode>=values.chunks_exact(2).map(|p|PathNode{anchor:Point{x:p[0],y:p[1]},in_handle:None,out_handle:None,kind:NodeKind::Corner}).collect();
    let mut segments=Vec::with_capacity(nodes.len()+usize::from(closed));
    for i in 0..nodes.len(){segments.push(if i==0{PathSegment::Move{to:i}}else{PathSegment::Line{to:i}});}
    if closed{segments.push(PathSegment::Line{to:0});}
    Some(NativePath{nodes,segments,closed,fill_rule:if fill_rule.eq_ignore_ascii_case("evenodd"){FillRule::Evenodd}else{FillRule::Nonzero}})
}


#[cfg(test)]
mod editable_path_tests {
    use super::*;

    #[test]
    fn parses_absolute_relative_curves_and_multiple_subpaths() {
        let path = parse_path_data("M0 0 C10 0 10 10 20 10 s10 10 20 0 M50 50 q5 10 10 0 t10 0 z", "evenodd").unwrap();
        assert_eq!(path.fill_rule, FillRule::Evenodd);
        assert_eq!(path.nodes.len(), 6);
        assert!(path.segments.iter().any(|segment| matches!(segment, PathSegment::Cubic { .. })));
        assert!(path.segments.iter().any(|segment| matches!(segment, PathSegment::Quadratic { .. })));
        assert!(!path.closed, "the first subpath is open while the second is closed");
        assert!(path.segments.iter().any(|segment| matches!(segment, PathSegment::Line { to: 3 })), "the closed second subpath must explicitly return to its own start node");
        assert_eq!(path.segments.iter().filter(|segment| matches!(segment, PathSegment::Move { .. })).count(), 2);
    }

    #[test]
    fn converts_svg_arc_to_cubic_bezier_segments() {
        let path = parse_path_data("M0 0 A20 20 0 0 1 40 0", "nonzero").unwrap();
        assert!(path.segments.iter().filter(|segment| matches!(segment, PathSegment::Cubic { .. })).count() >= 2);
        assert_eq!(path.nodes.first().unwrap().anchor, Point { x: 0.0, y: 0.0 });
        assert!((path.nodes.last().unwrap().anchor.x - 40.0).abs() < 1e-8);
    }

    #[test]
    fn imports_polyline_and_polygon_as_native_paths() {
        let report = import_svg(r#"<svg width="100" height="100"><polyline points="0,0 10,0 10,10"/><polygon points="20,20 30,20 30,30"/></svg>"#, ImportOptions::default()).unwrap();
        assert_eq!(report.imported_objects, 2);
        let NativeObjectKind::Path { path } = &report.document.objects[1].geometry else { panic!("expected path"); };
        assert!(path.closed);
        assert!(path.segments.iter().any(|segment| matches!(segment, PathSegment::Line { to: 0 })));
    }
}


fn reference_id(value:&str)->Option<String>{
    let value=value.trim();
    let inner=value.strip_prefix("url(")?.strip_suffix(')')?.trim().trim_matches(['\'','"']);
    inner.strip_prefix('#').map(str::to_string)
}

fn parse_svg_coordinate(value:Option<&str>,default:f64)->f64{
    let Some(value)=value else{return default};
    let value=value.trim();
    if let Some(percent)=value.strip_suffix('%'){percent.trim().parse::<f64>().ok().filter(|v|v.is_finite()).map(|v|v/100.0).unwrap_or(default)}
    else{value.trim_end_matches("px").parse::<f64>().ok().filter(|v|v.is_finite()).unwrap_or(default)}
}

fn parse_stop_color(node:Node<'_,'_>)->Option<ColorValue>{
    let mut value=node.attribute("stop-color").unwrap_or("#000000").trim().to_string();

    if let Some(style)=node.attribute("style"){
        for item in style.split(';'){if let Some((k,v))=item.split_once(':'){match k.trim(){"stop-color"=>value=v.trim().to_string(),_=>{}}}}
    }
    color(&value)
}

fn parse_stop_opacity(node:Node<'_,'_>)->f64{
    let mut opacity=node.attribute("stop-opacity").and_then(|v|v.parse::<f64>().ok()).unwrap_or(1.0);
    if let Some(style)=node.attribute("style"){for item in style.split(';'){if let Some((k,v))=item.split_once(':'){if k.trim()=="stop-opacity"{opacity=v.trim().parse::<f64>().unwrap_or(1.0);}}}}
    if opacity.is_finite(){opacity.clamp(0.0,1.0)}else{1.0}
}

#[derive(Debug,Clone)]
struct ParsedGradient{gradient:Gradient,object_bounding_box:bool}

fn parse_gradient_coordinate(value:Option<&str>,default:f64,extent:f64,object_bounding_box:bool)->f64{
    let Some(value)=value else{return default};
    let value=value.trim();
    if let Some(percent)=value.strip_suffix('%'){
        let fraction=percent.trim().parse::<f64>().ok().filter(|v|v.is_finite()).map(|v|v/100.0).unwrap_or(default);
        if object_bounding_box{fraction}else{fraction*extent}
    }else{value.trim_end_matches("px").parse::<f64>().ok().filter(|v|v.is_finite()).unwrap_or(default)}
}

fn parse_gradients(root:Node<'_,'_>,viewport_width:f64,viewport_height:f64)->HashMap<String,ParsedGradient>{
    let mut result=HashMap::new();
    for node in root.descendants().filter(|n|n.is_element()&&matches!(n.tag_name().name(),"linearGradient"|"radialGradient")){
        let Some(id)=node.attribute("id") else{continue};
        let object_bounding_box=node.attribute("gradientUnits")!=Some("userSpaceOnUse");
        let stops:Vec<GradientStop>=node.children().filter(|n|n.is_element()&&n.tag_name().name()=="stop").filter_map(|stop|{
            let offset=parse_svg_coordinate(stop.attribute("offset"),0.0).clamp(0.0,1.0);
            let color=parse_stop_color(stop)?;
            let opacity=parse_stop_opacity(stop);
            Some(GradientStop{offset,color,opacity})
        }).collect();
        if stops.is_empty(){continue;}
        let spread=node.attribute("spreadMethod").unwrap_or("pad").to_string();
        let gradient=if node.tag_name().name()=="linearGradient"{
            let x2_default=if object_bounding_box{1.0}else{viewport_width};
            Gradient::Linear{start:Point{x:parse_gradient_coordinate(node.attribute("x1"),0.0,viewport_width,object_bounding_box),y:parse_gradient_coordinate(node.attribute("y1"),0.0,viewport_height,object_bounding_box)},
                end:Point{x:parse_gradient_coordinate(node.attribute("x2"),x2_default,viewport_width,object_bounding_box),y:parse_gradient_coordinate(node.attribute("y2"),0.0,viewport_height,object_bounding_box)},stops,spread}
        }else{
            let cx_default=if object_bounding_box{0.5}else{viewport_width/2.0};
            let cy_default=if object_bounding_box{0.5}else{viewport_height/2.0};
            let radius_default=if object_bounding_box{0.5}else{(viewport_width*viewport_width+viewport_height*viewport_height).sqrt()/std::f64::consts::SQRT_2/2.0};
            let cx=parse_gradient_coordinate(node.attribute("cx"),cx_default,viewport_width,object_bounding_box);
            let cy=parse_gradient_coordinate(node.attribute("cy"),cy_default,viewport_height,object_bounding_box);
            let radius_extent=(viewport_width*viewport_width+viewport_height*viewport_height).sqrt()/std::f64::consts::SQRT_2;
            Gradient::Radial{center:Point{x:cx,y:cy},radius_x:parse_gradient_coordinate(node.attribute("r"),radius_default,radius_extent,object_bounding_box),
                radius_y:parse_gradient_coordinate(node.attribute("r"),radius_default,radius_extent,object_bounding_box),
                focus:if node.attribute("fx").is_some()||node.attribute("fy").is_some(){Some(Point{x:parse_gradient_coordinate(node.attribute("fx"),cx,viewport_width,object_bounding_box),y:parse_gradient_coordinate(node.attribute("fy"),cy,viewport_height,object_bounding_box)})}else{None},stops,spread}
        };
        result.insert(id.to_string(),ParsedGradient{gradient,object_bounding_box});
    }
    result
}

fn geometry_bounds(geometry:&NativeObjectKind)->Option<(f64,f64,f64,f64)>{
    match geometry{
        NativeObjectKind::Rectangle{x,y,width,height,..}=>Some((*x,*y,*x+*width,*y+*height)),
        NativeObjectKind::Ellipse{cx,cy,rx,ry}=>Some((*cx-*rx,*cy-*ry,*cx+*rx,*cy+*ry)),
        NativeObjectKind::Path{path}=>{
            let mut points=path.nodes.iter().map(|n|n.anchor);
            let first=points.next()?;let mut min_x=first.x;let mut max_x=first.x;let mut min_y=first.y;let mut max_y=first.y;
            for p in points{min_x=min_x.min(p.x);max_x=max_x.max(p.x);min_y=min_y.min(p.y);max_y=max_y.max(p.y);}
            Some((min_x,min_y,max_x,max_y))
        }
        _=>None
    }
}

fn gradient_for_geometry(mut gradient:Gradient,geometry:&NativeObjectKind,object_bounding_box:bool)->Gradient{
    if !object_bounding_box{return gradient;}
    let Some((x0,y0,x1,y1))=geometry_bounds(geometry) else{return gradient};
    let width=(x1-x0).max(0.0);let height=(y1-y0).max(0.0);
    match &mut gradient{
        Gradient::Linear{start,end,..}=>{
            *start=Point{x:x0+start.x*width,y:y0+start.y*height};
            *end=Point{x:x0+end.x*width,y:y0+end.y*height};
        }
        Gradient::Radial{center,radius_x,radius_y,focus,..}=>{
            *center=Point{x:x0+center.x*width,y:y0+center.y*height};
            *radius_x*=width;*radius_y*=height;
            if let Some(p)=focus{*p=Point{x:x0+p.x*width,y:y0+p.y*height};}
        }
        Gradient::Mesh{..}=>{}
    }
    gradient
}


fn parse_clip_and_mask_definitions(root:Node<'_,'_>,layer_id:&str,next_id:&mut usize,objects:&mut Vec<NativeObject>,object_ids:&mut Vec<String>,warnings:&mut Vec<String>)->(HashMap<String,String>,HashMap<String,(String,bool)>){
    let mut clips=HashMap::new();let mut masks=HashMap::new();
    for definition in root.descendants().filter(|n|n.is_element()&&matches!(n.tag_name().name(),"clipPath"|"mask")){
        let Some(definition_id)=definition.attribute("id") else{continue};
        let is_clip=definition.tag_name().name()=="clipPath";
        let definition_matrix=definition.attribute("transform").map(parse_transform).unwrap_or([1.0,0.0,0.0,1.0,0.0,0.0]);
        let mut child_ids=Vec::new();
        for child in definition.children().filter(Node::is_element){
            let Some(geometry)=definition_geometry(child) else{
                warnings.push(format!("SVG 定义 #{definition_id} 含暂不支持的裁剪/蒙版子元素 <{}>。",child.tag_name().name()));
                continue;
            };
            *next_id+=1;let id=format!("svg-definition-{next_id}");
            let style=styles(child);
            let fill=if is_clip{None}else{style.get("fill").and_then(|v|color(v)).map(|color|Fill::Solid{color})};
            let opacity=style.get("opacity").and_then(|v|v.parse::<f64>().ok()).filter(|v|v.is_finite()).unwrap_or(1.0).clamp(0.0,1.0);
            let child_matrix=child.attribute("transform").map(parse_transform).unwrap_or([1.0,0.0,0.0,1.0,0.0,0.0]);
            let matrix=multiply_transform(definition_matrix,child_matrix);
            objects.push(NativeObject{id:id.clone(),name:child.attribute("id").unwrap_or(definition_id).to_string(),layer_id:layer_id.into(),
                transform:Transform{matrix:Matrix(matrix),opacity},projective_transform:None,geometry,fill,stroke:Stroke::default(),clip_path:None,mask:None,
                blend_mode:BlendMode::Normal,visible:false,locked:true});
            object_ids.push(id.clone());child_ids.push(id);
        }
        if child_ids.is_empty(){warnings.push(format!("SVG 定义 #{definition_id} 没有可转换的裁剪/蒙版几何对象。"));continue;}
        let reference=if child_ids.len()==1{child_ids[0].clone()}else{
            *next_id+=1;let id=format!("svg-definition-group-{next_id}");
            objects.push(NativeObject{id:id.clone(),name:definition_id.to_string(),layer_id:layer_id.into(),transform:Transform::default(),projective_transform:None,
                geometry:NativeObjectKind::Group{data:GroupData{child_ids,isolated:true}},fill:None,stroke:Stroke::default(),
                clip_path:None,mask:None,blend_mode:BlendMode::Normal,visible:false,locked:true});
            object_ids.push(id.clone());id
        };
        if is_clip{
            if definition.attribute("clipPathUnits")==Some("objectBoundingBox"){warnings.push(format!("clipPath #{definition_id} 使用 objectBoundingBox 单位；当前版本保留其对象引用，但尚未完成单位映射。"));}
            clips.insert(definition_id.to_string(),reference);
        }else{
            let luminance=definition.attribute("style").is_some_and(|s|s.split(';').any(|p|p.trim()=="mask-type:luminance"))||definition.attribute("mask-type")==Some("luminance");
            if definition.attribute("maskContentUnits")==Some("objectBoundingBox"){warnings.push(format!("mask #{definition_id} 使用 objectBoundingBox 内容坐标；当前版本保留引用但尚未完成单位映射。"));}
            masks.insert(definition_id.to_string(),(reference,luminance));
        }
    }
    (clips,masks)
}

fn definition_geometry(node:Node<'_,'_>)->Option<NativeObjectKind>{
    match node.tag_name().name(){
        "path"=>Some(NativeObjectKind::Path{path:parse_path_data(node.attribute("d")?,"nonzero")?}),
        "polyline"=>Some(NativeObjectKind::Path{path:parse_points(node.attribute("points")?,false,"nonzero")?}),
        "polygon"=>Some(NativeObjectKind::Path{path:parse_points(node.attribute("points")?,true,"nonzero")?}),
        "rect"=>{let w=number(node,"width",0.0);let h=number(node,"height",0.0);(w>0.0&&h>0.0).then(||NativeObjectKind::Rectangle{x:number(node,"x",0.0),y:number(node,"y",0.0),width:w,height:h,rx:number(node,"rx",0.0),ry:number(node,"ry",0.0)})},
        "circle"=>{let r=number(node,"r",0.0);(r>0.0).then(||NativeObjectKind::Ellipse{cx:number(node,"cx",0.0),cy:number(node,"cy",0.0),rx:r,ry:r})},
        "ellipse"=>{let rx=number(node,"rx",0.0);let ry=number(node,"ry",0.0);(rx>0.0&&ry>0.0).then(||NativeObjectKind::Ellipse{cx:number(node,"cx",0.0),cy:number(node,"cy",0.0),rx,ry})},
        _=>None
    }
}


#[cfg(test)]
mod svg_effect_tests {
    use super::*;

    #[test]
    fn imports_linear_and_radial_gradient_fills() {
        let source = r##"<svg width="200" height="100"><defs>
          <linearGradient id="linear"><stop offset="0%" stop-color="#ff0000"/><stop offset="100%" stop-color="#0000ff"/></linearGradient>
          <radialGradient id="radial"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#000000"/></radialGradient>
        </defs><rect x="10" y="20" width="100" height="40" fill="url(#linear)"/>
        <circle cx="150" cy="50" r="20" fill="url(#radial)"/></svg>"##;
        let report = import_svg(source, ImportOptions::default()).unwrap();
        assert_eq!(report.imported_objects, 2);
        assert!(matches!(report.document.objects[0].fill, Some(Fill::Gradient { gradient: Gradient::Linear { .. } })));
        assert!(matches!(report.document.objects[1].fill, Some(Fill::Gradient { gradient: Gradient::Radial { .. } })));
        let Some(Fill::Gradient { gradient: Gradient::Linear { start, end, stops, .. } }) = &report.document.objects[0].fill else { panic!("linear gradient expected"); };
        assert_eq!(*start, Point { x: 10.0, y: 20.0 });
        assert_eq!(*end, Point { x: 110.0, y: 20.0 });
        assert_eq!(stops.len(), 2);
    }

    #[test]
    fn imports_clip_path_and_mask_references() {
        let source = r##"<svg width="100" height="100"><defs>
          <clipPath id="clip"><path d="M0 0 L50 0 L50 50 Z"/></clipPath>
          <mask id="mask" mask-type="luminance"><rect x="0" y="0" width="50" height="50" fill="#ffffff"/></mask>
        </defs><rect id="clipped" width="80" height="80" clip-path="url(#clip)"/>
        <circle id="masked" cx="40" cy="40" r="20" mask="url(#mask)"/></svg>"##;
        let report = import_svg(source, ImportOptions::default()).unwrap();
        let clipped = report.document.objects.iter().find(|o| o.name == "clipped").unwrap();
        let masked = report.document.objects.iter().find(|o| o.name == "masked").unwrap();
        assert!(clipped.clip_path.is_some());
        assert!(masked.mask.as_ref().is_some_and(|mask| mask.luminance));
        assert!(report.document.validate().is_ok());
    }
}


fn multiply_transform(a:[f64;6],b:[f64;6])->[f64;6]{
    [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]
}

fn parse_transform(value:&str)->[f64;6]{
    let mut result=[1.0,0.0,0.0,1.0,0.0,0.0];let mut rest=value;
    while let Some(open)=rest.find('('){
        let name=rest[..open].trim();let Some(close)=rest[open+1..].find(')') else{break};
        let args:Vec<f64>=rest[open+1..open+1+close].split(|c:char|c==','||c.is_ascii_whitespace()).filter(|s|!s.is_empty()).filter_map(|s|s.parse::<f64>().ok()).collect();
        let mut local=[1.0,0.0,0.0,1.0,0.0,0.0];
        match name{
            "matrix" if args.len()==6=>local.copy_from_slice(&args[..6]),
            "translate" if !args.is_empty()=>local=[1.0,0.0,0.0,1.0,args[0],*args.get(1).unwrap_or(&0.0)],
            "scale" if !args.is_empty()=>local=[args[0],0.0,0.0,*args.get(1).unwrap_or(&args[0]),0.0,0.0],
            "rotate" if !args.is_empty()=>{
                let angle=args[0].to_radians();let (c,s)= (angle.cos(),angle.sin());let rotation=[c,s,-s,c,0.0,0.0];
                if args.len()>=3{let to=[1.0,0.0,0.0,1.0,args[1],args[2]];let from=[1.0,0.0,0.0,1.0,-args[1],-args[2]];local=multiply_transform(multiply_transform(to,rotation),from);}else{local=rotation;}
            }
            "skewX" if !args.is_empty()=>local=[1.0,0.0,args[0].to_radians().tan(),1.0,0.0,0.0],
            "skewY" if !args.is_empty()=>local=[1.0,args[0].to_radians().tan(),0.0,1.0,0.0,0.0],
            _=>{}
        }
        if local.iter().all(|v|v.is_finite()){result=multiply_transform(result,local);}
        rest=&rest[open+1+close+1..];
    }
    result
}

#[cfg(test)]
mod svg_transform_tests{
    use super::*;
    #[test]
    fn applies_nested_group_and_object_transforms_and_opacity(){
        let report=import_svg(r#"<svg width="100" height="100"><g transform="translate(10 20)" opacity="0.5"><rect x="1" y="2" width="10" height="10" transform="scale(2)" opacity="0.5"/></g></svg>"#,ImportOptions::default()).unwrap();
        let object=&report.document.objects[0];
        assert_eq!(object.transform.matrix.0,[2.0,0.0,0.0,2.0,10.0,20.0]);
        assert!((object.transform.opacity-0.25).abs()<1e-10);
    }
}


fn apply_fill_opacity(fill:&mut Fill,opacity:f64){
    let apply_color=|color:&mut ColorValue|{
        if let ColorValue::Rgb{a,..}=color{*a=(*a*opacity).clamp(0.0,1.0);}
    };
    match fill{
        Fill::Solid{color}=>apply_color(color),
        Fill::Gradient{gradient}=>match gradient{
            Gradient::Linear{stops,..}|Gradient::Radial{stops,..}=>for stop in stops{stop.opacity=(stop.opacity*opacity).clamp(0.0,1.0);},
            Gradient::Mesh{patches,..}=>for patch in patches{for color in patch{apply_color(color);}},
        },
        _=>{}
    }
}


#[cfg(test)]
mod svg_subpath_semantics_tests{
    use super::*;
    #[test]
    fn keeps_mixed_open_and_closed_subpath_segments_explicit(){
        let path=parse_path_data("M0 0 L10 0 Z M20 20 L30 20","nonzero").unwrap();
        assert!(!path.closed);
        assert_eq!(path.segments.iter().filter(|s|matches!(s,PathSegment::Move{..})).count(),2);
        assert!(path.segments.iter().any(|s|matches!(s,PathSegment::Line{to:0})));
    }
}


#[cfg(test)]
mod svg_style_and_units_tests{
    use super::*;
    #[test]
    fn inherits_presentation_styles_from_groups(){
        let report=import_svg(r##"<svg width="100" height="100"><g fill="#ff0000" stroke="#0000ff" opacity="0.5"><rect width="20" height="20"/></g></svg>"##,ImportOptions::default()).unwrap();
        let object=&report.document.objects[0];
        assert!(matches!(&object.fill,Some(Fill::Solid{color:ColorValue::Rgb{r:255,g:0,b:0,..}})));
        assert!(matches!(&object.stroke.paint,Fill::Solid{color:ColorValue::Rgb{r:0,g:0,b:255,..}}));
        assert!((object.transform.opacity-0.5).abs()<1e-10);
    }

    #[test]
    fn preserves_user_space_gradient_coordinates(){
        let source=r##"<svg width="200" height="100"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="10" y1="20" x2="100" y2="20"><stop offset="0" stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs><rect x="20" y="30" width="40" height="20" fill="url(#g)"/></svg>"##;
        let report=import_svg(source,ImportOptions::default()).unwrap();
        let Some(Fill::Gradient{gradient:Gradient::Linear{start,end,..}})=&report.document.objects[0].fill else{panic!("gradient expected")};
        assert_eq!(*start,Point{x:10.0,y:20.0});
        assert_eq!(*end,Point{x:100.0,y:20.0});
    }
}
