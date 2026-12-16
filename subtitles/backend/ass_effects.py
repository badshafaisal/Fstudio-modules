import math
import re
from .draft_cache import apply_text_transform, strip_word_punctuation, wrap_words_into_lines
from .motion_math import deterministic_jitter_angle, reference_scale_factor
from .schemas import SubtitleSegment, SubtitleStyleConfig, SubtitleWord


def format_ass_time(seconds: float) -> str:
    total_cs = max(0, int(round(max(0.0, seconds) * 100.0)))
    hours, rem = divmod(total_cs, 360_000)
    minutes, rem = divmod(rem, 6_000)
    secs, cs = divmod(rem, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cs:02d}"


def hex_to_ass_color(hex_color: str, alpha_0_255: int = 0) -> str:
    """Convert #RRGGBB + ASS alpha (0=opaque, 255=transparent) into &HAABBGGRR&."""
    cleaned = (hex_color or "#FFFFFF").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", cleaned):
        cleaned = "FFFFFF"
    rr, gg, bb = cleaned[0:2], cleaned[2:4], cleaned[4:6]
    aa = max(0, min(255, int(alpha_0_255)))
    return f"&H{aa:02X}{bb.upper()}{gg.upper()}{rr.upper()}&"


def opacity_to_ass_alpha(opacity: float) -> int:
    return max(0, min(255, int(round((1.0 - max(0.0, min(1.0, float(opacity)))) * 255))))


def escape_ass_text(text: str) -> str:
    return (
        (text or "")
        .replace("\\", r"\\")
        .replace("{", r"\{")
        .replace("}", r"\}")
        .replace("\n", r"\N")
    )


def _motion_tags(
    style: SubtitleStyleConfig,
    px: int,
    py: int,
    sf: float,
    is_first_slice: bool,
    is_last_slice: bool,
) -> str:
    m = style.motion
    dur = max(40, int(m.duration_ms))
    parts = [f"\\an{style.layout.alignment}"]

    # Position / slide
    slide_px = int(round(m.slide_px * sf))
    if is_first_slice and m.enter_type == "slide_up" and slide_px > 0:
        parts.append(f"\\move({px},{py + slide_px},{px},{py},0,{dur})")
    elif is_first_slice and m.enter_type == "slide_down" and slide_px > 0:
        parts.append(f"\\move({px},{py - slide_px},{px},{py},0,{dur})")
    else:
        parts.append(f"\\pos({px},{py})")

    if abs(style.typography.rotation) > 0.05:
        parts.append(f"\\frz{-style.typography.rotation:.1f}")
    if abs(style.backdrop.skew_x) > 0.05:
        parts.append(f"\\fax{math.tan(math.radians(-style.backdrop.skew_x)):.3f}")

    # Fade in / out
    fin = int(m.fade_in_ms) if is_first_slice else 0
    if is_first_slice and m.enter_type == "fade":
        fin = max(fin, dur)
    fout = int(m.fade_out_ms) if is_last_slice else 0
    if is_last_slice and m.exit_type != "none":
        fout = max(fout, 90)
    if fin > 0 or fout > 0:
        parts.append(f"\\fad({fin},{fout})")

    # Scale enter animations
    if is_first_slice:
        if m.enter_type == "popup":
            s0 = int(round(m.scale_from))
            sp = int(round(m.scale_peak))
            t1 = max(30, int(dur * 0.62))
            parts.append(f"\\fscx{s0}\\fscy{s0}\\t(0,{t1},\\fscx{sp}\\fscy{sp})\\t({t1},{dur},\\fscx100\\fscy100)")
        elif m.enter_type == "bounce":
            s0 = int(round(m.scale_from))
            sp = int(round(m.scale_peak))
            t1 = max(35, int(dur * 0.55))
            t2 = max(t1 + 25, int(dur * 0.82))
            parts.append(
                f"\\fscx{s0}\\fscy{s0}\\t(0,{t1},\\fscx{sp}\\fscy{sp})"
                f"\\t({t1},{t2},\\fscx96\\fscy96)\\t({t2},{dur},\\fscx100\\fscy100)"
            )
        elif m.enter_type == "hook_slam":
            s0 = max(120, int(round(m.scale_from)))
            parts.append(f"\\fscx{s0}\\fscy{s0}\\t(0,{dur},\\fscx100\\fscy100)")

        if m.blur_in_px > 0:
            b0 = max(1.0, m.blur_in_px * sf)
            parts.append(f"\\blur{b0:.1f}\\t(0,{dur},\\blur0)")

    return "".join(parts)


