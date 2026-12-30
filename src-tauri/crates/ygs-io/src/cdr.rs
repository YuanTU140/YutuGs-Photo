//! Pinned CDR engine boundary.
//!
//! This module deliberately keeps TraceDraw's document model opaque to the
//! rest of YutuGs. The next CDR phase will translate this model to/from YGS3;
//! UI and persistence code must not depend directly on TraceDraw types.

/// A successfully parsed CDR document held by the audited engine.
#[derive(Debug)]
pub struct CdrDocument {
    inner: tracedraw_core::Document,
}

/// A compact, stable summary of what the CDR parser understood.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CdrImportReport {
    pub pages: usize,
    pub layers: usize,
    pub shapes: usize,
    pub skipped_objects: usize,
    pub warnings: Vec<String>,
}

/// Parse CDR bytes without converting them to YGS3 yet.
///
/// Parsing is best-effort: callers must inspect the report and present warnings
/// rather than silently claiming that every source feature was preserved.
pub fn parse_cdr_bytes(
    bytes: &[u8],
    title: &str,
) -> Result<(CdrDocument, CdrImportReport), String> {
    if bytes.is_empty() {
        return Err("CDR input is empty".into());
    }
    let (inner, report) = tracedraw_cdr::open_bytes(bytes, title)
        .map_err(|error| format!("CDR parser rejected the input: {error}"))?;
    let summary = CdrImportReport {
        pages: report.pages,
        layers: report.layers,
        shapes: report.shapes,
        skipped_objects: report.skipped_objects,
        warnings: report.warnings,
    };
    Ok((CdrDocument { inner }, summary))
}

/// Serialize an engine document to a CDR file using the requested version.
///
/// This is the engine-level writer boundary. YGS3-to-CDR conversion is added
/// separately after the YGS3 mapping is implemented and tested.
pub fn write_cdr_bytes(document: &CdrDocument, version: u16) -> Vec<u8> {
    tracedraw_cdr::write::document_to_cdr_version(&document.inner, version)
}

/// Versions supported by the pinned CDR writer (currently 7 through 27).
pub fn cdr_writer_versions() -> std::ops::RangeInclusive<u16> {
    tracedraw_cdr::write::versions()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_input_is_rejected_before_parser_invocation() {
        let error = parse_cdr_bytes(&[], "empty").unwrap_err();
        assert!(error.contains("empty"));
    }

    #[test]
    fn arbitrary_non_cdr_input_is_rejected() {
        let error = parse_cdr_bytes(b"not a CDR document", "invalid").unwrap_err();
        assert!(error.contains("CDR parser rejected"));
    }

    #[test]
    fn writer_version_range_is_pinned_and_expected() {
        assert_eq!(cdr_writer_versions(), 7..=27);
    }
}
