import hashlib
import math
from typing import Any
from .schemas import MotionConfig


def reference_scale_factor(
    canvas_w: int,
    canvas_h: int,
    ref_w: int,
    ref_h: int,
) -> float:
    """
    Scale pixel-authored preset metrics (font_size, stroke, blur, slide_px, etc.)
    proportionally across 720p, 1080p, 9:16 Shorts, 1:1, and 4K resolutions.
    """
    c_min = max(1.0, float(min(int(canvas_w), int(canvas_h))))
    r_min = max(1.0, float(min(int(ref_w), int(ref_h))))
    return c_min / r_min


def clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def eval_easing(t: float, easing: str = "ease_out_back", bounce_intensity: float = 0.6) -> float:
    """Evaluate normalized animation progress t in [0, 1] with spring/back/cubic/linear physics."""
    x = clamp01(t)
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0

    if easing == "linear":
        return x
    if easing == "ease_out_cubic":
        return 1.0 - (1.0 - x) ** 3
    if easing == "ease_out_back":
        c1 = 1.2 + 2.2 * clamp01(bounce_intensity)
        c3 = c1 + 1.0
        return 1.0 + c3 * ((x - 1.0) ** 3) + c1 * ((x - 1.0) ** 2)
    if easing == "spring":
        # Damped harmonic spring normalized cleanly to settle at 1.0
        b = clamp01(bounce_intensity)
        decay = 6.8 - 2.6 * b
        freq = 7.5 + 7.5 * b
        raw = 1.0 - math.exp(-decay * x) * math.cos(freq * x)
        end_val = 1.0 - math.exp(-decay) * math.cos(freq)
        return raw / end_val if abs(end_val) > 1e-5 else raw
    return 1.0 - (1.0 - x) ** 3


def deterministic_jitter_angle(seed_key: str, max_deg: float) -> float:
    """Deterministic pseudo-random tilt in [-max_deg, +max_deg] so preview and export match."""
    if max_deg <= 0.0:
        return 0.0
    digest = hashlib.blake2b(seed_key.encode("utf-8"), digest_size=4).digest()
    val = int.from_bytes(digest, "big") / 0xFFFFFFFF  # [0, 1]
    signed = (val * 2.0) - 1.0
    # Avoid near-zero flat tilt when jitter is enabled
    if abs(signed) < 0.25:
        signed = 0.35 if signed >= 0 else -0.35
    return round(signed * float(max_deg), 2)


def interpolate_rect(
    rect_a: tuple[float, float, float, float],
    rect_b: tuple[float, float, float, float],
    t: float,
    easing: str = "ease_out_cubic",
) -> tuple[float, float, float, float]:
    """Smoothly glide an active-word pill rectangle from rect_a to rect_b."""
    p = eval_easing(t, easing, bounce_intensity=0.35)
    return (
        rect_a[0] + (rect_b[0] - rect_a[0]) * p,
        rect_a[1] + (rect_b[1] - rect_a[1]) * p,
        rect_a[2] + (rect_b[2] - rect_a[2]) * p,
        rect_a[3] + (rect_b[3] - rect_a[3]) * p,
    )