def _format_words_markup(
    words: list[SubtitleWord],
    active_idx: int | None,
    style: SubtitleStyleConfig,
    seg_id: str,
    sf: float,
    layer_mode: str = "main",
) -> str:
    """Format multi-line word markup for main text, glow layer, extrusion layer, or sticker layer."""
    typo = style.typography
    aw = style.active_word
    out = style.outline

    prim_c = hex_to_ass_color(typo.primary_color, 0)
    spoken_c = hex_to_ass_color(aw.spoken_color, 0)
    active_c = hex_to_ass_color(aw.text_color, 0)
    emph_c = hex_to_ass_color(aw.emphasis_color, 0)
    outline_c = hex_to_ass_color(out.color, opacity_to_ass_alpha(out.opacity))
    pill_c = hex_to_ass_color(aw.pill_bg_color, 0)
    marker_bg_c = hex_to_ass_color(aw.marker_bg_color, 0)
    marker_txt_c = hex_to_ass_color(aw.marker_text_color, 0)
    up_alpha = opacity_to_ass_alpha(aw.upcoming_opacity)
    base_bord = round(out.width * sf, 2) if out.enabled else 0.0

    # Handle pacing.display_mode == "build_up"
    visible_words = words
    if style.pacing.display_mode == "build_up" and active_idx is not None:
        visible_words = words[: active_idx + 1]

    lines = wrap_words_into_lines(visible_words, style.pacing)
    flat_idx = 0
    rendered_lines: list[str] = []

    for line_words in lines:
        tokens: list[str] = []
        for w in line_words:
            idx = flat_idx
            flat_idx += 1
            raw_txt = strip_word_punctuation(w.text) if style.pacing.strip_punctuation else w.text
            disp = escape_ass_text(apply_text_transform(raw_txt, typo.text_transform))
            if not disp:
                continue

            is_cur = active_idx is not None and idx == active_idx
            is_spoken = active_idx is not None and idx < active_idx
            is_upcoming = active_idx is not None and idx > active_idx

            if layer_mode == "glow_active_only":
                if is_cur or w.emphasis or w.highlight:
                    tokens.append(disp)
                else:
                    tokens.append(f"{{\\alpha&HFF&}}{disp}{{\\alpha&H00&}}")
                continue

            if layer_mode in {"extrusion", "sticker", "shadow", "glow_all"}:
                if is_upcoming and aw.enabled and aw.upcoming_opacity < 0.99:
                    tokens.append(f"{{\\alpha&H{up_alpha:02X}&}}{disp}{{\\alpha&H00&}}")
                else:
                    tokens.append(disp)
                continue

            # Main foreground text layer
            tags: list[str] = []
            reset_tags: list[str] = []

            if w.marker:
                pb = max(6.0, round((aw.pill_padding_y + 3.0) * sf, 1))
                tags.append(f"\\bord{pb}\\3c{marker_bg_c}\\c{marker_txt_c}")
                reset_tags.append(f"\\bord{base_bord}\\3c{outline_c}\\c{prim_c}")
            elif w.emphasis:
                es = int(round(aw.emphasis_scale))
                tags.append(f"\\c{emph_c}\\fscx{es}\\fscy{es}")
                reset_tags.append(f"\\c{prim_c}\\fscx100\\fscy100")
            elif aw.enabled and (is_cur or w.highlight):
                ps = int(round(aw.pop_scale))
                if aw.mode == "pill":
                    pb = max(6.0, round((aw.pill_padding_y + 4.0) * sf, 1))
                    tags.append(f"\\bord{pb}\\3c{pill_c}\\c{active_c}")
                    reset_tags.append(f"\\bord{base_bord}\\3c{outline_c}\\c{prim_c}")
                elif aw.mode == "underline":
                    tags.append(f"\\u1\\c{active_c}")
                    reset_tags.append(f"\\u0\\c{prim_c}")
                elif aw.mode == "glow_only":
                    tags.append(f"\\c{active_c}\\blur{max(1.0, style.glow.blur * sf * 0.2):.1f}")
                    reset_tags.append(f"\\c{prim_c}\\blur0")
                else:
                    tags.append(f"\\c{active_c}")
                    reset_tags.append(f"\\c{prim_c}")

                if abs(ps - 100) >= 2:
                    tags.append(f"\\fscx{ps}\\fscy{ps}")
                    reset_tags.append("\\fscx100\\fscy100")
                if aw.jitter_rotation_deg > 0.1 and is_cur:
                    jit = deterministic_jitter_angle(f"{seg_id}:{idx}:{w.text}", aw.jitter_rotation_deg)
                    tags.append(f"\\frz{-jit:.1f}")
                    reset_tags.append(f"\\frz{-typo.rotation:.1f}")
            elif aw.enabled and is_spoken:
                tags.append(f"\\c{spoken_c}")
                reset_tags.append(f"\\c{prim_c}")
            elif aw.enabled and is_upcoming and aw.upcoming_opacity < 0.99:
                tags.append(f"\\1a&H{up_alpha:02X}&\\3a&H{up_alpha:02X}&")
                reset_tags.append(f"\\1a&H00&\\3a&H{opacity_to_ass_alpha(out.opacity):02X}&")

            if tags:
                tokens.append("{" + "".join(tags) + "}" + disp + "{" + "".join(reset_tags) + "}")
            else:
                tokens.append(disp)

        rendered_lines.append(" ".join(tokens))

    return r"\N".join(rendered_lines)


