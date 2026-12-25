"""Pixel-exact Fixed-Slot Paragraph Layout, Justify spacing & Continuous Word Marker helpers."""

from typing import Any
from .draft_cache import apply_text_transform, strip_word_punctuation, wrap_words_into_lines
from .rgba_primitives import load_font, measure_word_width
from .schemas import SubtitleStyleConfig, SubtitleWord

MAX_JUSTIFY_GAP_MULT = 3.8


def auto_contrast_text_color(bg_hex: str) -> str:
    """Choose crisp dark or white text color based on perceived luminance of a hex marker background."""
    s = (bg_hex or "#FACC15").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return "#09090B"
    try:
        r, g, b = int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)
    except ValueError:
        return "#09090B"
    lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    return "#09090B" if lum > 0.58 else "#FFFFFF"


def resolve_effective_text_align(style: SubtitleStyleConfig) -> str:
    ta = str(getattr(style.typography, "text_align", "auto") or "auto").strip().lower()
    if ta in {"left", "center", "right", "justify", "justify_center"}:
        return ta
    col_align = (int(style.layout.alignment or 2) - 1) % 3
    return "left" if col_align == 0 else ("right" if col_align == 2 else "center")


def _measure_all_words(
    words: list[SubtitleWord],
    style: SubtitleStyleConfig,
    ddraw,
    font,
    font_px: int,
    letter_sp: float,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for idx, w in enumerate(words):
        raw_t = strip_word_punctuation(w.text) if style.pacing.strip_punctuation else w.text
        disp = apply_text_transform(raw_t, style.typography.text_transform)
        if not disp:
            continue
        ww, wh = measure_word_width(ddraw, disp, font, letter_sp)
        items.append({"word": w, "text": disp, "idx": idx, "w": float(ww), "h": float(max(wh, font_px))})
    return items


def wrap_items_by_pixel_width(
    items: list[dict[str, Any]],
    max_box_w: float,
    space_w: float,
    max_lines: int | None = None,
) -> list[list[dict[str, Any]]]:
    """Greedy pixel-width wrapping matching editorial paragraph layout cleanly without horizontal overflow."""
    if not items:
        return []
    lines: list[list[dict[str, Any]]] = []
    cur: list[dict[str, Any]] = []
    cur_w = 0.0

    for it in items:
        add_w = it["w"] + (space_w if cur else 0.0)
        if cur and (cur_w + add_w > max_box_w):
            lines.append(cur)
            cur = [it]
            cur_w = it["w"]
        else:
            cur.append(it)
            cur_w += add_w
    if cur:
        lines.append(cur)
    return lines


def fit_paragraph_font_px(
    words: list[SubtitleWord],
    style: SubtitleStyleConfig,
    ddraw,
    base_font_px: int,
    sf: float,
    canvas_w: int,
    canvas_h: int,
) -> int:
    """
    Auto-fit font size cleanly inside full-display safe area using `base_font_px` as the user's
    upper cap (so dragging Font Size ALWAYS responds live, while long paragraphs auto-shrink cleanly!).
    """
    if not words:
        return base_font_px
    typo = style.typography
    bold = typo.font_weight >= 600
    max_lines = max(1, int(style.pacing.max_lines or 10))
    target_w = max(24.0, float(canvas_w) * (float(typo.max_width_pct or 92) / 100.0))
    margin_y = max(2.0, min(25.0, float(style.layout.safe_margin_y_pct or 6.0)))
    target_h = max(24.0, float(canvas_h) * (1.0 - (2.0 * margin_y / 100.0)))
    letter_sp = float(typo.letter_spacing or 0.0) * sf
    lh_mult = max(0.75, float(typo.line_height or 1.25))

    lo = max(8, int(round(16 * sf)))
    hi = max(lo, int(base_font_px))
    best = lo

    def _fits(px: int) -> bool:
        f = load_font(typo.font_family, px, bold=bold, italic=typo.italic)
        sp_w = max(1.0, px * 0.28 + float(typo.word_spacing or 0.0) * sf)
        items = _measure_all_words(words, style, ddraw, f, px, letter_sp)
        if not items:
            return True
        if any(it["w"] > target_w for it in items):
            return False
        lines = wrap_items_by_pixel_width(items, target_w, sp_w)
        if len(lines) > max_lines:
            return False
        total_h = len(lines) * max(int(round(px * 0.75)), int(round(px * lh_mult)))
        return total_h <= target_h

    if _fits(hi):
        return hi
    for _ in range(10):
        if lo > hi:
            break
        mid = (lo + hi) // 2
        if _fits(mid):
            best = mid
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def compute_cue_layout(
    words: list[SubtitleWord],
    style: SubtitleStyleConfig,
    ddraw,
    font,
    font_px: int,
    letter_sp: float,
    space_w: float,
    line_h: int,
    canvas_w: int,
) -> tuple[list[list[dict[str, Any]]], list[float], float, float, str]:
    """
    Measure and wrap words into lines, returning (measured_lines, line_widths, block_w, block_h, eff_align).
    In paragraph_reveal / justify modes, wraps by max_width_pct pixels across ALL words so layout stays 100% locked.
    """
    eff_align = resolve_effective_text_align(style)
    is_paragraph = style.pacing.display_mode == "paragraph_reveal"
    is_justify = eff_align in {"justify", "justify_center"}
    target_box_w = max(24.0, float(canvas_w) * (float(style.typography.max_width_pct or 82) / 100.0))

    if is_paragraph or is_justify:
        all_items = _measure_all_words(words, style, ddraw, font, font_px, letter_sp)
        if not all_items:
            return [], [], 0.0, 0.0, eff_align
        measured_lines = wrap_items_by_pixel_width(all_items, target_box_w, space_w)
        line_widths = [
            sum(it["w"] for it in row) + space_w * max(0, len(row) - 1)
            for row in measured_lines
        ]
        if is_justify and len(measured_lines) > 1:
            block_w = max(target_box_w, max(line_widths))
        else:
            block_w = max(line_widths)
    else:
        wrapped = wrap_words_into_lines(words, style.pacing)
        if not wrapped:
            return [], [], 0.0, 0.0, eff_align
        measured_lines = []
        line_widths = []
        flat_i = 0
        for lw in wrapped:
            row_items: list[dict[str, Any]] = []
            rw = 0.0
            for j, w in enumerate(lw):
                raw_t = strip_word_punctuation(w.text) if style.pacing.strip_punctuation else w.text
                disp = apply_text_transform(raw_t, style.typography.text_transform)
                if not disp:
                    continue
                ww, wh = measure_word_width(ddraw, disp, font, letter_sp)
                row_items.append({"word": w, "text": disp, "idx": flat_i, "w": float(ww), "h": float(max(wh, font_px))})
                rw += ww + (space_w if j > 0 else 0.0)
                flat_i += 1
            if row_items:
                measured_lines.append(row_items)
                line_widths.append(rw)
        if not measured_lines:
            return [], [], 0.0, 0.0, eff_align
        block_w = max(line_widths)

    block_h = float(len(measured_lines) * line_h)
    return measured_lines, line_widths, block_w, block_h, eff_align


def position_word_boxes(
    measured_lines: list[list[dict[str, Any]]],
    line_widths: list[float],
    block_w: float,
    eff_align: str,
    pad_margin: float,
    origin_y: float,
    line_h: float,
    font_px: int,
    space_w: float,
) -> tuple[list[dict[str, Any]], list[tuple[float, float, float, float]]]:
    """Place every word at its exact (x, y) coordinate, applying true Justify spacing on non-final lines."""
    word_boxes: list[dict[str, Any]] = []
    line_boxes: list[tuple[float, float, float, float]] = []
    num_lines = len(measured_lines)

    for r_idx, row_items in enumerate(measured_lines):
        rw = line_widths[r_idx]
        is_last = r_idx == num_lines - 1
        word_gap = space_w
        drawn_w = rw

        if eff_align in {"justify", "justify_center"} and (not is_last) and len(row_items) > 1:
            extra = max(0.0, block_w - rw)
            cand_gap = space_w + extra / (len(row_items) - 1)
            if cand_gap <= space_w * MAX_JUSTIFY_GAP_MULT:
                word_gap = cand_gap
                drawn_w = block_w
            sx = float(pad_margin)
        elif eff_align in {"left", "justify"}:
            # Left align & editorial justify (both single-word non-last lines AND final line stay flush left!)
            sx = float(pad_margin)
        elif eff_align == "right":
            sx = float(pad_margin + block_w - rw)
        else:
            # center or justify_center last/single-word line
            sx = float(pad_margin + (block_w - rw) * 0.5)

        sy = float(origin_y + r_idx * line_h)
        line_boxes.append((sx, sy, sx + drawn_w, sy + font_px * 1.08))
        cx = sx
        for item in row_items:
            word_boxes.append({**item, "x": cx, "y": sy, "row": r_idx})
            cx += item["w"] + word_gap

    return word_boxes, line_boxes


def build_marker_runs(
    visible_word_boxes: list[dict[str, Any]],
    default_bg: str,
) -> list[dict[str, Any]]:
    """Merge consecutive marked words on the same line sharing (color, style) into seamless phrase highlights."""
    runs: list[dict[str, Any]] = []
    for wb in visible_word_boxes:
        w = wb["word"]
        if not w.marker:
            continue
        m_style = str(getattr(w, "marker_style", "") or "box").strip().lower()
        if m_style == "text":
            continue
        m_color = str(getattr(w, "marker_color", "") or default_bg or "#EF4444").strip()
        if (
            runs
            and runs[-1]["row"] == wb["row"]
            and runs[-1]["color"] == m_color
            and runs[-1]["style"] == m_style
            and runs[-1]["last_idx"] + 1 == wb["idx"]
        ):
            runs[-1]["x1"] = max(runs[-1]["x1"], wb["x"] + wb["w"])
            runs[-1]["last_idx"] = wb["idx"]
            runs[-1]["opacity"] = max(runs[-1]["opacity"], wb.get("reveal_op", 1.0))
        else:
            runs.append({
                "row": wb["row"],
                "color": m_color,
                "style": m_style,
                "x0": wb["x"],
                "y0": wb["y"],
                "x1": wb["x"] + wb["w"],
                "last_idx": wb["idx"],
                "opacity": wb.get("reveal_op", 1.0),
            })
    return runs
