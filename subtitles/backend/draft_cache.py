import json
from pathlib import Path
import re
from typing import Any
from fastapi import HTTPException
from backend.app.core.path_guard import resolve_safe_path, safe_write_text, to_project_rel
from .preset_defaults import EMOJI_KEYWORDS
from .schemas import (
    PacingConfig,
    RenderRange,
    SubtitleDraft,
    SubtitleSegment,
    SubtitleStyleConfig,
    SubtitleWord,
)

DRAFT_SUFFIX = ".subdraft.json"
_STRIP_PUNCT_RE = re.compile(r"[,.;:।]+")
_WORD_KEY_RE = re.compile(r"[^a-z0-9]+")


def strip_word_punctuation(text: str) -> str:
    cleaned = _STRIP_PUNCT_RE.sub("", text or "").strip()
    return cleaned if cleaned else (text or "").strip()


def apply_text_transform(text: str, transform: str) -> str:
    if transform == "uppercase":
        return text.upper()
    if transform == "lowercase":
        return text.lower()
    if transform == "title":
        return text.title()
    return text


def detect_cue_emoji(text: str) -> str:
    """Match the first high-signal keyword in a cue to an emoji from the curated map."""
    for token in (text or "").split():
        key = _WORD_KEY_RE.sub("", token.lower())
        if key in EMOJI_KEYWORDS:
            return EMOJI_KEYWORDS[key]
        if key.endswith("s") and key[:-1] in EMOJI_KEYWORDS:
            return EMOJI_KEYWORDS[key[:-1]]
    return ""


def wrap_words_into_lines(
    words: list[SubtitleWord],
    pacing: PacingConfig,
) -> list[list[SubtitleWord]]:
    """Split cue words into balanced display lines obeying max_words_per_line and max_lines."""
    if not words:
        return []
    per_line = max(1, int(pacing.max_words_per_line or 4))
    max_lines = max(1, int(pacing.max_lines or 2))
    if pacing.display_mode == "word_by_word":
        return [[words[0]]]

    lines: list[list[SubtitleWord]] = []
    cur: list[SubtitleWord] = []
    for w in words:
        if len(cur) >= per_line and len(lines) + 1 < max_lines:
            lines.append(cur)
            cur = []
        cur.append(w)
    if cur:
        lines.append(cur)
    return lines


def group_words_into_segments(
    raw_segments: list[dict[str, Any]],
    max_words_per_cue: int = 5,
    pacing: PacingConfig | None = None,
    auto_emoji: bool = False,
    max_cue_duration: float = 4.2,
    max_pause_gap: float = 0.65,
) -> list[SubtitleSegment]:
    """
    Convert word-timestamped Whisper segments into readable v3 cues.
    - Standard Mode (max_words_per_cue <= 10): strictly honors 1..10 words/cue (NEVER overridden by paragraph defaults!).
    - Full-Screen Paragraph Mode (max_words_per_cue >= 16): groups full multi-sentence paragraphs.
    """
    cfg = pacing or PacingConfig()
    req_words = int(max_words_per_cue or 0)
    is_paragraph = req_words >= 16
    if req_words == 1 or (not is_paragraph and cfg.display_mode == "word_by_word"):
        word_cap = 1
    elif is_paragraph:
        word_cap = max(16, min(100, req_words))
        max_cue_duration = max(max_cue_duration, 24.0)
        max_pause_gap = max(max_pause_gap, 1.45)
    else:
        word_cap = max(1, min(12, req_words if req_words > 0 else max(1, cfg.max_words_per_line * cfg.max_lines)))

    cues: list[SubtitleSegment] = []
    cue_idx = 0

    def _emit_cue(buf_words: list[SubtitleWord]) -> None:
        nonlocal cue_idx
        if not buf_words:
            return
        cue_idx += 1
        c_start = buf_words[0].start
        c_end = max(buf_words[-1].end, c_start + 0.12)
        joined = " ".join(w.text for w in buf_words)
        cues.append(
            SubtitleSegment(
                id=f"seg_{cue_idx:04d}",
                start=round(c_start, 3),
                end=round(c_end, 3),
                text=joined,
                words=buf_words,
                enabled=True,
                role="subtitle",
                emoji=detect_cue_emoji(joined) if auto_emoji else "",
            )
        )

    buf: list[SubtitleWord] = []
    for raw in raw_segments:
        raw_words = raw.get("words") or []
        if not raw_words:
            txt = (raw.get("text") or "").strip()
            if not txt:
                continue
            start = max(0.0, float(raw.get("start", 0.0)))
            end = max(start + 0.1, float(raw.get("end", start + 1.0)))
            tokens = txt.split()
            dur_step = (end - start) / max(1, len(tokens))
            raw_words = [
                {
                    "word": tok,
                    "start": round(start + i * dur_step, 3),
                    "end": round(start + (i + 1) * dur_step, 3),
                }
                for i, tok in enumerate(tokens)
            ]

        if not is_paragraph and buf:
            _emit_cue(buf)
            buf = []

        for w in raw_words:
            raw_tok = str(w.get("word") or w.get("text") or "").strip()
            if not raw_tok:
                continue
            ends_sentence = raw_tok.rstrip("\"'”’)]").endswith((".", "!", "?", "।"))
            display_tok = strip_word_punctuation(raw_tok) if cfg.strip_punctuation else raw_tok
            if not display_tok:
                continue
            w_start = max(0.0, float(w.get("start", 0.0)))
            w_end = max(w_start + 0.04, float(w.get("end", w_start + 0.15)))
            item = SubtitleWord(text=display_tok, start=round(w_start, 3), end=round(w_end, 3))

            if buf:
                gap = item.start - buf[-1].end
                elapsed = item.end - buf[0].start
                if len(buf) >= word_cap or gap >= max_pause_gap or elapsed >= max_cue_duration:
                    _emit_cue(buf)
                    buf = []
            buf.append(item)
            if is_paragraph:
                if (ends_sentence and len(buf) >= max(10, int(word_cap * 0.72))) or len(buf) >= word_cap:
                    _emit_cue(buf)
                    buf = []
            elif ends_sentence or len(buf) >= word_cap:
                _emit_cue(buf)
                buf = []
        if not is_paragraph and buf:
            _emit_cue(buf)
            buf = []

    if buf:
        _emit_cue(buf)

    return cues


