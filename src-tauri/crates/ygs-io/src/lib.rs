//! Format I/O boundary for YutuGs. Importers produce validated YGS3 native objects.
mod svg;
mod psd;
mod cdr;
mod cdr_v3;

pub use svg::{import_svg, ImportOptions, ImportReport, IoError, SVG_MAX_BYTES};
pub use psd::{inspect_psd_bytes, inspect_psd_file, PsdInspectionReport, MAX_PSD_FILE_BYTES};
pub use cdr::{parse_cdr_bytes, write_cdr_bytes, cdr_writer_versions, CdrDocument, CdrImportReport, MAX_CDR_FILE_BYTES};
pub use cdr_v3::{convert_trace_document_to_ygs3, convert_ygs3_to_trace_document, export_ygs3_to_cdr_bytes, CdrYgs3Import, CdrYgs3ImportReport};

/// Parse and convert CDR bytes into a validated YGS3 document in one operation.
pub fn import_cdr_to_ygs3(bytes: &[u8], file_name: &str) -> Result<CdrYgs3Import, String> {
    let (parsed, parse_report) = parse_cdr_bytes(bytes, file_name)?;
    let mut converted = convert_trace_document_to_ygs3(&parsed.inner, file_name)?;
    converted.report.warnings.extend(parse_report.warnings);
    if parse_report.skipped_objects > 0 {
        converted.report.warnings.push(format!(
            "CDR 引擎报告跳过了 {} 个源对象；这些对象无法从解析结果恢复。",
            parse_report.skipped_objects
        ));
    }
    if parse_report.bitmap_effects_omitted {
        converted.report.warnings.push("CDR 中存在未能由解析器保留的位图效果。".into());
    }
    Ok(converted)
}

/// Identify supported vector document families by file extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VectorFormat { Svg, Pdf, Eps, Ai, Cdr }

pub fn detect_format(file_name: &str) -> Option<VectorFormat> {
    match file_name.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "svg" | "svgz" => Some(VectorFormat::Svg),
        "pdf" => Some(VectorFormat::Pdf),
        "eps" | "ps" | "prn" => Some(VectorFormat::Eps),
        "ai" => Some(VectorFormat::Ai),
        "cdr" => Some(VectorFormat::Cdr),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn detects_vector_extensions_case_insensitively() {
        assert_eq!(detect_format("Artwork.SVG"), Some(VectorFormat::Svg));
        assert_eq!(detect_format("proof.PDF"), Some(VectorFormat::Pdf));
        assert_eq!(detect_format("legacy.EPS"), Some(VectorFormat::Eps));
        assert_eq!(detect_format("illustrator.Ai"), Some(VectorFormat::Ai));
        assert_eq!(detect_format("package.CDR"), Some(VectorFormat::Cdr));
        assert_eq!(detect_format("photo.png"), None);
    }
}
