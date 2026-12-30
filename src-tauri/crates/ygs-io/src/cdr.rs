//! Pinned CDR engine boundary.
//!
//! TraceDraw's parsed document remains behind this adapter and is converted
//! to the editor's YGS3 document model by cdr_v3.

pub const MAX_CDR_FILE_BYTES: usize = 512 * 1024 * 1024;

#[derive(Debug)]
pub struct CdrDocument {
    pub(crate) inner: tracedraw_core::Document,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CdrImportReport {
    pub format_version: Option<String>,
    pub pages: usize,
    pub layers: usize,
    pub shapes: usize,
    pub skipped_objects: usize,
    pub bitmap_effects_omitted: bool,
    pub warnings: Vec<String>,
}

fn validate_cdr_input_size(length: usize) -> Result<(), String> {
    if length > MAX_CDR_FILE_BYTES {
        return Err(format!("CDR input exceeds the {} MiB safety limit", MAX_CDR_FILE_BYTES / (1024 * 1024)));
    }
    Ok(())
}

pub fn parse_cdr_bytes(bytes: &[u8], title: &str) -> Result<(CdrDocument, CdrImportReport), String> {
    if bytes.is_empty() { return Err("CDR input is empty".into()); }
    validate_cdr_input_size(bytes.len())?;
    let (inner, report) = tracedraw_cdr::open_bytes(bytes, title)
        .map_err(|error| format!("CDR parser rejected the input: {error}"))?;
    let summary = CdrImportReport {
        format_version: report.version.as_ref().map(|version| format!("{version:?}")),
        pages: report.pages,
        layers: report.layers,
        shapes: report.shapes,
        skipped_objects: report.skipped_objects,
        bitmap_effects_omitted: report.bitmap_effects_omitted,
        warnings: report.warnings,
    };
    Ok((CdrDocument { inner }, summary))
}

pub fn write_cdr_bytes(document: &CdrDocument, version: u16) -> Vec<u8> {
    tracedraw_cdr::write::document_to_cdr_version(&document.inner, version)
}

pub fn cdr_writer_versions() -> std::ops::RangeInclusive<u16> {
    tracedraw_cdr::write::versions()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn empty_input_is_rejected_before_parser_invocation() {
        assert!(parse_cdr_bytes(&[], "empty").unwrap_err().contains("empty"));
    }
    #[test] fn arbitrary_non_cdr_input_is_rejected() {
        assert!(parse_cdr_bytes(b"not a CDR document", "invalid").unwrap_err().contains("CDR parser rejected"));
    }
    #[test] fn oversized_input_is_rejected_before_parser_invocation() {
        assert!(validate_cdr_input_size(MAX_CDR_FILE_BYTES + 1).unwrap_err().contains("safety limit"));
    }
    #[test] fn parses_real_cdr27_fixture_and_reports_its_structure() {
        let bytes = include_bytes!("../tests/fixtures/gaussian-blur.cdr");
        let (_document, report) = parse_cdr_bytes(bytes, "Gaussian control").unwrap();
        assert_eq!(report.format_version, Some("Version(27)".into()));
        assert_eq!(report.pages, 1);
        assert_eq!(report.shapes, 2);
        assert_eq!(report.skipped_objects, 0);
        assert!(report.warnings.is_empty(), "{:?}", report.warnings);
    }
    #[test] fn writer_version_range_is_pinned_and_expected() {
        assert_eq!(cdr_writer_versions(), 7..=27);
    }
}
