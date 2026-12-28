import io
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from PIL import Image, ImageCms
from app import open_profile, convert_rgb_to_cmyk, limit_total_ink, profile_info


def test_lcms_rgb_to_cmyk_with_real_output_profile():
    profile_path = Path('/usr/share/texlive/texmf-dist/tex/generic/colorprofiles/FOGRA39L_coated.icc')
    if not profile_path.exists():
        profile_path = Path('/usr/share/color/icc/ghostscript/default_cmyk.icc')
    if not profile_path.exists():
        return
    data = profile_path.read_bytes()
    output = open_profile(data, 'test output')
    assert output.profile.xcolor_space.strip() == 'CMYK'
    source = ImageCms.createProfile('sRGB')
    rgb = Image.new('RGB', (8, 8), (210, 80, 45))
    cmyk = convert_rgb_to_cmyk(rgb, source, output, 1, True)
    assert cmyk.mode == 'CMYK'
    assert cmyk.size == rgb.size
    assert profile_info(output, data)['sha256']


def test_total_ink_limiter_preserves_black_and_caps_channels():
    image = Image.new('CMYK', (1, 1), (255, 255, 255, 80))
    result, report = limit_total_ink(image, 220)
    c, m, y, k = result.getpixel((0, 0))
    assert k == 80
    assert c + m + y + k <= 220 * 255 / 100 + 3
    assert report['limit_percent'] == 220

def test_total_ink_report_includes_post_limit_coverage():
    image = Image.new('CMYK', (2, 2), (255, 255, 255, 80))
    result, report = limit_total_ink(image, 220)
    assert report['max_tac_before'] > 220
    assert report['max_tac_after'] <= 220.1
    assert result.mode == 'CMYK'


def test_bundled_public_domain_cmyk_output_profile_is_valid_and_usable():
    from app import load_builtin_profile
    data = load_builtin_profile("generic-cmyk")
    output = open_profile(data, "bundled")
    assert output.profile.xcolor_space.strip() == "CMYK"
    assert data[12:16] == b"prtr" and data[16:20] == b"CMYK"
    tag_count = int.from_bytes(data[128:132], "big")
    tag_signatures = {data[132 + index * 12:136 + index * 12] for index in range(tag_count)}
    assert b"B2A0" in tag_signatures
    assert len(data) == 961644
    assert hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest() == "7f070779e4bac0e8037cd72944245e5c0ae62e09"
    source = ImageCms.createProfile("sRGB")
    rgb = Image.new("RGB", (4, 4), (180, 90, 35))
    converted = convert_rgb_to_cmyk(rgb, source, output, 1, True)
    assert converted.mode == "CMYK"
    assert converted.size == (4, 4)


def test_cmyk_pdf_embeds_icc_based_output_profile():
    from app import load_builtin_profile, _pdf_cmyk_jpeg
    profile_data = load_builtin_profile("generic-cmyk")
    image = Image.new("CMYK", (2, 2), (30, 80, 110, 40))
    jpeg = io.BytesIO()
    image.save(jpeg, format="JPEG", quality=95, icc_profile=profile_data)
    pdf = _pdf_cmyk_jpeg(jpeg.getvalue(), 2, 2, profile_data)
    assert b"/ColorSpace [/ICCBased 6 0 R]" in pdf
    assert b"/N 4 /Alternate /DeviceCMYK" in pdf
    assert profile_data in pdf
    assert b"startxref" in pdf and b"%%EOF" in pdf


def test_cmyk_eps_contains_dsc_embedded_icc_profile():
    from app import load_builtin_profile, _eps_cmyk
    profile_data = load_builtin_profile("generic-cmyk")
    eps = _eps_cmyk(Image.new("CMYK", (2, 2), (20, 40, 60, 80)), profile_data)
    assert b"%%BeginICCProfile:" in eps
    assert b"%%EndICCProfile" in eps
    assert b"%%BeginSetColorSpace: (YutuGs-Generic-CMYK)" in eps
    embedded_profile_hex = b"".join(line[2:] for line in eps.splitlines() if line.startswith(b"% "))
    assert embedded_profile_hex == profile_data.hex().upper().encode("ascii")
