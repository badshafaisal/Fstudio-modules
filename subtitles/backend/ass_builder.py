from .ass_effects import build_segment_ass_dialogues, hex_to_ass_color
from .draft_cache import filter_active_segments, resolve_effective_cue_style
from .schemas import SubtitleDraft, SubtitleStyleConfig


def _format_srt_time(seconds: float) -> str:
    total_ms = max(0, int(round(max(0.0, seconds) * 1000.0)))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def build_srt(draft: SubtitleDraft) -> str:
    """
    Generate clean, UTF-8 standard SubRip (.srt) honoring per-cue enabled flags,
    selective render_ranges, and trimmed_slice timeline offset.
    """
    active_segs, trim_offset, _ = filter_active_segments(draft)
    blocks: list[str] = []
    idx = 0
    for seg in active_segs:
        text = (seg.text or "").strip()
        if not text and seg.words:
            text = " ".join(w.text.strip() for w in seg.words if w.text.strip())
        if not text:
            continue
        start = max(0.0, float(seg.start) - trim_offset)
        end = max(start + 0.08, float(seg.end) - trim_offset)
        idx += 1
        blocks.append(f"{idx}\n{_format_srt_time(start)} --> {_format_srt_time(end)}\n{text}\n")
    return "\n".join(blocks).strip() + ("\n" if blocks else "")


def build_ass(
    draft: SubtitleDraft,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
) -> str:
    """
    Convert normalized v3 JSON draft (with per-cue overrides, hooks, and selective ranges)
    into full-range RGB libass-ready .ass script.
    """
    w = int(draft.canvas_width)
    h = int(draft.canvas_height)
    st = draft.style
    font_name = (st.typography.font_family or "DejaVu Sans").replace(",", " ").strip() or "DejaVu Sans"
    primary = hex_to_ass_color(st.typography.primary_color, 0)
    secondary = hex_to_ass_color(st.active_word.text_color, 0)
    outline = hex_to_ass_color(st.outline.color, 0)
    shadow = hex_to_ass_color("#000000", 120)
    box_bg = hex_to_ass_color(st.backdrop.color, 55)

    header = [
        "[Script Info]",
        "Title: Fstudio Subtitle Studio v3",
        "ScriptType: v4.00+",
        f"PlayResX: {w}",
        f"PlayResY: {h}",
        "WrapStyle: 2",
        "ScaledBorderAndShadow: yes",
        "YCbCr Matrix: None",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Default,{font_name},{st.typography.font_size},{primary},{secondary},{outline},{shadow},"
        f"-1,0,0,0,100,100,0,0,1,{st.outline.width:.1f},0,{st.layout.alignment},40,40,36,1",
        f"Style: BackdropBox,{font_name},{st.typography.font_size},{primary},{secondary},{box_bg},{box_bg},"
        f"-1,0,0,0,100,100,0,0,3,14,0,{st.layout.alignment},40,40,36,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    active_segs, trim_offset, _ = filter_active_segments(draft)
    events: list[str] = []
    for seg in active_segs:
        eff_style = resolve_effective_cue_style(draft.style, seg, presets_by_id)
        events.extend(build_segment_ass_dialogues(seg, eff_style, w, h, trim_offset=trim_offset))

    return "\n".join(header + events) + "\n"
