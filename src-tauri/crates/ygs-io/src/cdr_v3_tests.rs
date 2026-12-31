use super::*;
use serde_json::json;
use ygs_core::{Gradient, GradientStop};

fn sample_document() -> NativeDocumentV3 {
    serde_json::from_value(json!({
        "magic": "YGS3",
        "schema_version": 3,
        "id": "roundtrip-doc",
        "name": "CDR round-trip fixture",
        "color_space": "RGB",
        "units": "mm",
        "resolution_dpi": 300.0,
        "artboards": [{
            "id": "board-1", "name": "Main board", "x": 0.0, "y": 0.0,
            "width": 210.0, "height": 297.0, "layer_ids": ["layer-1"],
            "background": null
        }],
        "layers": [{
            "id": "layer-1", "name": "Artwork", "parent_id": null,
            "object_ids": ["rect-1", "ellipse-1", "path-1", "text-1"],
            "visible": true, "locked": false, "opacity": 1.0,
            "blend_mode": "normal", "kind": "vector",
            "fill_opacity": null, "psd": null
        }],
        "objects": [
            {
                "id": "rect-1", "name": "Red rectangle", "layer_id": "layer-1",
                "transform": {"matrix": [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "opacity": 1.0},
                "projective_transform": null,
                "geometry": {"kind": "rectangle", "x": 10.0, "y": 20.0, "width": 40.0, "height": 30.0, "rx": 0.0, "ry": 0.0},
                "fill": {"type": "solid", "color": {"space": "rgb", "r": 220, "g": 30, "b": 40, "a": 1.0}},
                "stroke": {"paint": {"type": "none"}, "width": 0.0},
                "clip_path": null, "mask": null, "blend_mode": "normal", "visible": true, "locked": false
            },
            {
                "id": "ellipse-1", "name": "Blue ellipse", "layer_id": "layer-1",
                "transform": {"matrix": [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "opacity": 1.0},
                "projective_transform": null,
                "geometry": {"kind": "ellipse", "cx": 100.0, "cy": 80.0, "rx": 15.0, "ry": 12.0},
                "fill": {"type": "solid", "color": {"space": "rgb", "r": 20, "g": 60, "b": 220, "a": 1.0}},
                "stroke": {"paint": {"type": "none"}, "width": 0.0},
                "clip_path": null, "mask": null, "blend_mode": "normal", "visible": true, "locked": false
            },
            {
                "id": "path-1", "name": "Editable path", "layer_id": "layer-1",
                "transform": {"matrix": [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "opacity": 1.0},
                "projective_transform": null,
                "geometry": {"kind": "path", "path": {
                    "nodes": [
                        {"anchor": {"x": 15.0, "y": 150.0}, "in_handle": null, "out_handle": null, "kind": "corner"},
                        {"anchor": {"x": 55.0, "y": 160.0}, "in_handle": null, "out_handle": null, "kind": "corner"},
                        {"anchor": {"x": 75.0, "y": 130.0}, "in_handle": null, "out_handle": null, "kind": "corner"}
                    ],
                    "segments": [{"type": "move", "to": 0}, {"type": "line", "to": 1}, {"type": "line", "to": 2}],
                    "closed": false, "fill_rule": "nonzero"
                }},
                "fill": {"type": "solid", "color": {"space": "rgb", "r": 20, "g": 160, "b": 80, "a": 1.0}},
                "stroke": {"paint": {"type": "none"}, "width": 0.0},
                "clip_path": null, "mask": null, "blend_mode": "normal", "visible": true, "locked": false
            },
            {
                "id": "text-1", "name": "Editable title", "layer_id": "layer-1",
                "transform": {"matrix": [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], "opacity": 1.0},
                "projective_transform": null,
                "geometry": {"kind": "text", "data": {
                    "text": "YutuGs CDR", "font_family": "Arial", "font_size": 18.0,
                    "x": 25.0, "y": 220.0, "font_weight": "bold", "font_style": "normal",
                    "letter_spacing": 0.0, "line_height": 0.0, "text_path_id": null, "outlined": false
                }},
                "fill": {"type": "solid", "color": {"space": "rgb", "r": 20, "g": 20, "b": 20, "a": 1.0}},
                "stroke": {"paint": {"type": "none"}, "width": 0.0},
                "clip_path": null, "mask": null, "blend_mode": "normal", "visible": true, "locked": false
            }
        ],
        "assets": [], "guides": [], "color_management": null,
        "document_setup": null, "packaging": null, "spot_inks": [],
        "adjustments": {}, "source_files": [], "source_payloads": {}
    })).expect("valid YGS3 round-trip fixture")
}

#[test]
fn cdr27_writer_output_can_be_reopened_and_converted_to_editable_ygs3() {
    let source = sample_document();
    source.validate().expect("source document must validate");

    let bytes = export_ygs3_to_cdr_bytes(&source, 27).expect("CDR 27 export must succeed");
    assert!(!bytes.is_empty(), "writer must produce a non-empty CDR file");

    let (parsed, report) = crate::cdr::parse_cdr_bytes(&bytes, "round-trip.cdr")
        .expect("the CDR reader must reopen the writer output");
    assert_eq!(report.pages, 1);
    assert_eq!(report.layers, 1);
    assert_eq!(report.shapes, 4);
    assert_eq!(report.skipped_objects, 0, "no source objects may be skipped: {:?}", report.warnings);

    let imported = convert_trace_document_to_ygs3(&parsed.inner, "round-trip.cdr")
        .expect("reopened CDR must convert back into valid YGS3");
    imported.document.validate().expect("round-tripped YGS3 must validate");
    assert_eq!(imported.document.artboards.len(), 1);
    assert_eq!(imported.document.layers.len(), 1);
    assert_eq!(imported.document.objects.len(), 4);

    let kinds: Vec<&'static str> = imported.document.objects.iter().map(|object| match object.geometry {
        NativeObjectKind::Rectangle { .. } => "rectangle",
        NativeObjectKind::Ellipse { .. } => "ellipse",
        NativeObjectKind::Path { .. } => "path",
        NativeObjectKind::Text { .. } => "text",
        NativeObjectKind::Image { .. } => "image",
        NativeObjectKind::Group { .. } => "group",
        NativeObjectKind::SymbolInstance { .. } => "symbol",
        NativeObjectKind::Unknown { .. } => "unknown",
    }).collect();
    assert_eq!(kinds.iter().filter(|kind| **kind == "rectangle").count(), 1);
    assert_eq!(kinds.iter().filter(|kind| **kind == "ellipse").count(), 1);
    assert_eq!(kinds.iter().filter(|kind| **kind == "path").count(), 1);
    assert_eq!(kinds.iter().filter(|kind| **kind == "text").count(), 1);

    let rect = imported.document.objects.iter()
        .find(|object| matches!(object.geometry, NativeObjectKind::Rectangle { .. }))
        .expect("rectangle must remain an editable rectangle");
    // CDR stores rectangle geometry in object-local coordinates and its
    // placement in the transform. Compare the transformed page-space bounds,
    // not the local rectangle origin, which is allowed to change on round-trip.
    let (x, y, width, height) = match &rect.geometry {
        NativeObjectKind::Rectangle { x, y, width, height, .. } => (*x, *y, *width, *height),
        _ => unreachable!(),
    };
    let [a, b, c, d, e, f] = rect.transform.matrix.0;
    let corners = [
        (x, y),
        (x + width, y),
        (x, y + height),
        (x + width, y + height),
    ];
    let page_x = corners.map(|(px, py)| a * px + c * py + e);
    let page_y = corners.map(|(px, py)| b * px + d * py + f);
    let min_x = page_x.into_iter().fold(f64::INFINITY, f64::min);
    let max_x = page_x.into_iter().fold(f64::NEG_INFINITY, f64::max);
    let min_y = page_y.into_iter().fold(f64::INFINITY, f64::min);
    let max_y = page_y.into_iter().fold(f64::NEG_INFINITY, f64::max);
    assert!((min_x - 10.0).abs() < 0.05, "rectangle page-space left mismatch: actual={min_x}");
    assert!((min_y - 20.0).abs() < 0.05, "rectangle page-space top/bottom bound mismatch: actual={min_y}");
    assert!((max_x - 50.0).abs() < 0.05, "rectangle page-space right mismatch: actual={max_x}");
    assert!((max_y - 50.0).abs() < 0.05, "rectangle page-space bottom mismatch: actual={max_y}");

    let text = imported.document.objects.iter()
        .find_map(|object| match &object.geometry {
            NativeObjectKind::Text { data } => Some(data),
            _ => None,
        }).expect("text must remain editable text");
    assert_eq!(text.text, "YutuGs CDR");
    assert_eq!(text.font_family, "Arial");
}

#[test]
fn cdr_export_rejects_unsupported_gradient_without_flattening() {
    let mut source = sample_document();
    source.objects[0].fill = Some(Fill::Gradient {
        gradient: Gradient::Linear {
            start: Point { x: 0.0, y: 0.0 },
            end: Point { x: 40.0, y: 30.0 },
            stops: vec![
                GradientStop {
                    offset: 0.0,
                    color: ColorValue::Rgb { r: 255, g: 0, b: 0, a: 1.0 },
                    opacity: 1.0,
                },
                GradientStop {
                    offset: 1.0,
                    color: ColorValue::Rgb { r: 0, g: 0, b: 255, a: 1.0 },
                    opacity: 1.0,
                }
            ],
            spread: "pad".into()
        }
    });
    let error = export_ygs3_to_cdr_bytes(&source, 27).expect_err("unsupported gradient must fail explicitly");
    assert!(error.contains("渐变"), "unexpected error: {error}");
}

#[test]
fn cdr_export_rejects_versions_outside_writer_range() {
    let source = sample_document();
    assert!(export_ygs3_to_cdr_bytes(&source, 6).unwrap_err().contains("不支持的 CDR 版本"));
    assert!(export_ygs3_to_cdr_bytes(&source, 28).unwrap_err().contains("不支持的 CDR 版本"));
}
