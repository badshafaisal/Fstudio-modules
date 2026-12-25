"""Core Pillow + FFmpeg-fallback image prober, converter, resizer, and target-KB compressor."""
import io
from pathlib import Path
import re
import subprocess
import tempfile
from typing import Any
from fastapi import HTTPException
from PIL import Image, ImageOps, features as pil_features
from backend.app.shared.ffmpeg_client import get_portable_env, resolve_ffmpeg_exe
from .schemas import ImageOptions

INPUT_IMAGE_EXTS = {
    ".webp", ".png", ".jpg", ".jpeg", ".jfif", ".bmp",
    ".tif", ".tiff", ".gif", ".ico", ".avif", ".heic", ".heif",
}

OUTPUT_EXT_MAP = {
    "png": ".png",
    "jpg": ".jpg",
    "webp": ".webp",
    "bmp": ".bmp",
    "tiff": ".tiff",
    "gif": ".gif",
    "ico": ".ico",
}

ALPHA_FORMATS = {"png", "webp", "tiff", "gif", "ico"}
QUALITY_FORMATS = {"jpg", "webp"}
_HEX_RE = re.compile(r"^#?([0-9a-fA-F]{6})$")


def parse_hex_rgb(raw: str) -> tuple[int, int, int]:
    m = _HEX_RE.match(str(raw or "").strip())
    if not m:
        return (255, 255, 255)
    hx = m.group(1)
    return (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16))


def detect_image_capabilities() -> dict[str, Any]:
    return {
        "pillow_version": Image.__version__,
        "webp": bool(pil_features.check("webp")),
        "jpg": bool(pil_features.check("jpg")),
        "png": bool(pil_features.check("zlib")),
        "tiff": bool(pil_features.check("libtiff")),
        "ffmpeg_fallback": bool(resolve_ffmpeg_exe()),
        "supported_outputs": [
            {"id": "png", "label": "PNG (Lossless · Alpha)", "ext": ".png", "alpha": True, "lossy": False},
            {"id": "jpg", "label": "JPG (Universal · Small)", "ext": ".jpg", "alpha": False, "lossy": True},
            {"id": "webp", "label": "WebP (Modern Web · Alpha)", "ext": ".webp", "alpha": True, "lossy": True},
            {"id": "tiff", "label": "TIFF (Print / DaVinci)", "ext": ".tiff", "alpha": True, "lossy": False},
            {"id": "bmp", "label": "BMP (Uncompressed)", "ext": ".bmp", "alpha": False, "lossy": False},
            {"id": "gif", "label": "GIF (256-Color)", "ext": ".gif", "alpha": True, "lossy": False},
            {"id": "ico", "label": "ICO (App / Favicon)", "ext": ".ico", "alpha": True, "lossy": False},
        ],
    }


def _open_image_with_fallback(src_path: Path) -> Image.Image:
    """Open image via Pillow, falling back to FFmpeg PNG decode for exotic formats (e.g. AVIF)."""
    try:
        with Image.open(src_path) as im:
            im.load()
            return im.copy()
    except Exception as pil_exc:
        ffmpeg = resolve_ffmpeg_exe()
        if not ffmpeg:
            raise HTTPException(status_code=400, detail=f"Unsupported or corrupt image '{src_path.name}': {pil_exc}") from pil_exc
        with tempfile.TemporaryDirectory(prefix="fstudio_img_dec_") as td:
            decoded_png = Path(td) / "frame.png"
            res = subprocess.run(
                [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src_path), "-frames:v", "1", str(decoded_png)],
                capture_output=True,
                text=True,
                env=get_portable_env(),
                timeout=30,
            )
            if res.returncode != 0 or not decoded_png.is_file():
                raise HTTPException(
                    status_code=400,
                    detail=f"Could not decode image '{src_path.name}': {res.stderr.strip() or pil_exc}",
                ) from pil_exc
            with Image.open(decoded_png) as im2:
                im2.load()
                return im2.copy()


def probe_image(src_path: Path) -> dict[str, Any]:
    if not src_path.is_file():
        raise HTTPException(status_code=404, detail="Image file not found.")
    size_bytes = src_path.stat().st_size
    try:
        with Image.open(src_path) as im:
            fmt = (im.format or src_path.suffix.lstrip(".")).upper()
            mode = im.mode
            w, h = im.size
            n_frames = int(getattr(im, "n_frames", 1) or 1)
            has_alpha = mode in {"RGBA", "LA", "PA"} or ("transparency" in im.info)
            return {
                "name": src_path.name,
                "ext": src_path.suffix.lower(),
                "format": fmt,
                "mode": mode,
                "width": w,
                "height": h,
                "has_alpha": has_alpha,
                "is_animated": n_frames > 1,
                "frames": n_frames,
                "size_bytes": size_bytes,
            }
    except Exception:
        im = _open_image_with_fallback(src_path)
        return {
            "name": src_path.name,
            "ext": src_path.suffix.lower(),
            "format": src_path.suffix.lstrip(".").upper() or "IMAGE",
            "mode": im.mode,
            "width": im.width,
            "height": im.height,
            "has_alpha": im.mode in {"RGBA", "LA", "PA"},
            "is_animated": False,
            "frames": 1,
            "size_bytes": size_bytes,
        }