def regroup_segments_as_paragraphs(
    segments: list[SubtitleSegment],
    max_words: int = 36,
    max_pause_gap: float = 1.4,
    max_duration: float = 22.0,
) -> list[SubtitleSegment]:
    """Merge short subtitle cues into full-paragraph cues while preserving every word's exact timestamps & markers."""
    word_cap = max(10, min(100, int(max_words or 36)))
    result: list[SubtitleSegment] = []
    buf_words: list[SubtitleWord] = []
    idx_counter = 0

    def _flush() -> None:
        nonlocal idx_counter, buf_words
        if not buf_words:
            return
        idx_counter += 1
        result.append(
            SubtitleSegment(
                id=f"seg_{idx_counter:04d}",
                start=round(buf_words[0].start, 3),
                end=round(max(buf_words[-1].end, buf_words[0].start + 0.12), 3),
                text=" ".join(w.text for w in buf_words),
                words=list(buf_words),
                enabled=True,
                role="subtitle",
            )
        )
        buf_words = []

    for seg in segments:
        if seg.role in {"hook", "title_card"}:
            _flush()
            result.append(seg.model_copy(deep=True))
            continue
        seg_words = list(seg.words or [])
        if not seg_words and (seg.text or "").strip():
            toks = seg.text.strip().split()
            step = max(0.08, float(seg.end) - float(seg.start)) / len(toks)
            seg_words = [
                SubtitleWord(
                    text=tk,
                    start=round(float(seg.start) + i * step, 3),
                    end=round(float(seg.start) + (i + 1) * step, 3),
                )
                for i, tk in enumerate(toks)
            ]
        for w in seg_words:
            if buf_words:
                gap = float(w.start) - float(buf_words[-1].end)
                elapsed = float(w.end) - float(buf_words[0].start)
                if len(buf_words) >= word_cap or gap >= max_pause_gap or elapsed >= max_duration:
                    _flush()
            buf_words.append(w.model_copy(deep=True))
            ends_sent = w.text.rstrip("\"'”’)]").endswith((".", "!", "?", "।"))
            if (ends_sent and len(buf_words) >= max(10, int(word_cap * 0.72))) or len(buf_words) >= word_cap:
                _flush()
    _flush()
    return result