def eval_cue_motion(
    elapsed_ms: float,
    remaining_ms: float,
    motion: MotionConfig,
    scale_factor: float = 1.0,
) -> dict[str, Any]:
    """
    Evaluate exact enter, exit, blur-in, and ambient motion transforms for a cue at a moment in time.
    """
    dur = max(40.0, float(motion.duration_ms or 150))
    enter_t = clamp01(elapsed_ms / dur)
    eased = eval_easing(enter_t, motion.easing, motion.bounce_intensity)

    scale = 1.0
    dx = 0.0
    dy = 0.0
    opacity = 1.0
    blur_px = 0.0
    rot_deg = 0.0
    glitch_px = 0.0
    glow_mult = 1.0

    # --- Enter Motion ---
    etype = motion.enter_type
    if etype in {"popup", "bounce"}:
        s_from = float(motion.scale_from) / 100.0
        if etype == "bounce" and motion.easing == "linear":
            s_peak = float(motion.scale_peak) / 100.0
            if enter_t < 0.6:
                p = enter_t / 0.6
                scale = s_from + (s_peak - s_from) * p
            else:
                p = (enter_t - 0.6) / 0.4
                scale = s_peak + (1.0 - s_peak) * p
        else:
            scale = s_from + (1.0 - s_from) * eased
    elif etype == "hook_slam":
        s_from = max(1.15, float(motion.scale_from) / 100.0)
        scale = s_from + (1.0 - s_from) * eased
    elif etype == "slide_up":
        dy = float(motion.slide_px) * scale_factor * (1.0 - eased)
    elif etype == "slide_down":
        dy = -float(motion.slide_px) * scale_factor * (1.0 - eased)
    elif etype == "fade":
        opacity *= enter_t

    # Explicit fade-in
    if motion.fade_in_ms > 0 and elapsed_ms < motion.fade_in_ms:
        opacity *= clamp01(elapsed_ms / float(motion.fade_in_ms))

    # Blur-in reveal
    if motion.blur_in_px > 0 and enter_t < 1.0:
        blur_px = float(motion.blur_in_px) * scale_factor * (1.0 - clamp01(eased))

    # --- Exit Motion ---
    exit_ms = max(40.0, float(motion.fade_out_ms or 90))
    if motion.exit_type != "none" and remaining_ms < exit_ms:
        exit_p = 1.0 - clamp01(remaining_ms / exit_ms)  # 0 -> 1 at exit
        if motion.exit_type == "fade":
            opacity *= 1.0 - exit_p
        elif motion.exit_type == "scale_down":
            scale *= 1.0 - 0.28 * exit_p
            opacity *= 1.0 - exit_p
        elif motion.exit_type == "slide_down":
            dy += float(motion.slide_px) * scale_factor * 0.7 * exit_p
            opacity *= 1.0 - exit_p
    elif motion.fade_out_ms > 0 and remaining_ms < motion.fade_out_ms:
        opacity *= clamp01(remaining_ms / float(motion.fade_out_ms))

    # --- Continuous Ambient Effect ---
    amb = motion.ambient_effect
    inten = clamp01(motion.ambient_intensity)
    t_sec = max(0.0, elapsed_ms / 1000.0)
    if amb == "pulse_glow" and inten > 0:
        glow_mult = 1.0 + 0.55 * inten * math.sin(t_sec * 6.0)
    elif amb == "float" and inten > 0:
        dy += math.sin(t_sec * 3.4) * (9.0 * inten * scale_factor)
    elif amb == "micro_shake" and inten > 0:
        dx += math.sin(t_sec * 42.0) * (3.2 * inten * scale_factor)
        dy += math.cos(t_sec * 53.0) * (2.6 * inten * scale_factor)
        rot_deg += math.sin(t_sec * 31.0) * (0.8 * inten)
    elif amb == "glitch" and inten > 0:
        # Crisp periodic bursts (roughly 2 bursts per second)
        phase = (t_sec * 2.2) % 1.0
        if phase < 0.14 or (0.52 < phase < 0.59):
            glitch_px = (6.0 + 10.0 * inten) * scale_factor
            dx += (1.0 if int(t_sec * 30) % 2 == 0 else -1.0) * (4.0 * inten * scale_factor)

    return {
        "scale": max(0.05, scale),
        "dx": dx,
        "dy": dy,
        "opacity": clamp01(opacity),
        "blur_px": max(0.0, blur_px),
        "rot_deg": rot_deg,
        "glitch_px": glitch_px,
        "glow_mult": max(0.2, glow_mult),
    }


def contains_complex_script(text: str) -> bool:
    """Detect Bengali, Devanagari, Arabic, Tamil, etc., where HarfBuzz shaping is required."""
    for ch in text or "":
        cp = ord(ch)
        if (
            0x0600 <= cp <= 0x06FF   # Arabic
            or 0x0900 <= cp <= 0x0DFF  # Devanagari, Bengali, Gurmukhi, Gujarati, Tamil, etc.
            or 0x0E00 <= cp <= 0x0E7F  # Thai
            or 0x1000 <= cp <= 0x109F  # Myanmar
        ):
            return True
    return False