def _apply_resize(im: Image.Image, opts: ImageOptions) -> Image.Image:
    if opts.resize_mode == "none":
        return im
    w, h = im.size
    if w <= 0 or h <= 0:
        return im
    scale = 1.0
    if opts.resize_mode == "max_width" and opts.max_width and w > opts.max_width:
        scale = opts.max_width / float(w)
    elif opts.resize_mode == "max_height" and opts.max_height and h > opts.max_height:
        scale = opts.max_height / float(h)
    elif opts.resize_mode == "fit_box":
        sw = (opts.max_width / float(w)) if (opts.max_width and w > opts.max_width) else 1.0
        sh = (opts.max_height / float(h)) if (opts.max_height and h > opts.max_height) else 1.0
        scale = min(sw, sh)
    if scale >= 1.0:
        return im
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    return im.resize((new_w, new_h), Image.Resampling.LANCZOS)


def _prepare_color_mode(im: Image.Image, out_fmt: str, bg_hex: str) -> Image.Image:
    # Normalize 16-bit grayscale scans (common in historical archives) before 8-bit conversion
    if im.mode in {"I;16", "I;16B", "I;16L", "I"}:
        im = im.point(lambda x: min(255, max(0, x >> 8))).convert("L")
    has_alpha = im.mode in {"RGBA", "LA", "PA"} or ("transparency" in im.info)
    if out_fmt in {"jpg", "bmp"}:
        if has_alpha:
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, parse_hex_rgb(bg_hex))
            bg.paste(rgba, mask=rgba.split()[3])
            return bg
        return im.convert("RGB")
    if out_fmt == "ico":
        rgba = im.convert("RGBA")
        if rgba.width > 256 or rgba.height > 256:
            rgba.thumbnail((256, 256), Image.Resampling.LANCZOS)
        return rgba
    if out_fmt == "gif":
        return im.convert("RGBA") if has_alpha else im.convert("RGB")
    if has_alpha:
        return im.convert("RGBA")
    if im.mode not in {"RGB", "L"}:
        return im.convert("RGB")
    return im


def _encode_single(im: Image.Image, out_fmt: str, quality: int, lossless_webp: bool, exif: bytes | None) -> bytes:
    buf = io.BytesIO()
    if out_fmt == "png":
        im.save(buf, format="PNG", optimize=True, compress_level=6)
    elif out_fmt == "jpg":
        kw: dict[str, Any] = {"format": "JPEG", "quality": quality, "optimize": True, "progressive": True}
        if exif:
            kw["exif"] = exif
        im.save(buf, **kw)
    elif out_fmt == "webp":
        kw = {"format": "WEBP", "quality": quality, "method": 4, "lossless": lossless_webp}
        if exif:
            kw["exif"] = exif
        im.save(buf, **kw)
    elif out_fmt == "tiff":
        im.save(buf, format="TIFF", compression="tiff_adobe_deflate")
    elif out_fmt == "bmp":
        im.save(buf, format="BMP")
    elif out_fmt == "gif":
        im.save(buf, format="GIF", optimize=True)
    elif out_fmt == "ico":
        max_dim = min(256, max(im.width, im.height))
        sizes = [(s, s) for s in (16, 32, 48, 64, 128, 256) if s <= max_dim] or [(max_dim, max_dim)]
        im.save(buf, format="ICO", sizes=sizes)
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported output format: {out_fmt}")
    return buf.getvalue()


def convert_image_to_bytes(src_path: Path, opts: ImageOptions) -> tuple[bytes, dict[str, Any]]:
    """Convert, resize, and optionally compress an image in RAM; returns (bytes, stats)."""
    im = _open_image_with_fallback(src_path)
    exif_bytes = None
    if not opts.strip_metadata:
        try:
            exif_bytes = im.info.get("exif")
        except Exception:
            exif_bytes = None

    im = ImageOps.exif_transpose(im)
    im = _apply_resize(im, opts)
    out_fmt = opts.output_format
    im = _prepare_color_mode(im, out_fmt, opts.bg_color)

    used_quality = opts.quality
    if opts.target_kb and out_fmt in QUALITY_FORMATS and not (out_fmt == "webp" and opts.lossless_webp):
        target_bytes = opts.target_kb * 1000
        # Fast check at requested quality first
        best_data = _encode_single(im, out_fmt, used_quality, False, exif_bytes)
        if len(best_data) > target_bytes:
            lo, hi = 12, used_quality
            best_fit: tuple[int, bytes] | None = None
            smallest: tuple[int, bytes] = (used_quality, best_data)
            for _ in range(7):
                mid = (lo + hi) // 2
                cand = _encode_single(im, out_fmt, mid, False, exif_bytes)
                if len(cand) < len(smallest[1]):
                    smallest = (mid, cand)
                if len(cand) <= target_bytes:
                    best_fit = (mid, cand)
                    lo = mid + 1
                else:
                    hi = mid - 1
                if lo > hi:
                    break
            if best_fit is not None:
                used_quality, best_data = best_fit
            else:
                used_quality, best_data = smallest
        out_bytes = best_data
    else:
        out_bytes = _encode_single(im, out_fmt, used_quality, opts.lossless_webp, exif_bytes)

    return out_bytes, {
        "width": im.width,
        "height": im.height,
        "output_format": out_fmt,
        "quality": used_quality,
        "output_bytes": len(out_bytes),
    }