def resolve_effective_cue_style(
    base_style: SubtitleStyleConfig,
    seg: SubtitleSegment,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
) -> SubtitleStyleConfig:
    """Resolve effective v3 style for a cue: per-cue preset override -> base style -> cue override patch."""
    if seg.preset_id is not None and presets_by_id and seg.preset_id in presets_by_id:
        eff = presets_by_id[seg.preset_id].model_copy(deep=True)
    else:
        eff = base_style.model_copy(deep=True)

    ov = seg.override
    if ov is not None:
        if ov.alignment is not None:
            eff.layout.alignment = ov.alignment
        if ov.pos_x is not None:
            eff.layout.pos_x = ov.pos_x
        if ov.pos_y is not None:
            eff.layout.pos_y = ov.pos_y
        if ov.font_size is not None:
            eff.typography.font_size = ov.font_size
        if ov.primary_color:
            eff.typography.primary_color = ov.primary_color
        if ov.active_color:
            eff.active_word.text_color = ov.active_color
        if ov.enter_type is not None:
            eff.motion.enter_type = ov.enter_type
        if ov.backdrop_mode is not None:
            eff.backdrop.mode = ov.backdrop_mode
        if ov.glow_enabled is not None:
            eff.glow.enabled = ov.glow_enabled
    return eff


def filter_active_segments(
    draft: SubtitleDraft,
) -> tuple[list[SubtitleSegment], float, float]:
    """
    Apply per-cue `enabled` flags, `render_ranges`, and `timeline_mode`.
    Returns (active_segments_with_original_timestamps, trim_offset_sec, output_duration_sec).
    """
    enabled_ranges: list[RenderRange] = [
        r for r in (draft.render_ranges or []) if r.enabled and float(r.end) > float(r.start)
    ]

    active: list[SubtitleSegment] = []
    for seg in draft.segments:
        if not seg.enabled:
            continue
        if not enabled_ranges:
            active.append(seg)
            continue
        for rng in enabled_ranges:
            s0 = max(float(seg.start), float(rng.start))
            s1 = min(float(seg.end), float(rng.end))
            if s1 - s0 >= 0.04:
                clipped = seg.model_copy(deep=True)
                clipped.start = round(s0, 3)
                clipped.end = round(s1, 3)
                clipped.words = [
                    w.model_copy(
                        update={
                            "start": round(max(s0, float(w.start)), 3),
                            "end": round(min(s1, max(s0 + 0.03, float(w.end))), 3),
                        }
                    )
                    for w in seg.words
                    if float(w.end) > s0 and float(w.start) < s1
                ]
                active.append(clipped)
                break

    if draft.timeline_mode == "trimmed_slice" and enabled_ranges:
        trim_offset = min(float(r.start) for r in enabled_ranges)
        trim_end = max(float(r.end) for r in enabled_ranges)
        out_duration = max(0.5, round(trim_end - trim_offset, 3))
        return active, trim_offset, out_duration

    last_end = max((float(s.end) for s in active), default=0.0)
    full_dur = max(float(draft.duration or 0.0), last_end + 0.35, 1.0)
    return active, 0.0, round(full_dur, 3)


def build_draft(
    *,
    source_rel_path: str,
    duration: float,
    language: str,
    model: str,
    raw_segments: list[dict[str, Any]],
    max_words_per_cue: int,
    canvas_width: int,
    canvas_height: int,
    fps: int,
    style: SubtitleStyleConfig,
    auto_ratio: bool = False,
) -> SubtitleDraft:
    segments = group_words_into_segments(
        raw_segments,
        max_words_per_cue=max_words_per_cue,
        pacing=style.pacing,
        auto_emoji=style.decorations.emoji_enabled,
    )
    resolved_dur = duration
    if resolved_dur <= 0.0 and segments:
        resolved_dur = segments[-1].end + 0.25
    return SubtitleDraft(
        version=3,
        source_path=source_rel_path,
        duration=round(max(0.0, resolved_dur), 3),
        language=language,
        model=model,
        canvas_width=canvas_width,
        canvas_height=canvas_height,
        fps=fps,
        auto_ratio=auto_ratio,
        timeline_mode="full_sync",
        render_ranges=[],
        style=style,
        segments=segments,
    )


def save_draft_file(draft: SubtitleDraft, dest_path: Path) -> str:
    """Safely write v3 .subdraft.json (atomic on local, direct on rclone/FUSE) and return relative POSIX path."""
    safe_write_text(
        dest_path,
        json.dumps(draft.model_dump(), ensure_ascii=False, indent=2),
    )
    return to_project_rel(dest_path)


def load_draft_by_rel_path(rel_path: str) -> tuple[Path, SubtitleDraft]:
    target = resolve_safe_path(rel_path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Subtitle draft file not found.")
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
        draft = SubtitleDraft.model_validate(raw)
        draft.version = 3
        return target, draft
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid subtitle draft JSON: {exc}") from exc