def build_segment_ass_dialogues(
    seg: SubtitleSegment,
    style: SubtitleStyleConfig,
    canvas_w: int,
    canvas_h: int,
    trim_offset: float = 0.0,
) -> list[str]:
    """Build multi-layer ASS Dialogue lines (Extrusion, Glow, Sticker, Shadow, Foreground) for one cue."""
    sf = reference_scale_factor(
        canvas_w, canvas_h, style.layout.reference_width, style.layout.reference_height
    )
    px = int(round(max(0.0, min(1.0, style.layout.pos_x)) * canvas_w))
    py = int(round(max(0.0, min(1.0, style.layout.pos_y)) * canvas_h))

    typo = style.typography
    font_name = (typo.font_family or "DejaVu Sans").replace(",", " ").strip() or "DejaVu Sans"
    font_size = max(12, int(round(typo.font_size * sf)))
    bold_flag = 1 if typo.font_weight >= 600 else 0
    italic_flag = 1 if typo.italic else 0
    under_flag = 1 if typo.underline else 0
    fsp = round(typo.letter_spacing * sf, 2)

    out = style.outline
    base_bord = round(out.width * sf, 2) if out.enabled else 0.0
    prim_c = hex_to_ass_color(typo.primary_color, 0)
    out_c = hex_to_ass_color(out.color, opacity_to_ass_alpha(out.opacity))

    style_override = (
        f"\\fn{font_name}\\fs{font_size}\\b{bold_flag}\\i{italic_flag}\\u{under_flag}"
        f"\\fsp{fsp}\\bord{base_bord}\\1c{prim_c}\\3c{out_c}\\shad0"
    )

    # Prepare words list
    words = [w for w in seg.words if (w.text or "").strip()]
    if not words:
        raw_tokens = (seg.text or "").strip().split()
        if not raw_tokens:
            return []
        dur_s = max(0.08, float(seg.end) - float(seg.start))
        step = dur_s / len(raw_tokens)
        words = [
            SubtitleWord(
                text=tok,
                start=seg.start + i * step,
                end=seg.start + (i + 1) * step,
            )
            for i, tok in enumerate(raw_tokens)
        ]

    # Build active-word slices when active_word or build_up is enabled
    need_slices = (
        len(words) > 1
        and (
            style.active_word.enabled
            or style.pacing.display_mode == "build_up"
            or style.motion.enter_type == "typewriter"
        )
    )

    slices: list[tuple[float, float, int | None]] = []
    seg_s = max(0.0, float(seg.start) - trim_offset)
    seg_e = max(seg_s + 0.08, float(seg.end) - trim_offset)

    if not need_slices:
        slices.append((seg_s, seg_e, 0 if (style.active_word.enabled and len(words) == 1) else None))
    else:
        for idx, cur_w in enumerate(words):
            s0 = seg_s if idx == 0 else max(seg_s, float(cur_w.start) - trim_offset)
            if idx + 1 < len(words):
                s1 = max(s0 + 0.04, float(words[idx + 1].start) - trim_offset)
            else:
                s1 = max(s0 + 0.04, seg_e)
            slices.append((s0, min(s1, seg_e + 0.02), idx))

    dialogues: list[str] = []
    for s_idx, (t0, t1, active_idx) in enumerate(slices):
        ts0, ts1 = format_ass_time(t0), format_ass_time(t1)
        is_first = s_idx == 0
        is_last = s_idx == len(slices) - 1
        m_tags = _motion_tags(style, px, py, sf, is_first, is_last)
        main_markup = _format_words_markup(words, active_idx, style, seg.id, sf, "main")
        if not main_markup:
            continue

        # Layer 0: Independent Soft Drop Shadow
        if style.shadow.enabled and style.shadow.opacity > 0.01:
            sh = style.shadow
            sh_x = int(round(px + sh.offset_x * sf))
            sh_y = int(round(py + sh.offset_y * sf))
            sh_c = hex_to_ass_color(sh.color, 0)
            sh_a = opacity_to_ass_alpha(sh.opacity)
            sh_blur = max(0.5, sh.blur * sf * 0.65)
            sh_m = _motion_tags(style, sh_x, sh_y, sf, is_first, is_last)
            sh_txt = _format_words_markup(words, active_idx, style, seg.id, sf, "shadow")
            dialogues.append(
                f"Dialogue: 0,{ts0},{ts1},Default,,0,0,0,,{{{sh_m}{style_override}"
                f"\\1c{sh_c}\\3c{sh_c}\\1a&H{sh_a:02X}&\\3a&H{sh_a:02X}&\\blur{sh_blur:.1f}}}{sh_txt}"
            )

        # Layer 1: Neon Glow Aura (outer + optional inner core)
        if style.glow.enabled and style.glow.opacity > 0.01:
            gl = style.glow
            gl_c = hex_to_ass_color(gl.color, 0)
            gl_a = opacity_to_ass_alpha(gl.opacity)
            gl_bord = max(1.0, (gl.spread + (out.width if out.enabled else 0.0)) * sf)
            gl_blur = max(1.0, gl.blur * sf * 0.8)
            gl_mode = "glow_active_only" if gl.apply_to == "active_word" else "glow_all"
            gl_txt = _format_words_markup(words, active_idx, style, seg.id, sf, gl_mode)
            dialogues.append(
                f"Dialogue: 1,{ts0},{ts1},Default,,0,0,0,,{{{m_tags}{style_override}"
                f"\\bord{gl_bord:.1f}\\3c{gl_c}\\1a&HFF&\\3a&H{gl_a:02X}&\\blur{gl_blur:.1f}}}{gl_txt}"
            )
            if gl.inner_core:
                core_a = opacity_to_ass_alpha(min(1.0, gl.opacity * 1.15))
                dialogues.append(
                    f"Dialogue: 2,{ts0},{ts1},Default,,0,0,0,,{{{m_tags}{style_override}"
                    f"\\bord{max(1.0, gl_bord * 0.45):.1f}\\3c{gl_c}\\1a&HFF&\\3a&H{core_a:02X}&"
                    f"\\blur{max(1.0, gl_blur * 0.35):.1f}}}{gl_txt}"
                )

        # Layer 3: Sharp Blocky 3D Extrusion steps
        if style.extrusion_3d.enabled and style.extrusion_3d.depth_px >= 1.0:
            ex = style.extrusion_3d
            rad = math.radians(ex.angle_deg)
            steps = max(2, min(10, int(round(ex.depth_px * sf))))
            ex_c = hex_to_ass_color(ex.color, 0)
            ex_txt = _format_words_markup(words, active_idx, style, seg.id, sf, "extrusion")
            for st_i in range(steps, 0, -1):
                ox = int(round(px + math.cos(rad) * st_i))
                oy = int(round(py + math.sin(rad) * st_i))
                ex_m = _motion_tags(style, ox, oy, sf, is_first, is_last)
                dialogues.append(
                    f"Dialogue: 3,{ts0},{ts1},Default,,0,0,0,,{{{ex_m}{style_override}"
                    f"\\1c{ex_c}\\3c{ex_c}}}{ex_txt}"
                )

        # Layer 4: Outer Sticker Cutout Border
        if out.sticker_enabled and out.sticker_width > 0.5:
            st_bord = round((base_bord + out.sticker_width * sf), 2)
            st_c = hex_to_ass_color(out.sticker_color, 0)
            st_txt = _format_words_markup(words, active_idx, style, seg.id, sf, "sticker")
            dialogues.append(
                f"Dialogue: 4,{ts0},{ts1},Default,,0,0,0,,{{{m_tags}{style_override}"
                f"\\bord{st_bord}\\1c{st_c}\\3c{st_c}}}{st_txt}"
            )

        # Layer 5: Main Foreground Text (with optional Backdrop OpaqueBox if backdrop enabled)
        bg_style = "BackdropBox" if style.backdrop.mode != "none" else "Default"
        bg_extra = ""
        if style.backdrop.mode != "none":
            bp_c = hex_to_ass_color(style.backdrop.color, opacity_to_ass_alpha(style.backdrop.opacity))
            bp_pad = max(4.0, round(style.backdrop.padding_y * sf, 1))
            bg_extra = f"\\3c{bp_c}\\4c{bp_c}\\bord{bp_pad}"
            dialogues.append(
                f"Dialogue: 2,{ts0},{ts1},{bg_style},,0,0,0,,{{{m_tags}{style_override}{bg_extra}"
                f"\\1a&HFF&}}{_format_words_markup(words, active_idx, style, seg.id, sf, 'shadow')}"
            )

        dialogues.append(
            f"Dialogue: 5,{ts0},{ts1},Default,,0,0,0,,{{{m_tags}{style_override}}}{main_markup}"
        )

    return dialogues
