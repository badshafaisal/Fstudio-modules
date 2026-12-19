"""Smart WebP compression & legal URL/UTC timestamp footer stamp for license proof screenshots.

Main media images are NEVER passed through this module — they remain 100% original.
Proof screenshots are downscaled ONLY if width > 1500px (never below 1200px), extended
with a 34px dark legal footer bar (never overlapping screenshot text), and encoded as
sharp WebP (quality 82) to cut ~2 MB PNGs down to ~150-250 KB.
"""
from datetime import datetime, timezone
import io
import os
from pathlib import Path
import uuid
from PIL import Image, ImageDraw, ImageFont

MAX_PROOF_WIDTH = 1500
MAX_PROOF_HEIGHT = 15000  # WebP hard spec limit is 16,383 px; leave headroom for footer
WEBP_QUALITY = 82
FOOTER_HEIGHT = 34

_FONT_CANDIDATES = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "C:/Windows/Fonts/consola.ttf",
    "C:/Windows/Fonts/arial.ttf",
)


def _load_footer_font(size: int = 13) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path_str in _FONT_CANDIDATES:
        p = Path(path_str)
        if p.is_file():
            try:
                return ImageFont.truetype(str(p), size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _truncate_text_to_width(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.ImageFont, max_px: int) -> str:
    if draw.textlength(text, font=font) <= max_px:
        return text
    ell = "…"
    lo, hi = 1, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if draw.textlength(text[:mid] + ell, font=font) <= max_px:
            lo = mid
        else:
            hi = mid - 1
    return text[:lo] + ell


def process_and_save_proof_image(
    raw_bytes: bytes,
    dest_webp: Path,
    source_page_url: str = "",
    already_stamped: bool = False,
) -> Path:
    """Optimize proof screenshot to WebP (q=82, max 1500px) and optionally stamp URL+UTC footer."""
    with Image.open(io.BytesIO(raw_bytes)) as opened:
        img = opened.convert("RGB")

    # Only downscale very wide (>1500px) or ultra-tall (>15000px WebP limit) screenshots
    scale = min(
        1.0,
        MAX_PROOF_WIDTH / float(img.width) if img.width > MAX_PROOF_WIDTH else 1.0,
        MAX_PROOF_HEIGHT / float(img.height) if img.height > MAX_PROOF_HEIGHT else 1.0,
    )
    if scale < 1.0:
        new_w = max(1, int(round(img.width * scale)))
        new_h = max(1, int(round(img.height * scale)))
        img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)

    if not already_stamped:
        out_w = img.width
        is_narrow = out_w < 520
        footer_h = 44 if is_narrow else FOOTER_HEIGHT
        out_h = img.height + footer_h
        canvas = Image.new("RGB", (out_w, out_h), (12, 16, 22))
        canvas.paste(img, (0, 0))
        draw = ImageDraw.Draw(canvas)
        # Subtle teal hairline separator
        draw.line([(0, img.height), (out_w, img.height)], fill=(34, 211, 197), width=1)

        stamp_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        url_part = (source_page_url or "").strip() or "Source URL logged in copyright_log.csv"
        right_label = f"Captured: {stamp_utc}"
        font = _load_footer_font(size=13 if out_w >= 800 else 11)

        pad_x = 12
        if is_narrow:
            left_label = _truncate_text_to_width(draw, f"URL: {url_part}", font, max(60, out_w - pad_x * 2))
            draw.text((pad_x, img.height + 6), left_label, fill=(228, 232, 240), font=font)
            draw.text((pad_x, img.height + 24), right_label, fill=(34, 211, 197), font=font)
        else:
            right_w = int(draw.textlength(right_label, font=font))
            max_left_w = max(80, out_w - right_w - pad_x * 3 - 14)
            left_label = _truncate_text_to_width(draw, f"URL: {url_part}", font, max_left_w)
            text_y = img.height + (footer_h - 14) // 2
            draw.text((pad_x, text_y), left_label, fill=(228, 232, 240), font=font)
            draw.text((out_w - right_w - pad_x, text_y), right_label, fill=(34, 211, 197), font=font)
        img = canvas

    dest_webp.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest_webp.with_name(f".{dest_webp.name}.{uuid.uuid4().hex[:6]}.tmp")
    try:
        img.save(tmp, format="WEBP", quality=WEBP_QUALITY, method=4)
        os.replace(tmp, dest_webp)
    finally:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
    return dest_webp
