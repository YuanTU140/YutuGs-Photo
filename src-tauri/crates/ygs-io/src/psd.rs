//! File-backed PSD/PSB structure inspection built on the audited craft-psd parser.
//! Pixel decoding is intentionally not performed here: callers can preflight the layer tree
//! before allocating raster memory, then decode individual channels in bounded row bands.

use craft_psd::{LayerNode, PsdFile};
use std::path::Path;

pub const MAX_PSD_FILE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PSD_DIMENSION: u32 = 10_000;
const MAX_PSD_DOCUMENT_PIXELS: u64 = 100_000_000;
const MAX_PSD_LAYERS: usize = 500;
const MAX_PSD_GROUP_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PsdInspectionReport {
    pub file_bytes: u64,
    pub version: String,
    pub width: u32,
    pub height: u32,
    pub channels: u16,
    pub bit_depth: u16,
    pub color_mode: String,
    pub layer_count: usize,
    pub group_count: usize,
    pub max_group_depth: usize,
    pub clipping_layers: usize,
    pub user_mask_layers: usize,
    pub real_mask_channels: usize,
    pub vector_mask_layers: usize,
    pub text_layers: usize,
    pub smart_object_layers: usize,
    pub adjustment_layers: usize,
    pub layer_effects: usize,
}

const ADJUSTMENT_KEYS: [&[u8; 4]; 17] = [
    b"brit", b"levl", b"curv", b"hue2", b"hue ", b"expA", b"nvrt", b"blnc",
    b"mixr", b"phfl", b"thrs", b"post", b"selc", b"vibA", b"blwh", b"grdm", b"clrL",
];
const EFFECT_KEYS: [&[u8; 4]; 4] = [b"lfx2", b"lmfx", b"lfxs", b"lrFX"];
const SMART_KEYS: [&[u8; 4]; 3] = [b"SoLd", b"SoLE", b"PlLd"];
const VECTOR_MASK_KEYS: [&[u8; 4]; 2] = [b"vsms", b"vmsk"];

fn has_block(record: &craft_psd::LayerRecord, keys: &[&[u8; 4]]) -> bool {
    record.blocks.iter().any(|block| keys.iter().any(|key| block.key == **key))
}

fn validate_header(file: &PsdFile) -> Result<(), String> {
    let header = &file.header;
    if header.width == 0 || header.height == 0
        || header.width > MAX_PSD_DIMENSION
        || header.height > MAX_PSD_DIMENSION
        || u64::from(header.width).saturating_mul(u64::from(header.height)) > MAX_PSD_DOCUMENT_PIXELS
    {
        return Err(format!(
            "PSD 文档画布超过当前安全范围：最大 {MAX_PSD_DIMENSION} × {MAX_PSD_DIMENSION}，且不超过 {MAX_PSD_DOCUMENT_PIXELS} 像素。"
        ));
    }
    if file.layers().len() > MAX_PSD_LAYERS {
        return Err(format!("PSD 图层数量超过当前安全上限（{MAX_PSD_LAYERS} 层）。"));
    }
    Ok(())
}

