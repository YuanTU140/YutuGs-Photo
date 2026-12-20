import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from document_preflight import _svg_metadata, _open_artwork


def test_svg_counts_explicit_spot_inks_and_overprint():
    svg = b'''<svg xmlns="http://www.w3.org/2000/svg">
      <rect data-spot-ink="PANTONE 186 C" style="fill-overprint: true"/>
      <circle data-spot-ink="PANTONE 877 C" overprint="true"/>
    </svg>'''
    result = _svg_metadata(svg)
    assert result["spot_ink_count"] == 2
    assert result["overprint_object_count"] == 2


def test_cdr_reports_missing_native_parser_instead_of_faking_import():
    try:
        _open_artwork(b"not-a-real-cdr", "artwork.cdr", 300)
    except ValueError as exc:
        assert "CDR 原生解析器" in str(exc)
    else:
        raise AssertionError("CDR must not be silently treated as a raster image")


def test_svg_bad_xml_is_rejected():
    try:
        _svg_metadata(b"<svg><broken></svg>")
    except ValueError as exc:
        assert "SVG 解析失败" in str(exc)
    else:
        raise AssertionError("Malformed SVG should be rejected")
