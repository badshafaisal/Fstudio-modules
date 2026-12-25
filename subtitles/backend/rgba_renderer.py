import math
from typing import Any, Callable, Iterator
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from .draft_cache import (
    apply_text_transform,
    detect_cue_emoji,
    filter_active_segments,
    resolve_effective_cue_style,
    strip_word_punctuation,
    wrap_words_into_lines,
)
from .effect_plugins import run_rgba_effects
from .motion_math import (
    clamp01,
    deterministic_jitter_angle,
    eval_cue_motion,
    interpolate_rect,
    reference_scale_factor,
)
from .paragraph_layout import (
    auto_contrast_text_color,
    build_marker_runs,
    compute_cue_layout,
    fit_paragraph_font_px,
    position_word_boxes,
)
from .rgba_primitives import (
    apply_alpha_scale,
    apply_rgb_glitch,
    draw_spaced_text,
    hex_to_rgba,
    load_emoji_font,
    load_font,
    make_linear_gradient,
    pillow_supports_raqm,
    render_backdrop_layer,
    tint_from_alpha,
)
from .schemas import SubtitleDraft, SubtitleSegment, SubtitleStyleConfig, SubtitleWord

__all__ = ["iter_rgba_frames", "pillow_supports_raqm"]


def _render_cue_patch(
    seg: SubtitleSegment,
    style: SubtitleStyleConfig,
    t_orig: float,
    canvas_w: int,
    canvas_h: int,
) -> tuple[Image.Image, int, int] | None:
    """Render one cue at timestamp t_orig into a tight Straight-Alpha RGBA patch + (dest_x, dest_y)."""
    sf = reference_scale_factor(
        canvas_w, canvas_h, style.layout.reference_width, style.layout.reference_height
    )
    elapsed_ms = max(0.0, (t_orig - float(seg.start)) * 1000.0)
    remaining_ms = max(0.0, (float(seg.end) - t_orig) * 1000.0)
    mot = eval_cue_motion(elapsed_ms, remaining_ms, style.motion, scale_factor=sf)
    if mot["opacity"] <= 0.01:
        return None

    typo, aw, out = style.typography, style.active_word, style.outline
    ex, sh, gl, bp, dec = style.extrusion_3d, style.shadow, style.glow, style.backdrop, style.decorations

    font_px = max(12, int(round(typo.font_size * sf)))
    bold = typo.font_weight >= 600
    font = load_font(typo.font_family, font_px, bold=bold, italic=typo.italic)
    letter_sp = typo.letter_spacing * sf
    space_w = max(2.0, font_px * 0.28 + typo.word_spacing * sf)
    line_h = max(int(round(font_px * 0.75)), int(round(font_px * typo.line_height)))

    words = [w for w in seg.words if (w.text or "").strip()]
    if not words:
        toks = (seg.text or "").strip().split()
        if not toks:
            return None
        step = max(0.08, float(seg.end) - float(seg.start)) / len(toks)
        words = [SubtitleWord(text=tk, start=seg.start + i * step, end=seg.start + (i + 1) * step) for i, tk in enumerate(toks)]

    active_idx: int | None = None
    prev_idx: int | None = None
    word_progress = 1.0
    is_para = style.pacing.display_mode == "paragraph_reveal"
    is_wbw = style.pacing.display_mode == "word_by_word"
    is_bu = style.pacing.display_mode == "build_up" or style.motion.enter_type == "typewriter"
    if aw.enabled or is_bu or is_para or is_wbw:
        for i, w in enumerate(words):
            if t_orig >= float(w.start) - 0.015:
                active_idx = i
                prev_idx = i - 1 if i > 0 else None
                word_progress = clamp01((t_orig - float(w.start)) / max(0.04, float(w.end) - float(w.start)))

    cur_pos = active_idx if active_idx is not None else 0
    if is_wbw:
        layout_words = [words[min(cur_pos, len(words) - 1)]]
        active_idx = 0
        prev_idx = None
    elif is_bu and not is_para:
        layout_words = words[: cur_pos + 1]
    else:
        # In chunk AND paragraph_reveal, measure ALL words first so justified slots stay 100% locked!
        layout_words = words

    ddraw = ImageDraw.Draw(Image.new("RGBA", (8, 8), (0, 0, 0, 0)))
    if is_para and bool(getattr(style.pacing, "auto_fit_frame", False)):
        font_px = fit_paragraph_font_px(layout_words, style, ddraw, font_px, sf, canvas_w, canvas_h)
        font = load_font(typo.font_family, font_px, bold=bold, italic=typo.italic)
        space_w = max(2.0, font_px * 0.28 + typo.word_spacing * sf)
        line_h = max(int(round(font_px * 0.75)), int(round(font_px * typo.line_height)))

    measured_lines, line_widths, block_w, block_h, eff_align = compute_cue_layout(
        layout_words, style, ddraw, font, font_px, letter_sp, space_w, line_h, canvas_w
    )
    if not measured_lines:
        return None

    pad_margin = int(round(max(
        48.0,
        (bp.padding_x + bp.padding_y + gl.blur * 2.2 + gl.spread + sh.blur * 2.0
         + abs(sh.offset_x) + abs(sh.offset_y) + ex.depth_px + out.sticker_width + out.width + 24.0) * sf,
    )))
    emoji_char = seg.emoji or (detect_cue_emoji(seg.text) if dec.emoji_enabled else "")
    has_emoji = bool(dec.emoji_enabled and emoji_char)
    extra_top = int(round(font_px * dec.emoji_scale * 1.15)) if (has_emoji and dec.emoji_position in {"top", "floating"}) else 0

    patch_w = max(64, int(math.ceil(block_w)) + pad_margin * 2)
    patch_h = max(64, int(math.ceil(block_h)) + pad_margin * 2 + extra_top)
    origin_y = pad_margin + extra_top

    col_align = (style.layout.alignment - 1) % 3
    word_boxes, line_boxes = position_word_boxes(
        measured_lines, line_widths, block_w, eff_align, pad_margin, origin_y, line_h, font_px, space_w
    )

    reveal_mode = str(getattr(style.pacing, "word_reveal_mode", "fade_in") or "fade_in")
    reveal_ms = max(30.0, float(getattr(style.pacing, "word_reveal_ms", 110) or 110))
    drawn_boxes: list[dict[str, Any]] = []
    for wb in word_boxes:
        idx = wb["idx"]
        w = wb["word"]
        reveal_op = 1.0
        reveal_scale = 1.0
        if is_para:
            if active_idx is None or idx > active_idx:
                if reveal_mode == "ghost_preview":
                    reveal_op = clamp01(float(aw.upcoming_opacity or 0.22))
                else:
                    continue
            else:
                since_ms = max(0.0, (t_orig - float(w.start)) * 1000.0)
                rt = clamp01(since_ms / reveal_ms) if reveal_mode != "instant" else 1.0
                if reveal_mode == "fade_in":
                    reveal_op = rt
                elif reveal_mode == "pop_in":
                    reveal_op = rt
                    reveal_scale = 0.86 + 0.14 * (1.0 - (1.0 - rt) ** 3)
                elif reveal_mode == "ghost_preview":
                    base_g = clamp01(float(aw.upcoming_opacity or 0.22))
                    reveal_op = base_g + (1.0 - base_g) * rt
        drawn_boxes.append({**wb, "reveal_op": reveal_op, "reveal_scale": reveal_scale})

    patch = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
    hook_ctx = {
        "seg": seg,
        "style": style,
        "t_orig": t_orig,
        "elapsed_ms": elapsed_ms,
        "remaining_ms": remaining_ms,
        "sf": sf,
        "font_px": font_px,
        "line_boxes": line_boxes,
        "word_boxes": word_boxes,
        "mot": mot,
    }
    patch = run_rgba_effects("before_backdrop", patch, hook_ctx)

    # 1. Backdrop (box / pill / frosted / neumorph)
    if bp.mode != "none" and bp.opacity > 0.01:
        patch = Image.alpha_composite(
            patch, render_backdrop_layer((patch_w, patch_h), bp, line_boxes, word_boxes, font_px, sf)
        )
    patch = run_rgba_effects("after_backdrop", patch, hook_ctx)

    # 2. Smooth Sliding Active Pill + Individual Marker Boxes
    if aw.enabled and aw.mode == "pill" and active_idx is not None and active_idx < len(word_boxes):
        cb = word_boxes[active_idx]
        ppx, ppy = aw.pill_padding_x * sf, aw.pill_padding_y * sf
        cur_rect = (cb["x"] - ppx, cb["y"] - ppy, cb["x"] + cb["w"] + ppx, cb["y"] + font_px * 1.08 + ppy)
        if aw.pill_sliding and prev_idx is not None and 0 <= prev_idx < len(word_boxes):
            pb = word_boxes[prev_idx]
            prev_rect = (pb["x"] - ppx, pb["y"] - ppy, pb["x"] + pb["w"] + ppx, pb["y"] + font_px * 1.08 + ppy)
            glide_ms = min(115.0, max(45.0, (float(cb["word"].end) - float(cb["word"].start)) * 450.0))
            glide_t = clamp01(((t_orig - float(cb["word"].start)) * 1000.0) / glide_ms)
            draw_rect = interpolate_rect(prev_rect, cur_rect, glide_t, style.motion.easing)
        else:
            draw_rect = cur_rect
        pl = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
        ImageDraw.Draw(pl).rounded_rectangle(draw_rect, radius=int(round(aw.pill_radius * sf)), fill=hex_to_rgba(aw.pill_bg_color, 1.0))
        patch = Image.alpha_composite(patch, pl)

    # 2b. Per-Word & Continuous Phrase Custom Markers (box | brush | underline)
    for run in build_marker_runs(drawn_boxes, aw.marker_bg_color):
        ppx, ppy = aw.pill_padding_x * sf * 0.65, aw.pill_padding_y * sf * 0.65
        ml = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
        md = ImageDraw.Draw(ml)
        rop = clamp01(run["opacity"])
        if run["style"] == "underline":
            uh = max(4, int(round(font_px * 0.16)))
            uy = int(round(run["y0"] + font_px * 0.96))
            md.rounded_rectangle(
                (run["x0"] - ppx * 0.3, uy, run["x1"] + ppx * 0.3, uy + uh),
                radius=max(2, uh // 2),
                fill=hex_to_rgba(run["color"], 0.92 * rop),
            )
        elif run["style"] == "brush":
            by0 = run["y0"] + font_px * 0.18
            by1 = run["y0"] + font_px * 1.08
            poly = [
                (run["x0"] - ppx * 0.8, by0 + 2 * sf),
                (run["x1"] + ppx * 0.9, by0 - 2 * sf),
                (run["x1"] + ppx * 0.6, by1),
                (run["x0"] - ppx * 1.1, by1 + 2 * sf),
            ]
            md.polygon(poly, fill=hex_to_rgba(run["color"], 0.82 * rop))
        else:
            md.rounded_rectangle(
                (run["x0"] - ppx, run["y0"] - ppy, run["x1"] + ppx, run["y0"] + font_px * 1.08 + ppy),
                radius=int(round(aw.pill_radius * sf)),
                fill=hex_to_rgba(run["color"], rop),
            )
        patch = Image.alpha_composite(patch, ml)

    # 3. Foreground Words + Masks
    fg_layer = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
    all_alpha = Image.new("L", (patch_w, patch_h), 0)
    active_alpha = Image.new("L", (patch_w, patch_h), 0)
    stroke_w = max(0, int(round(out.width * sf))) if out.enabled else 0
    sticker_w = max(0, int(round(out.sticker_width * sf))) if out.sticker_enabled else 0
    out_rgba, sticker_rgba = hex_to_rgba(out.color, out.opacity), hex_to_rgba(out.sticker_color, 1.0)

    for wb in drawn_boxes:
        w, idx, disp = wb["word"], wb["idx"], wb["text"]
        is_cur = active_idx is not None and idx == active_idx
        is_spoken = active_idx is not None and idx < active_idx
        is_upcoming = active_idx is not None and idx > active_idx

        base_op = aw.upcoming_opacity if (aw.enabled and is_upcoming and not is_para) else 1.0
        w_op = clamp01(base_op * float(wb.get("reveal_op", 1.0)))
        if w_op <= 0.01:
            continue
        base_scale = (float(aw.emphasis_scale) / 100.0) if w.emphasis else ((float(aw.pop_scale) / 100.0) if (aw.enabled and (is_cur or w.highlight)) else 1.0)
        w_scale = base_scale * float(wb.get("reveal_scale", 1.0))
        w_dy = float(aw.y_offset_px) * sf if (aw.enabled and (is_cur or w.highlight)) else 0.0
        w_rot = deterministic_jitter_angle(f"{seg.id}:{idx}:{w.text}", aw.jitter_rotation_deg) if (aw.enabled and is_cur and aw.jitter_rotation_deg > 0.1) else 0.0

        w_pad = max(20, int(round((stroke_w + sticker_w + 18) * 1.4)))
        mw = max(16, int(math.ceil(wb["w"] * max(1.0, w_scale))) + w_pad * 2)
        mh = max(16, int(math.ceil(font_px * 1.35 * max(1.0, w_scale))) + w_pad * 2)
        wf = load_font(typo.font_family, max(10, int(round(font_px * w_scale))), bold=bold, italic=typo.italic)
        w_img = Image.new("RGBA", (mw, mh), (0, 0, 0, 0))
        wd = ImageDraw.Draw(w_img)

        m_style = str(getattr(w, "marker_style", "") or "box").strip().lower()
        m_color = str(getattr(w, "marker_color", "") or aw.marker_bg_color or "#EF4444").strip()
        m_text_col = str(getattr(w, "marker_text_color", "") or "").strip()

        use_grad = typo.fill_mode == "gradient" and not w.marker and not w.emphasis and not (aw.enabled and is_cur and aw.mode in {"color", "pill"})
        if w.marker:
            if m_style == "text":
                fill_col = hex_to_rgba(m_color, w_op)
            elif m_style == "underline":
                fill_col = hex_to_rgba(m_text_col or typo.primary_color, w_op)
            else:
                resolved_mt = m_text_col or (auto_contrast_text_color(m_color) if getattr(w, "marker_color", "") else aw.marker_text_color)
                fill_col = hex_to_rgba(resolved_mt, w_op)
        elif w.emphasis:
            fill_col = hex_to_rgba(aw.emphasis_color, w_op)
        elif aw.enabled and (is_cur or w.highlight) and aw.mode in {"color", "pill", "underline", "glow_only"}:
            fill_col = hex_to_rgba(aw.text_color, w_op)
        elif aw.enabled and is_spoken:
            fill_col = hex_to_rgba(aw.spoken_color, w_op)
        else:
            fill_col = hex_to_rgba(typo.primary_color, w_op)

        if sticker_w > 0:
            draw_spaced_text(wd, (w_pad, w_pad), disp, wf, sticker_rgba, letter_sp * w_scale, stroke_w + sticker_w, sticker_rgba)

        if use_grad:
            if stroke_w > 0:
                draw_spaced_text(wd, (w_pad, w_pad), disp, wf, out_rgba, letter_sp * w_scale, stroke_w, out_rgba)
            gm = Image.new("L", (mw, mh), 0)
            draw_spaced_text(ImageDraw.Draw(gm), (w_pad, w_pad), disp, wf, 255, letter_sp * w_scale)
            gt = apply_alpha_scale(make_linear_gradient(mw, mh, typo.gradient_colors, typo.gradient_angle), w_op)
            gt.putalpha(Image.fromarray(np.minimum(np.array(gm), np.array(gt.split()[3])), mode="L"))
            w_img = Image.alpha_composite(w_img, gt)
        else:
            draw_spaced_text(wd, (w_pad, w_pad), disp, wf, fill_col, letter_sp * w_scale, stroke_w, out_rgba if stroke_w > 0 else None)

        if aw.enabled and aw.mode == "karaoke_fill" and is_cur and word_progress > 0.01:
            km = Image.new("L", (mw, mh), 0)
            draw_spaced_text(ImageDraw.Draw(km), (w_pad, w_pad), disp, wf, 255, letter_sp * w_scale)
            ka = np.array(km, dtype=np.uint8)
            ka[:, max(0, min(mw, int(round(w_pad + wb["w"] * w_scale * word_progress)))):] = 0
            w_img = Image.alpha_composite(w_img, tint_from_alpha(Image.fromarray(ka, mode="L"), aw.text_color, 1.0))

        if (aw.enabled and aw.mode == "underline" and is_cur) or typo.underline:
            ul_h = max(2, int(round(font_px * 0.08)))
            ul_y = int(round(w_pad + font_px * w_scale * 1.05))
            ImageDraw.Draw(w_img).rounded_rectangle(
                (w_pad, ul_y, int(round(w_pad + wb["w"] * w_scale)), ul_y + ul_h),
                radius=max(1, ul_h // 2),
                fill=hex_to_rgba(aw.text_color if is_cur else typo.primary_color, w_op),
            )

        if abs(w_rot) > 0.1:
            w_img = w_img.rotate(-w_rot, resample=Image.Resampling.BICUBIC, expand=False)

        px_dest = int(round(wb["x"] - w_pad - (wb["w"] * (w_scale - 1.0)) * 0.5))
        py_dest = int(round(wb["y"] - w_pad + w_dy - (font_px * (w_scale - 1.0)) * 0.5))
        fg_layer.alpha_composite(w_img, (px_dest, py_dest))
        wa = w_img.split()[3]
        all_alpha.paste(wa, (px_dest, py_dest), wa)
        if is_cur or w.emphasis or w.highlight:
            active_alpha.paste(wa, (px_dest, py_dest), wa)

    # 4. Shadow, Glow, 3D Extrusion behind Foreground
    if sh.enabled and sh.opacity > 0.01:
        si = tint_from_alpha(all_alpha, sh.color, sh.opacity)
        if sh.blur > 0.3:
            si = si.filter(ImageFilter.GaussianBlur(max(0.5, sh.blur * sf * 0.6)))
        sc = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
        sc.alpha_composite(si, (int(round(sh.offset_x * sf)), int(round(sh.offset_y * sf))))
        patch = Image.alpha_composite(patch, sc)

    if gl.enabled and gl.opacity > 0.01:
        sm = active_alpha if gl.apply_to == "active_word" else all_alpha
        if gl.spread > 0.5:
            sm = sm.filter(ImageFilter.MaxFilter(min(15, max(3, int(round(gl.spread * sf)) * 2 + 1))))
        go = clamp01(gl.opacity * mot["glow_mult"])
        gi = tint_from_alpha(sm, gl.color, go)
        if gl.blur > 0.5:
            gi = gi.filter(ImageFilter.GaussianBlur(max(1.0, gl.blur * sf * 0.75)))
        patch = Image.alpha_composite(patch, gi)
        if gl.inner_core:
            core = tint_from_alpha(sm, gl.color, min(1.0, go * 1.15)).filter(ImageFilter.GaussianBlur(max(1.0, gl.blur * sf * 0.28)))
            patch = Image.alpha_composite(patch, core)

    if ex.enabled and ex.depth_px >= 1.0:
        rad, steps = math.radians(ex.angle_deg), max(1, min(20, int(round(ex.depth_px * sf))))
        stamp = tint_from_alpha(all_alpha, ex.color, 1.0)
        el = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
        for st_i in range(steps, 0, -1):
            el.alpha_composite(stamp, (int(round(math.cos(rad) * st_i)), int(round(math.sin(rad) * st_i))))
        patch = Image.alpha_composite(patch, el)

    patch = run_rgba_effects("before_text", patch, hook_ctx)
    patch = Image.alpha_composite(patch, fg_layer)
    patch = run_rgba_effects("after_text", patch, hook_ctx)

    # 5. Optional Emoji Decoration Overlay
    if has_emoji:
        em_bounce = (1.0 + 0.14 * math.sin(min(math.pi, elapsed_ms / 180.0 * math.pi))) if dec.emoji_bounce else 1.0
        em_px = max(16, int(round(font_px * dec.emoji_scale * em_bounce)))
        efont = load_emoji_font(em_px)
        em_layer = Image.new("RGBA", (patch_w, patch_h), (0, 0, 0, 0))
        em_x = int(round(patch_w * 0.5 - em_px * 0.5))
        em_y = max(4, origin_y - int(round(em_px * 1.12)))
        try:
            ImageDraw.Draw(em_layer).text((em_x, em_y), emoji_char, font=efont, embedded_color=True, fill=(255, 255, 255, 255))
        except Exception:
            ImageDraw.Draw(em_layer).text((em_x, em_y), emoji_char, font=efont, fill=(255, 255, 255, 255))
        patch = Image.alpha_composite(patch, em_layer)

    # 6. Motion Post-Pass (Scale, Rotate, Blur-In, RGB Glitch, Opacity)
    total_rot = typo.rotation + mot["rot_deg"]
    if abs(mot["scale"] - 1.0) > 0.005:
        patch = patch.resize((max(4, int(round(patch.width * mot["scale"]))), max(4, int(round(patch.height * mot["scale"])))), resample=Image.Resampling.BICUBIC)
    if abs(total_rot) > 0.1:
        patch = patch.rotate(-total_rot, resample=Image.Resampling.BICUBIC, expand=True)
    if mot["blur_px"] > 0.4:
        patch = patch.filter(ImageFilter.GaussianBlur(mot["blur_px"]))
    if mot["glitch_px"] > 0.5:
        patch = apply_rgb_glitch(patch, mot["glitch_px"])
    if mot["opacity"] < 0.995:
        patch = apply_alpha_scale(patch, mot["opacity"])
    patch = run_rgba_effects("post_motion", patch, hook_ctx)

    ax = int(round(clamp01(style.layout.pos_x) * canvas_w + mot["dx"]))
    ay = int(round(clamp01(style.layout.pos_y) * canvas_h + mot["dy"]))
    row_align = (style.layout.alignment - 1) // 3
    dest_x = ax - int(round(pad_margin * mot["scale"])) if col_align == 0 else (ax - patch.width + int(round(pad_margin * mot["scale"])) if col_align == 2 else ax - patch.width // 2)
    dest_y = ay - patch.height + int(round(pad_margin * mot["scale"])) if row_align == 0 else (ay - int(round(pad_margin * mot["scale"])) if row_align == 2 else ay - patch.height // 2)
    return patch, dest_x, dest_y


def iter_rgba_frames(
    draft: SubtitleDraft,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
    on_progress: Callable[[float], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> Iterator[bytes]:
    """Yield exact Straight-Alpha raw RGBA frames with static-frame byte caching for FFmpeg stdin pipe."""
    active_segs, trim_offset, out_duration = filter_active_segments(draft)
    w, h = int(draft.canvas_width), int(draft.canvas_height)
    fps = max(15, int(draft.fps or 30))
    total_frames = max(1, int(math.ceil(out_duration * fps)))
    resolved_styles = {seg.id: resolve_effective_cue_style(draft.style, seg, presets_by_id) for seg in active_segs}
    empty_bytes = bytes(w * h * 4)
    last_key: str | None = None
    last_bytes: bytes = empty_bytes

    for f_idx in range(total_frames):
        if is_cancelled and is_cancelled():
            raise RuntimeError("Alpha .mov render cancelled by user.")
        t_orig = trim_offset + (f_idx / float(fps))
        visible = [s for s in active_segs if float(s.start) <= t_orig <= float(s.end)]

        if not visible:
            yield empty_bytes
        else:
            key_parts: list[str] = []
            for s in visible:
                st = resolved_styles[s.id]
                el_ms, rem_ms = (t_orig - float(s.start)) * 1000.0, (float(s.end) - t_orig) * 1000.0
                wi = max((i for i, wd in enumerate(s.words) if t_orig >= float(wd.start) - 0.015), default=-1)
                para_anim = False
                if st.pacing.display_mode == "paragraph_reveal" and wi >= 0 and getattr(st.pacing, "word_reveal_mode", "fade_in") != "instant":
                    w_since = (t_orig - float(s.words[wi].start)) * 1000.0
                    para_anim = -20.0 <= w_since <= float(getattr(st.pacing, "word_reveal_ms", 110) or 110) + 35.0
                animating = (
                    el_ms <= max(st.motion.duration_ms, st.motion.fade_in_ms) + 40
                    or rem_ms <= max(st.motion.fade_out_ms, 100) + 40
                    or st.motion.ambient_effect != "none"
                    or para_anim
                    or (st.active_word.enabled and st.active_word.mode in {"pill", "karaoke_fill"} and (st.active_word.pill_sliding or st.active_word.mode == "karaoke_fill"))
                )
                if animating:
                    key_parts.append(f"{s.id}:f{f_idx}")
                else:
                    key_parts.append(f"{s.id}:w{wi}")
            ckey = "|".join(key_parts)
            if ckey == last_key:
                yield last_bytes
            else:
                frame = Image.new("RGBA", (w, h), (0, 0, 0, 0))
                for s in visible:
                    res = _render_cue_patch(s, resolved_styles[s.id], t_orig, w, h)
                    if res is None:
                        continue
                    patch, dx, dy = res
                    sx0, sy0, dx0, dy0 = max(0, -dx), max(0, -dy), max(0, dx), max(0, dy)
                    cw, ch = min(patch.width - sx0, w - dx0), min(patch.height - sy0, h - dy0)
                    if cw > 0 and ch > 0:
                        frame.alpha_composite(patch.crop((sx0, sy0, sx0 + cw, sy0 + ch)), (dx0, dy0))
                last_bytes, last_key = frame.tobytes(), ckey
                yield last_bytes

        if on_progress and (f_idx % max(1, fps // 2) == 0 or f_idx == total_frames - 1):
            on_progress(round(min(99.0, (f_idx + 1) / total_frames * 100.0), 1))
