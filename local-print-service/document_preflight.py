"""Multi-format document intake and process/spot separation helpers.

Raster artwork is intentionally separated to C/M/Y only (K plate is blank).
Vector spot/overprint detection is metadata-driven and never guessed from RGB values.
"""
from __future__ import annotations

import io
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms, ImageOps

SUPPORTED = {".psd", ".ai", ".cdr", ".eps", ".svg", ".jpg", ".jpeg", ".png"}


def _svg_metadata(data: bytes) -> dict:
    try:
        root = ET.fromstring(data)
    except ET.ParseError as exc:
        raise ValueError(f"SVG 解析失败：{exc}") from exc
    spots: set[str] = set()
    overprints = 0
    for node in root.iter():
        for key, value in node.attrib.items():
            local = key.rsplit("}", 1)[-1].lower()
            if local in {"data-spot-ink", "spot-color", "inkscape:label"} and value:
                if local != "inkscape:label" or "spot" in value.lower() or "专色" in value:
                    spots.add(value.strip())
            if "overprint" in local and value.lower() not in {"", "0", "false", "none"}:
                overprints += 1
            if local == "style":
                match = re.search(r"(?:fill|stroke)-overprint\s*:\s*(?:1|true)", value, re.I)
                if match:
                    overprints += 1
    return {"spot_inks": sorted(spots), "spot_ink_count": len(spots), "overprint_object_count": overprints}


def _render_vector(data: bytes, suffix: str, dpi: float) -> Image.Image:
    if suffix == ".svg":
        try:
            import cairosvg
        except ImportError as exc:
            raise ValueError("SVG 栅格化需要可选 CairoSVG 依赖；CMYK 导出流程不依赖该组件。") from exc
        png = cairosvg.svg2png(bytestring=data, dpi=dpi)
    elif suffix in {".ai", ".eps"}:
        # Pillow's EPS/AI reader requires Ghostscript on PATH. PDF-compatible AI is
        # accepted by the same PostScript/PDF rasterization path where supported.
        source = Image.open(io.BytesIO(data))
        source.load()
        return ImageOps.exif_transpose(source)
    else:
        raise ValueError(f"{suffix} 当前没有可用的矢量解析器")
    return Image.open(io.BytesIO(png)).convert("RGB")


def _open_artwork(data: bytes, filename: str, dpi: float) -> tuple[Image.Image, str, dict]:
    suffix = Path(filename).suffix.lower()
    if suffix not in SUPPORTED:
        raise ValueError(f"不支持的文件格式：{suffix or '未知'}")
    metadata = {"spot_inks": [], "spot_ink_count": 0, "overprint_object_count": 0}
    if suffix == ".cdr":
        raise ValueError("CDR 是 CorelDRAW 专有格式；当前构建尚未集成 CDR 原生解析器。请先从 CorelDRAW 导出 PDF 或 SVG，再导入进行分色。")
    if suffix == ".svg":
        metadata = _svg_metadata(data)
        image = _render_vector(data, suffix, dpi)
        return image, "vector-rasterized", metadata
    if suffix in {".ai", ".eps"}:
        try:
            image = _render_vector(data, suffix, dpi)
            return image, "postscript-rasterized", metadata
        except Exception as exc:
            raise ValueError(f"{suffix.upper()} 读取失败。请确认文件为 PDF 兼容 AI/EPS，且印前运行环境具备 PostScript 渲染器：{exc}") from exc
    try:
        image = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
        image.load()
    except Exception as exc:
        raise ValueError(f"无法读取图像/PSD：{exc}") from exc
    if suffix == ".psd":
        return image, "psd-composite-only", metadata
    return image, "raster", metadata


def prepare_document(data: bytes, filename: str, output_profile, output_profile_bytes: bytes,
                     intent: int, bpc: bool, total_ink_limit: float, dpi: float):
    if not data or len(data) > 250 * 1024 * 1024:
        raise ValueError("文件为空或超过 250 MB")
    image, import_mode, metadata = _open_artwork(data, filename, dpi)
    embedded = image.info.get("icc_profile")
    source_mode = image.mode
    if image.mode == "CMYK":
        # Preserve native CMYK values when no embedded source ICC is available.
        if embedded:
            source = ImageCms.ImageCmsProfile(io.BytesIO(embedded))
            transform = ImageCms.buildTransformFromOpenProfiles(source, output_profile, "CMYK", "CMYK",
                renderingIntent=intent, flags=getattr(ImageCms.Flags, "BLACKPOINTCOMPENSATION", 0x2000) if bpc else 0)
            converted = ImageCms.applyTransform(image, transform)
        else:
            converted = image.copy()
    else:
        if image.mode not in {"RGB", "RGBA", "L", "LA"}:
            image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
        rgba = image.convert("RGBA")
        white = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        white.alpha_composite(rgba)
        rgb = white.convert("RGB")
        source = ImageCms.ImageCmsProfile(io.BytesIO(embedded)) if embedded else ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
        if source.profile.xcolor_space.strip() != "RGB":
            rgb = rgb.convert("RGB")
            source = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB"))
        transform = ImageCms.buildTransformFromOpenProfiles(source, output_profile, "RGB", "CMYK",
            renderingIntent=intent, flags=getattr(ImageCms.Flags, "BLACKPOINTCOMPENSATION", 0x2000) if bpc else 0)
        converted = ImageCms.applyTransform(rgb, transform)
    # User requirement: photographic/raster image content is output on C/M/Y only.
    # Keep K plate blank for this raster import path; spot inks remain separate.
    c, m, y, _k = converted.split()
    converted = Image.merge("CMYK", (c, m, y, Image.new("L", converted.size, 0)))
    from app import limit_total_ink
    converted, tac = limit_total_ink(converted, total_ink_limit)
    metadata.update({
        "filename": filename, "extension": Path(filename).suffix.lower(),
        "import_mode": import_mode, "source_color_mode": source_mode,
        "width_px": converted.width, "height_px": converted.height, "dpi": dpi,
        "process_plate_count": 3, "process_plates": ["Cyan", "Magenta", "Yellow"],
        "black_plate_policy": "blank-for-raster-image",
        "spot_plate_count": metadata["spot_ink_count"],
        "overprint_object_count": metadata["overprint_object_count"],
        "total_ink": tac,
        "limitations": [
            "位图图像按用户要求仅输出 C/M/Y，K 版留空；该策略会改变部分暗部色彩。",
            "PSD 当前读取合成图，不保证保留 PSD 图层、蒙版和调整层。",
            "AI/EPS 依赖运行环境的 PostScript/PDF 渲染器；栅格化结果不保留可编辑矢量对象。",
            "CDR 原生解析尚未集成；请先导出 PDF 或 SVG。",
            "专色与叠印只在格式中存在可识别的显式元数据时统计，不从近似 RGB 颜色猜测。"
        ]
    })
    return converted, metadata
