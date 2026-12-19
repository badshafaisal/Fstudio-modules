"""DaVinci Resolve Edit Index (.csv) and CMX 3600 (.edl) timeline timestamp importer.

Parses video clip timeline positions, auto-detects DaVinci's default 01:00:00:00
start offset, merges repeated appearances of the same image, and matches filenames
against License Tracker rows.
"""
import csv
import io
from pathlib import Path
import re
from typing import Any

_TC_RE = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})(?:[:;.](\d{1,3}))?")
_EDL_EVENT_RE = re.compile(
    r"^\d+\s+\S+\s+(V\d*|B|V)\s+\S+\s+\d{2}:\d{2}:\d{2}[:;]\d{2}\s+\d{2}:\d{2}:\d{2}[:;]\d{2}\s+"
    r"(\d{2}:\d{2}:\d{2}[:;]\d{2})\s+(\d{2}:\d{2}:\d{2}[:;]\d{2})"
)
_EDL_CLIP_RE = re.compile(r"^\*\s*FROM\s+CLIP\s+NAME\s*:\s*(.+)$", re.IGNORECASE)


def parse_timecode_seconds(raw: str) -> float | None:
    m = _TC_RE.search(str(raw or "").strip())
    if not m:
        return None
    hh, mm, ss, _ff = m.groups()
    return float(int(hh) * 3600 + int(mm) * 60 + int(ss))


def format_seconds_label(sec: float) -> str:
    s = max(0, int(round(sec)))
    h = s // 3600
    m = (s % 3600) // 60
    rem = s % 60
    if h > 0:
        return f"{h:02d}:{m:02d}:{rem:02d}"
    return f"{m:02d}:{rem:02d}"


def _pick_col(headers: list[str], candidates: tuple[str, ...]) -> str | None:
    lower_map = {h.strip().lower(): h for h in headers if h}
    for cand in candidates:
        if cand in lower_map:
            return lower_map[cand]
    for cand in candidates:
        for low, orig in lower_map.items():
            if cand in low:
                return orig
    return None


def parse_edit_index_csv(raw_text: str) -> list[dict[str, Any]]:
    text = raw_text.lstrip("\ufeff")
    # Sniff delimiter (comma, tab, or semicolon)
    sample = text[:2048]
    delim = ","
    if sample.count("\t") > sample.count(","):
        delim = "\t"
    elif sample.count(";") > sample.count(","):
        delim = ";"

    reader = csv.DictReader(io.StringIO(text), delimiter=delim)
    headers = list(reader.fieldnames or [])
    if not headers:
        return []

    col_name = _pick_col(headers, ("name", "clip name", "file name", "source file", "source name"))
    col_source = _pick_col(headers, ("source file", "file name", "source clip name", "source"))
    col_in = _pick_col(headers, ("record in", "rec in", "timeline in", "start tc", "start"))
    col_out = _pick_col(headers, ("record out", "rec out", "timeline out", "end tc", "end"))
    col_track = _pick_col(headers, ("v", "track", "type"))

    if not col_in or not col_out or (not col_name and not col_source):
        return []

    events: list[dict[str, Any]] = []
    for row in reader:
        # Skip audio-only tracks when track column is present
        if col_track:
            tr = str(row.get(col_track) or "").strip().upper()
            if tr.startswith("A") and not tr.startswith("AV"):
                continue

        rec_in = parse_timecode_seconds(str(row.get(col_in) or ""))
        rec_out = parse_timecode_seconds(str(row.get(col_out) or ""))
        if rec_in is None or rec_out is None:
            continue

        cand_names: list[str] = []
        for col in (col_source, col_name):
            if not col:
                continue
            val = str(row.get(col) or "").strip()
            if val:
                base = Path(val.replace("\\", "/")).name.strip()
                if base and base not in cand_names:
                    cand_names.append(base)
        if not cand_names:
            continue
        events.append({"names": cand_names, "raw_in": rec_in, "raw_out": max(rec_in, rec_out)})
    return events


