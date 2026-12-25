"""SQLite persistence + project-local hard-save (copyright_log.json & copyright_log.csv).

Every write updates SQLite and atomically replaces the single live hard-backup
inside `<project>/04_Images_and_Thumbnails/Licensed_Assets/license_proof/`.
If `studio.db` is deleted or the project moves to a new PC, `hydrate_from_disk_if_needed()`
automatically restores the database rows from the project-local backup.
"""
import csv
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import re
from typing import Any
import uuid
from backend.app.core.database import get_connection
from backend.app.core.path_guard import resolve_safe_path, safe_write_bytes, to_project_rel
from .hooks import ensure_license_tables

LICENSED_SUBDIR = "04_Images_and_Thumbnails/Licensed_Assets"
PROOF_SUBDIR = "04_Images_and_Thumbnails/Licensed_Assets/license_proof"
ASSETS_SUBDIR = "04_Images_and_Thumbnails/Assets"

CSV_HEADERS = [
    "File Name (Folder-e)",
    "Video Time",
    "Source Page URL (File Page)",
    "Original Source / ID",
    "License Type",
    "Download Date",
    "Proof Screenshot",
    "Author / Creator",
    "Changes Made",
    "Wayback URL",
]

_TIME_RANGE_RE = re.compile(
    r"(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\s*[-–to]+\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2}))?",
    re.IGNORECASE,
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def today_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def parse_video_time_ranges(raw: str) -> list[tuple[float, float]]:
    txt = str(raw or "").strip()
    if not txt:
        return []
    ranges: list[tuple[float, float]] = []
    for m in _TIME_RANGE_RE.finditer(txt):
        h1, m1, s1, h2, m2, s2 = m.groups()
        start = float(int(h1 or 0) * 3600 + int(m1) * 60 + int(s1))
        if m2 is not None and s2 is not None:
            end = float(int(h2 or 0) * 3600 + int(m2) * 60 + int(s2))
            if end < start:
                end = start
            ranges.append((start, end))
        else:
            ranges.append((start, start))
    return ranges


def parse_video_time_range(raw: str) -> tuple[float | None, float | None]:
    ranges = parse_video_time_ranges(raw)
    if not ranges:
        return None, None
    return min(r[0] for r in ranges), max(r[1] for r in ranges)


def infer_license_status(license_type: str, explicit: str | None = None) -> str:
    if explicit in {"safe_pd", "attribution", "risky", "licensed", "ai_generated", "fair_use", "unverified"}:
        return explicit
    low = (license_type or "").strip().lower()
    if not low:
        return "unverified"
    # Evaluate RISKY / AVOID licenses FIRST so CC BY-SA, NC, ND, and restricted files never slip through as safe!
    has_risky_keyword = any(
        k in low
        for k in (
            "sharealike",
            "share-alike",
            "by-sa",
            "cc-sa",
            "noncommercial",
            "non-commercial",
            "by-nc",
            "-nc",
            "noderivatives",
            "no-derivatives",
            "by-nd",
            "-nd",
            "possibly restricted",
            "all rights reserved",
            "copyrighted",
            "avoid",
        )
    ) or bool(re.search(r"\brestricted\b", low))
    if has_risky_keyword and "no known restrictions" not in low and "no known copyright restrictions" not in low:
        return "risky"
    if any(
        k in low
        for k in (
            "public domain",
            "pd-",
            "pd ",
            "cc0",
            "no known copyright",
            "no known restrictions",
            "usgov",
            "nasa",
            "harris-ewing",
            "pre-1931",
        )
    ):
        return "safe_pd"
    if any(k in low for k in ("cc by", "cc-by", "attribution", "creative commons")):
        return "attribution"
    if any(k in low for k in ("ai generated", "ai-generated", "midjourney", "nano banana", "gemini", "dall-e")):
        return "ai_generated"
    if any(k in low for k in ("licensed", "paid", "envato", "storyblocks", "artlist", "shutterstock", "getty", "commercial license", "stock", "pixabay", "unsplash", "pexels")):
        return "licensed"
    if "fair use" in low:
        return "fair_use"
    return "unverified"


def _csv_safe_cell(val: Any) -> str:
    s = str(val or "")
    # Prevent Excel formula injection on untrusted web strings (URLs & digits are safe)
    if s and s[0] in ("=", "+", "@") and not s.startswith(("http://", "https://")):
        return f"'{s}"
    if s.startswith("-") and not re.match(r"^-\d", s):
        return f"'{s}"
    return s


def project_proof_dir(project_path: str, create: bool = False) -> Path:
    proj_dir = resolve_safe_path(project_path, allow_root=False)
    proof_dir = (proj_dir / PROOF_SUBDIR).resolve()
    if proj_dir not in proof_dir.parents:
        raise ValueError("Proof directory escapes project root.")
    if create:
        proof_dir.mkdir(parents=True, exist_ok=True)
    return proof_dir


def project_licensed_dir(project_path: str, create: bool = False) -> Path:
    proj_dir = resolve_safe_path(project_path, allow_root=False)
    lic_dir = (proj_dir / LICENSED_SUBDIR).resolve()
    if proj_dir not in lic_dir.parents:
        raise ValueError("Licensed directory escapes project root.")
    if create:
        lic_dir.mkdir(parents=True, exist_ok=True)
        (lic_dir / "license_proof").mkdir(parents=True, exist_ok=True)
    return lic_dir


def _row_to_dict(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["file_missing"] = bool(d.get("file_missing", 0))
    return d


def list_project_rows(project_path: str) -> list[dict[str, Any]]:
    ensure_license_tables()
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM media_licenses
            WHERE project_path = ?
            ORDER BY file_missing ASC,
                     CASE WHEN start_sec IS NULL THEN 1 ELSE 0 END ASC,
                     start_sec ASC,
                     LOWER(file_name) ASC
            """,
            (project_path,),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_row_by_id(row_id: str) -> dict[str, Any] | None:
    ensure_license_tables()
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM media_licenses WHERE id = ?", (row_id,)).fetchone()
    return _row_to_dict(row) if row else None


def upsert_row(record: dict[str, Any]) -> dict[str, Any]:
    ensure_license_tables()
    now = utc_now_iso()
    row_id = str(record.get("id") or uuid.uuid4().hex[:16])
    v_time = str(record.get("video_time") or "").strip()
    start_sec, end_sec = parse_video_time_range(v_time)
    lic_type = str(record.get("license_type") or "").strip()
    lic_status = infer_license_status(lic_type, record.get("license_status"))

    src_url = str(record.get("source_page_url") or "").strip()
    if src_url.startswith("//"):
        src_url = f"https:{src_url}"
    elif src_url and not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", src_url):
        if re.match(r"^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?(?:/|\?|#|$)", src_url):
            src_url = f"https://{src_url}"
    wayback = str(record.get("wayback_url") or "").strip()
    if not wayback and src_url.startswith(("http://", "https://")):
        wayback = f"https://web.archive.org/save/{src_url}"

    payload = {
        "id": row_id,
        "project_path": str(record["project_path"]),
        "rel_path": str(record["rel_path"]).replace("\\", "/"),
        "file_name": str(record["file_name"]),
        "file_sha256": str(record.get("file_sha256") or ""),
        "media_kind": str(record.get("media_kind") or "image"),
        "video_time": v_time,
        "start_sec": start_sec,
        "end_sec": end_sec,
        "source_page_url": src_url,
        "original_source": str(record.get("original_source") or "").strip(),
        "license_type": lic_type,
        "license_status": lic_status,
        "download_date": str(record.get("download_date") or today_iso()).strip(),
        "proof_file": str(record.get("proof_file") or "").strip(),
        "author": str(record.get("author") or "").strip(),
        "attribution_text": str(record.get("attribution_text") or "").strip(),
        "changes_made": str(record.get("changes_made") or "").strip(),
        "wayback_url": wayback,
        "notes": str(record.get("notes") or "").strip(),
        "file_missing": 1 if record.get("file_missing") else 0,
        "created_at": str(record.get("created_at") or now),
        "updated_at": now,
    }

    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO media_licenses (
                id, project_path, rel_path, file_name, file_sha256, media_kind,
                video_time, start_sec, end_sec, source_page_url, original_source,
                license_type, license_status, download_date, proof_file,
                author, attribution_text, changes_made, wayback_url, notes,
                file_missing, created_at, updated_at
            ) VALUES (
                :id, :project_path, :rel_path, :file_name, :file_sha256, :media_kind,
                :video_time, :start_sec, :end_sec, :source_page_url, :original_source,
                :license_type, :license_status, :download_date, :proof_file,
                :author, :attribution_text, :changes_made, :wayback_url, :notes,
                :file_missing, :created_at, :updated_at
            )
            ON CONFLICT(id) DO UPDATE SET
                rel_path = excluded.rel_path,
                file_name = excluded.file_name,
                file_sha256 = excluded.file_sha256,
                media_kind = excluded.media_kind,
                video_time = excluded.video_time,
                start_sec = excluded.start_sec,
                end_sec = excluded.end_sec,
                source_page_url = excluded.source_page_url,
                original_source = excluded.original_source,
                license_type = excluded.license_type,
                license_status = excluded.license_status,
                download_date = excluded.download_date,
                proof_file = excluded.proof_file,
                author = excluded.author,
                attribution_text = excluded.attribution_text,
                changes_made = excluded.changes_made,
                wayback_url = excluded.wayback_url,
                notes = excluded.notes,
                file_missing = excluded.file_missing,
                updated_at = excluded.updated_at
            """,
            payload,
        )
    return get_row_by_id(row_id) or payload


def delete_row_by_id(row_id: str) -> None:
    ensure_license_tables()
    with get_connection() as conn:
        conn.execute("DELETE FROM media_licenses WHERE id = ?", (row_id,))


def build_csv_bytes(rows: list[dict[str, Any]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(CSV_HEADERS)
    for r in rows:
        writer.writerow([
            _csv_safe_cell(r.get("file_name", "")),
            _csv_safe_cell(r.get("video_time", "")),
            _csv_safe_cell(r.get("source_page_url", "")),
            _csv_safe_cell(r.get("original_source", "")),
            _csv_safe_cell(r.get("license_type", "")),
            _csv_safe_cell(r.get("download_date", "")),
            _csv_safe_cell(r.get("proof_file", "")),
            _csv_safe_cell(r.get("author", "")),
            _csv_safe_cell(r.get("changes_made", "")),
            _csv_safe_cell(r.get("wayback_url", "")),
        ])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    safe_write_bytes(target, data)


def sync_hard_backup(project_path: str) -> dict[str, Any]:
    """Safely replace live copyright_log.json and copyright_log.csv inside project folder."""
    rows = list_project_rows(project_path)
    proof_dir = project_proof_dir(project_path, create=True)
    json_path = proof_dir / "copyright_log.json"
    csv_path = proof_dir / "copyright_log.csv"

    snapshot = {
        "schema_version": "fstudio.copyright_log.v1",
        "project_path": project_path,
        "synced_at": utc_now_iso(),
        "row_count": len(rows),
        "rows": rows,
    }
    warnings: list[str] = []
    try:
        _atomic_write_bytes(json_path, (json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    except OSError as exc:
        warnings.append(f"Could not refresh copyright_log.json ({exc}). Data is safely saved in studio.db.")

    try:
        _atomic_write_bytes(csv_path, build_csv_bytes(rows))
    except PermissionError:
        warnings.append("copyright_log.csv is locked by another app (e.g. Excel). Saved to DB & JSON — close Excel and click Sync.")
    except OSError as exc:
        warnings.append(f"Could not refresh copyright_log.csv: {exc}")

    return {
        "json_path": to_project_rel(json_path),
        "csv_path": to_project_rel(csv_path),
        "row_count": len(rows),
        "csv_warning": " ".join(warnings),
    }


def hydrate_from_disk_if_needed(project_path: str) -> int:
    """Restore SQLite rows from project-local copyright_log.json (or .csv) if DB is empty."""
    existing = list_project_rows(project_path)
    if existing:
        return 0

    proof_dir = project_proof_dir(project_path, create=False)
    json_path = proof_dir / "copyright_log.json"
    csv_path = proof_dir / "copyright_log.csv"
    restored = 0

    if json_path.is_file():
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
            for item in data.get("rows") or []:
                if not isinstance(item, dict) or not item.get("file_name"):
                    continue
                rel = str(item.get("rel_path") or f"{project_path}/{LICENSED_SUBDIR}/{item['file_name']}")
                item_copy = {**item, "project_path": project_path, "rel_path": rel}
                upsert_row(item_copy)
                restored += 1
            return restored
        except Exception:
            pass

    if csv_path.is_file():
        try:
            raw = csv_path.read_text(encoding="utf-8-sig")
            reader = csv.DictReader(io.StringIO(raw))
            for row in reader:
                fname = (row.get("File Name (Folder-e)") or row.get("File Name") or "").strip()
                if not fname:
                    continue
                upsert_row({
                    "project_path": project_path,
                    "rel_path": f"{project_path}/{LICENSED_SUBDIR}/{fname}",
                    "file_name": fname,
                    "video_time": (row.get("Video Time") or "").strip(),
                    "source_page_url": (row.get("Source Page URL (File Page)") or row.get("Source Page URL") or "").strip(),
                    "original_source": (row.get("Original Source / ID") or "").strip(),
                    "license_type": (row.get("License Type") or "").strip(),
                    "download_date": (row.get("Download Date") or today_iso()).strip(),
                    "proof_file": (row.get("Proof Screenshot") or "").strip(),
                    "author": (row.get("Author / Creator") or "").strip(),
                    "changes_made": (row.get("Changes Made") or "").strip(),
                    "wayback_url": (row.get("Wayback URL") or "").strip(),
                })
                restored += 1
        except Exception:
            pass

    return restored
