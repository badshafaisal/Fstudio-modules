from functools import lru_cache
import math
from PIL import Image, ImageDraw, ImageFilter, ImageFont, features as pil_features
import numpy as np
from .fonts_service import resolve_font_file
from .motion_math import clamp01
from .schemas import BackdropConfig


def pillow_supports_raqm() -> bool:
    try:
        return bool(pil_features.check("raqm"))
    except Exception:
        return False


def hex_to_rgb(hex_color: str, fallback: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    s = (hex_color or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return fallback
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return fallback


def hex_to_rgba(hex_color: str, opacity: float = 1.0) -> tuple[int, int, int, int]:
    r, g, b = hex_to_rgb(hex_color)
    return (r, g, b, max(0, min(255, int(round(clamp01(opacity) * 255)))))


@lru_cache(maxsize=128)
def load_font(family: str, px: int, bold: bool, italic: bool) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    path = resolve_font_file(family, bold=bold, italic=italic)
    if path:
        try:
            return ImageFont.truetype(path, max(10, int(px)))
        except Exception:
            pass
    return ImageFont.load_default()


@lru_cache(maxsize=32)
def load_emoji_font(px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for fam in ("Noto Color Emoji", "Segoe UI Emoji", "DejaVu Sans"):
        path = resolve_font_file(fam, bold=False, italic=False)
        if path:
            try:
                return ImageFont.truetype(path, max(12, int(px)))
            except Exception:
                continue
    return ImageFont.load_default()


def make_linear_gradient(width: int, height: int, colors: list[str], angle_deg: float) -> Image.Image:
    """Fast NumPy angled multi-stop linear gradient RGBA image."""
    w, h = max(1, int(width)), max(1, int(height))
    stops = [hex_to_rgb(c) for c in (colors or ["#FFFFFF", "#A5F3FC"])]
    if len(stops) < 2:
        stops = [(255, 255, 255), (165, 243, 252)]

    rad = math.radians(float(angle_deg) - 90.0)
    dx, dy = math.cos(rad), math.sin(rad)
    xs = np.linspace(-0.5, 0.5, w, dtype=np.float32)
    ys = np.linspace(-0.5, 0.5, h, dtype=np.float32)
    gx, gy = np.meshgrid(xs, ys)
    proj = gx * dx + gy * dy
    p_min, p_max = float(proj.min()), float(proj.max())
    t = np.clip((proj - p_min) / max(1e-5, (p_max - p_min)), 0.0, 1.0)

    n_seg = len(stops) - 1
    scaled = t * n_seg
    idx = np.clip(scaled.astype(np.int32), 0, n_seg - 1)
    frac = scaled - idx
    stops_arr = np.array(stops, dtype=np.float32)
    rgb = stops_arr[idx] + (stops_arr[idx + 1] - stops_arr[idx]) * frac[:, :, None]

    out = np.empty((h, w, 4), dtype=np.uint8)
    out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    out[:, :, 3] = 255
    return Image.fromarray(out, mode="RGBA")


def apply_alpha_scale(img: Image.Image, opacity: float) -> Image.Image:
    op = clamp01(opacity)
    if op >= 0.999:
        return img
    arr = np.array(img, dtype=np.uint8)
    arr[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * op, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, mode="RGBA")


def tint_from_alpha(alpha_mask: Image.Image, color_hex: str, opacity: float) -> Image.Image:
    r, g, b = hex_to_rgb(color_hex)
    a_arr = np.array(alpha_mask, dtype=np.float32) * clamp01(opacity)
    out = np.zeros((alpha_mask.height, alpha_mask.width, 4), dtype=np.uint8)
    out[:, :, 0], out[:, :, 1], out[:, :, 2] = r, g, b
    out[:, :, 3] = np.clip(a_arr, 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def apply_rgb_glitch(img: Image.Image, shift_px: float) -> Image.Image:
    s = max(1, int(round(shift_px)))
    arr = np.array(img, dtype=np.uint8)
    out = arr.copy()
    out[:, :-s, 0] = np.maximum(out[:, :-s, 0], arr[:, s:, 0])
    out[:, :-s, 3] = np.maximum(out[:, :-s, 3], (arr[:, s:, 3] * 0.7).astype(np.uint8))
    out[:, s:, 2] = np.maximum(out[:, s:, 2], arr[:, :-s, 2])
    out[:, s:, 3] = np.maximum(out[:, s:, 3], (arr[:, :-s, 3] * 0.7).astype(np.uint8))
    return Image.fromarray(out, mode="RGBA")


def shear_image_x(img: Image.Image, skew_deg: float) -> Image.Image:
    if abs(skew_deg) < 0.1:
        return img
    sh = math.tan(math.radians(-skew_deg))
    offset = -sh * img.height * 0.5
    return img.transform(
        img.size,
        Image.Transform.AFFINE,
        (1.0, sh, offset, 0.0, 1.0, 0.0),
        resample=Image.Resampling.BICUBIC,
    )


def measure_word_width(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    letter_spacing: float,
) -> tuple[float, float]:
    if not text:
        return 0.0, 0.0
    if abs(letter_spacing) < 0.25:
        bb = draw.textbbox((0, 0), text, font=font)
        return float(max(1, bb[2] - bb[0])), float(max(1, bb[3] - bb[1]))
    total_w, max_h = 0.0, 1.0
    for i, ch in enumerate(text):
        bb = draw.textbbox((0, 0), ch, font=font)
        total_w += max(1, bb[2] - bb[0]) + (letter_spacing if i + 1 < len(text) else 0.0)
        max_h = max(max_h, float(bb[3] - bb[1]))
    return total_w, max_h


def draw_spaced_text(
    draw: ImageDraw.ImageDraw,
    pos: tuple[float, float],
    text: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    fill: tuple[int, int, int, int],
    letter_spacing: float,
    stroke_width: int = 0,
    stroke_fill: tuple[int, int, int, int] | None = None,
) -> None:
    x, y = pos
    if abs(letter_spacing) < 0.25:
        draw.text((x, y), text, font=font, fill=fill, stroke_width=stroke_width, stroke_fill=stroke_fill)
        return
    cx = x
    for ch in text:
        draw.text((cx, y), ch, font=font, fill=fill, stroke_width=stroke_width, stroke_fill=stroke_fill)
        bb = draw.textbbox((0, 0), ch, font=font)
        cx += max(1, bb[2] - bb[0]) + letter_spacing


def render_backdrop_layer(
    patch_size: tuple[int, int],
    bp: BackdropConfig,
    line_boxes: list[tuple[float, float, float, float]],
    word_boxes: list[dict],
    font_px: int,
    sf: float,
) -> Image.Image:
    """Render box, pill, frosted glass, or dual-shadow neumorphism backdrop with optional skew_x."""
    pw, ph = patch_size
    bg = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    px_pad, py_pad = bp.padding_x * sf, bp.padding_y * sf
    rad = int(round(bp.border_radius * sf))

    if bp.scope == "line":
        rects = [(x0 - px_pad, y0 - py_pad, x1 + px_pad, y1 + py_pad) for (x0, y0, x1, y1) in line_boxes]
    elif bp.scope == "word":
        rects = [
            (wb["x"] - px_pad * 0.5, wb["y"] - py_pad * 0.5, wb["x"] + wb["w"] + px_pad * 0.5, wb["y"] + font_px * 1.08 + py_pad * 0.5)
            for wb in word_boxes
        ]
    else:
        rects = [(
            min(r[0] for r in line_boxes) - px_pad,
            min(r[1] for r in line_boxes) - py_pad,
            max(r[2] for r in line_boxes) + px_pad,
            max(r[3] for r in line_boxes) + py_pad,
        )]

    if bp.mode == "neumorph":
        off, blur, n_int = max(2.0, 5.0 * sf), max(2.0, 9.0 * sf), clamp01(bp.neumorph_intensity)
        ll, dl = Image.new("RGBA", (pw, ph), (0, 0, 0, 0)), Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
        ld, dd = ImageDraw.Draw(ll), ImageDraw.Draw(dl)
        for (x0, y0, x1, y1) in rects:
            ld.rounded_rectangle((x0 - off, y0 - off, x1 - off, y1 - off), radius=rad, fill=hex_to_rgba(bp.neumorph_light, 0.42 * n_int))
            dd.rounded_rectangle((x0 + off, y0 + off, x1 + off, y1 + off), radius=rad, fill=hex_to_rgba(bp.neumorph_dark, 0.65 * n_int))
        bg = Image.alpha_composite(bg, dl.filter(ImageFilter.GaussianBlur(blur)))
        bg = Image.alpha_composite(bg, ll.filter(ImageFilter.GaussianBlur(blur)))

    bdraw = ImageDraw.Draw(bg)
    fill_rgba = hex_to_rgba(bp.color, bp.opacity)
    bw = max(0, int(round(bp.border_width * sf)))
    bcol = hex_to_rgba(bp.border_color, 0.35 if bp.mode == "frosted" else 0.8) if bw > 0 else None
    for (x0, y0, x1, y1) in rects:
        bdraw.rounded_rectangle((x0, y0, x1, y1), radius=rad, fill=fill_rgba, outline=bcol, width=bw)

    if bp.mode == "frosted" and bp.blur_px > 0.5:
        bg = Image.alpha_composite(bg.filter(ImageFilter.GaussianBlur(max(1.0, bp.blur_px * sf * 0.25))), bg)
    return shear_image_x(bg, bp.skew_x) if abs(bp.skew_x) > 0.1 else bg
