//! Format I/O boundary for YutuGs. Importers produce validated YGS3 native objects.
mod svg;
mod psd;

pub use svg::{import_svg, ImportOptions, ImportReport, IoError, SVG_MAX_BYTES};
pub use psd::{inspect_psd_bytes, inspect_psd_file, PsdInspectionReport, MAX_PSD_FILE_BYTES};

/// Identify supported vector document families by file extension.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VectorFormat { Svg, Pdf, Eps, Ai }

pub fn detect_format(file_name: &str) -> Option<VectorFormat> {
    match file_name.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "svg" | "svgz" => Some(VectorFormat::Svg),
        "pdf" => Some(VectorFormat::Pdf),
        "eps" | "ps" | "prn" => Some(VectorFormat::Eps),
        "ai" => Some(VectorFormat::Ai),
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
        assert_eq!(detect_format("photo.png"), None);
    }
}