def parse_edl(raw_text: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    pending: dict[str, Any] | None = None
    for line in raw_text.splitlines():
        s = line.strip()
        if not s:
            continue
        m_ev = _EDL_EVENT_RE.match(s)
        if m_ev:
            rec_in = parse_timecode_seconds(m_ev.group(2))
            rec_out = parse_timecode_seconds(m_ev.group(3))
            if rec_in is not None and rec_out is not None:
                pending = {"names": [], "raw_in": rec_in, "raw_out": max(rec_in, rec_out)}
            else:
                pending = None
            continue
        m_clip = _EDL_CLIP_RE.match(s)
        if m_clip and pending is not None:
            base = Path(m_clip.group(1).strip().replace("\\", "/")).name
            if base:
                pending["names"].append(base)
                events.append(pending)
            pending = None
    return events


def match_timeline_to_rows(
    raw_text: str,
    filename: str,
    rows: list[dict[str, Any]],
    subtract_offset_sec: float | None = None,
) -> dict[str, Any]:
    """Parse Edit Index CSV or EDL and match timeline intervals against project license rows."""
    is_edl = filename.lower().endswith(".edl")
    events = parse_edl(raw_text) if is_edl else parse_edit_index_csv(raw_text)
    if not events and not is_edl:
        events = parse_edl(raw_text)

    if not events:
        return {
            "event_count": 0,
            "detected_offset_sec": 0,
            "applied_offset_sec": 0,
            "matches": [],
            "unmatched_clips": [],
        }

    min_in = min(ev["raw_in"] for ev in events)
    # DaVinci Resolve defaults to 01:00:00:00 (3600s) start timecode!
    detected_offset = 3600.0 if min_in >= 3600.0 else 0.0
    offset = detected_offset if subtract_offset_sec is None else max(0.0, float(subtract_offset_sec))

    # Build fast lookup maps for project rows
    by_exact: dict[str, dict[str, Any]] = {}
    by_stem: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        fname = str(row.get("file_name") or "").strip()
        if not fname:
            continue
        by_exact[fname.lower()] = row
        stem = Path(fname).stem.lower()
        by_stem.setdefault(stem, []).append(row)

    matched_intervals: dict[str, list[tuple[float, float]]] = {}
    matched_rows: dict[str, dict[str, Any]] = {}
    unmatched: list[str] = []

    for ev in events:
        target_row = None
        for cname in ev["names"]:
            low = cname.lower()
            if low in by_exact:
                target_row = by_exact[low]
                break
            stem = Path(cname).stem.lower()
            cands = by_stem.get(stem) or []
            if len(cands) == 1:
                target_row = cands[0]
                break
        if target_row is None:
            label = ev["names"][0]
            if label not in unmatched:
                unmatched.append(label)
            continue

        start_s = max(0.0, ev["raw_in"] - offset)
        end_s = max(start_s, ev["raw_out"] - offset)
        rid = target_row["id"]
        matched_rows[rid] = target_row
        matched_intervals.setdefault(rid, []).append((start_s, end_s))

    matches: list[dict[str, Any]] = []
    for rid, intervals in matched_intervals.items():
        row = matched_rows[rid]
        # Sort and deduplicate overlapping/identical intervals
        ordered = sorted(set(intervals), key=lambda pair: (pair[0], pair[1]))
        merged: list[tuple[float, float]] = []
        for s, e in ordered:
            if merged and s <= merged[-1][1] + 0.5:
                merged[-1] = (merged[-1][0], max(merged[-1][1], e))
            else:
                merged.append((s, e))

        formatted = ", ".join(
            f"{format_seconds_label(s)} - {format_seconds_label(e)}" for s, e in merged
        )
        matches.append({
            "row_id": rid,
            "file_name": row["file_name"],
            "old_video_time": row.get("video_time") or "",
            "new_video_time": formatted,
            "clip_count": len(merged),
            "first_start_sec": merged[0][0],
        })

    matches.sort(key=lambda m: (m["first_start_sec"], m["file_name"].lower()))
    return {
        "event_count": len(events),
        "detected_offset_sec": int(detected_offset),
        "applied_offset_sec": int(offset),
        "matches": matches,
        "unmatched_clips": unmatched[:50],
    }