fn inspect_parsed(file: &PsdFile, file_bytes: u64) -> Result<PsdInspectionReport, String> {
    validate_header(file)?;
    let tree = file.layer_tree_max_depth(MAX_PSD_GROUP_DEPTH);
    let mut group_count = 0usize;
    let mut max_group_depth = 0usize;
    fn walk(nodes: &[LayerNode], depth: usize, groups: &mut usize, max_depth: &mut usize) {
        for node in nodes {
            if let LayerNode::Group { children, .. } = node {
                *groups += 1;
                *max_depth = (*max_depth).max(depth + 1);
                walk(children, depth + 1, groups, max_depth);
            }
        }
    }
    walk(&tree, 0, &mut group_count, &mut max_group_depth);
    if max_group_depth >= MAX_PSD_GROUP_DEPTH {
        return Err(format!("PSD 图层组嵌套达到安全上限（{MAX_PSD_GROUP_DEPTH} 层）；请先简化图层组结构。"));
    }

    let records = file.layers();
    let count = |predicate: &dyn Fn(&craft_psd::LayerRecord) -> bool| records.iter().filter(|record| predicate(record)).count();
    Ok(PsdInspectionReport {
        file_bytes,
        version: format!("{:?}", file.header.version),
        width: file.header.width,
        height: file.header.height,
        channels: file.header.channels,
        bit_depth: file.header.depth,
        color_mode: format!("{:?}", file.header.color_mode),
        layer_count: records.len(),
        group_count,
        max_group_depth,
        clipping_layers: count(&|record| record.clipping != 0),
        user_mask_layers: count(&|record| record.layer_mask().is_some() || record.channel(-2).is_some()),
        real_mask_channels: count(&|record| record.channel(-3).is_some()),
        vector_mask_layers: count(&|record| has_block(record, &VECTOR_MASK_KEYS)),
        text_layers: count(&|record| has_block(record, &[b"TySh"])),
        smart_object_layers: count(&|record| has_block(record, &SMART_KEYS)),
        adjustment_layers: count(&|record| has_block(record, &ADJUSTMENT_KEYS)),
        layer_effects: count(&|record| has_block(record, &EFFECT_KEYS)),
    })
}

/// Inspect PSD bytes without decoding layer pixels. Intended for tests and small in-memory inputs.
pub fn inspect_psd_bytes(bytes: &[u8]) -> Result<PsdInspectionReport, String> {
    if bytes.len() as u64 > MAX_PSD_FILE_BYTES {
        return Err(format!("PSD 文件超过 {} MB 安全上限。", MAX_PSD_FILE_BYTES / (1024 * 1024)));
    }
    let file = PsdFile::from_bytes(bytes).map_err(|error| format!("PSD/PSB 结构解析失败：{error}"))?;
    inspect_parsed(&file, bytes.len() as u64)
}

/// Inspect a PSD/PSB directly from a file-backed source. Encoded layer channels and merged pixels
/// remain in the source; opening this report does not inflate or copy every layer bitmap.
#[cfg(any(unix, windows))]
pub fn inspect_psd_file(path: &Path) -> Result<PsdInspectionReport, String> {
    let metadata = std::fs::metadata(path).map_err(|error| format!("无法读取 PSD 文件信息：{error}"))?;
    if metadata.len() > MAX_PSD_FILE_BYTES {
        return Err(format!("PSD 文件超过 {} MB 安全上限。", MAX_PSD_FILE_BYTES / (1024 * 1024)));
    }
    let source = craft_psd::FileSource::open(path).map_err(|error| format!("无法打开 PSD 文件：{error}"))?;
    let file = PsdFile::from_source(craft_psd::Source::new(source))
        .map_err(|error| format!("PSD/PSB 文件结构解析失败：{error}"))?;
    inspect_parsed(&file, metadata.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use craft_psd::{LayerSpec, PixelData, PsdBuilder};

    fn sample_psd() -> Vec<u8> {
        let pixels = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
        let mut builder = PsdBuilder::new(2, 2);
        builder.push_layer(LayerSpec::new("Background", 0, 0, 2, 2, PixelData::Rgba8(pixels.clone())));
        builder.composite(PixelData::Rgba8(pixels));
        builder.to_bytes().expect("sample PSD should encode")
    }

    #[test]
    fn reads_psd_header_and_layer_tree_without_a_browser_canvas() {
        let report = inspect_psd_bytes(&sample_psd()).expect("sample PSD should parse");
        assert_eq!((report.width, report.height), (2, 2));
        assert_eq!(report.layer_count, 1);
        assert_eq!(report.bit_depth, 8);
        assert_eq!(report.group_count, 0);
    }

    #[test]
    fn rejects_non_psd_input_with_a_readable_error() {
        let error = inspect_psd_bytes(b"not a PSD").expect_err("invalid input must fail");
        assert!(error.contains("结构解析失败"));
    }
}
