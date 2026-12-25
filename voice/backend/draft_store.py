"""Draft cache storage & safe finalization helpers for Voice Studio Pro.

Generated takes are mastered into `cache/voice_drafts/<job_id>.<ext>` first so users can
audition, compare, rename, or discard takes without polluting project folders (or Google Drive).
Only when the user clicks Finalize is the audio written safely into the project's main folder.
"""

from pathlib import Path
import re
import time
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.path_guard import resolve_safe_dir, safe_write_bytes, to_project_rel
from backend.app.shared.file_helpers import sanitize_stem, unique_dest_path

_SAFE_JOB_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,48}$")
_INLINE_TAG_RE = re.compile(r"\[[^\]]{1,32}\]")
_MD_PREFIX_RE = re.compile(r"^[\s#>*\-•]+")
_EXT_TO_MEDIA = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
}


def get_drafts_dir() -> Path:
    drafts_dir = settings.resolved_cache_dir / "voice_drafts"
    drafts_dir.mkdir(parents=True, exist_ok=True)
    return drafts_dir


def validate_job_id(job_id: str) -> str:
    clean = (job_id or "").strip()
    if not _SAFE_JOB_ID_RE.match(clean):
        raise HTTPException(status_code=400, detail="Invalid voice job ID.")
    return clean


def draft_path_for(job_id: str, output_format: str) -> Path:
    clean_id = validate_job_id(job_id)
    ext = ".mp3" if str(output_format).lower() == "mp3" else ".wav"
    return get_drafts_dir() / f"{clean_id}{ext}"


def raw_draft_path_for(job_id: str) -> Path:
    clean_id = validate_job_id(job_id)
    return get_drafts_dir() / f"{clean_id}_raw.wav"


def find_existing_raw_draft(job_id: str) -> Path | None:
    p = raw_draft_path_for(job_id)
    return p if p.is_file() else None


def stem_from_script(script_text: str, max_lines: int = 3, max_len: int = 110) -> str:
    """Build a clean, OS-safe filename stem from the first 3 non-empty lines of the script."""
    cleaned = _INLINE_TAG_RE.sub(" ", (script_text or "").replace("\r\n", "\n").replace("\r", "\n"))
    lines: list[str] = []
    for raw_line in cleaned.splitlines():
        line = _MD_PREFIX_RE.sub("", raw_line).strip()
        if line:
            lines.append(line)
        if len(lines) >= max_lines:
            break
    if not lines:
        return "voiceover"
    joined = " ".join(lines).replace("'", "").replace("\u2019", "")
    safe = re.sub(r"[^A-Za-z0-9-]+", "_", joined).strip("_-")
    if not safe:
        return "voiceover"
    if len(safe) > max_len:
        cut = safe[:max_len]
        if "_" in cut:
            word_cut = cut.rsplit("_", 1)[0]
            if len(word_cut) >= max_len // 2:
                cut = word_cut
        safe = cut.strip("_-")
    return safe or "voiceover"


def build_suggested_name(filename: str, output_format: str, script_text: str = "") -> str:
    ext = ".mp3" if str(output_format).lower() == "mp3" else ".wav"
    raw = (filename or "").strip()
    if raw.lower().endswith((".wav", ".mp3")):
        raw = raw[:-4]
    if raw:
        stem = sanitize_stem(raw, fallback="voiceover")
    else:
        stem = stem_from_script(script_text)
    return f"{stem}{ext}"


def find_existing_draft(job_id: str, draft_file: str = "") -> Path | None:
    clean_id = validate_job_id(job_id)
    drafts_root = get_drafts_dir().resolve()
    candidates: list[Path] = []
    if draft_file:
        safe_name = Path(draft_file).name
        if safe_name == draft_file and safe_name.startswith(clean_id):
            candidates.append(drafts_root / safe_name)
    for ext in (".wav", ".mp3"):
        p = drafts_root / f"{clean_id}{ext}"
        if p not in candidates:
            candidates.append(p)
    for cand in candidates:
        try:
            resolved = cand.resolve()
            if drafts_root in resolved.parents and resolved.is_file():
                return resolved
        except OSError:
            continue
    return None


def media_type_for_draft(path: Path) -> str:
    return _EXT_TO_MEDIA.get(path.suffix.lower(), "application/octet-stream")


def delete_draft_file(job_id: str, draft_file: str = "") -> bool:
    removed = False
    found = find_existing_draft(job_id, draft_file=draft_file)
    if found is not None:
        try:
            found.unlink(missing_ok=True)
            removed = True
        except OSError:
            pass
    raw_found = find_existing_raw_draft(job_id)
    if raw_found is not None:
        try:
            raw_found.unlink(missing_ok=True)
            removed = True
        except OSError:
            pass
    return removed


def cleanup_orphaned_drafts(keep_job_ids: set[str] | None = None, min_age_sec: int = 0) -> int:
    """Remove cached draft files (mastered & _raw.wav) not referenced by any live queue job."""
    drafts_dir = settings.resolved_cache_dir / "voice_drafts"
    if not drafts_dir.is_dir():
        return 0
    keep = {jid for jid in (keep_job_ids or set()) if jid}
    now = time.time()
    removed = 0
    for child in list(drafts_dir.iterdir()):
        if not child.is_file() or child.is_symlink():
            continue
        base_id = child.stem[:-4] if child.stem.endswith("_raw") else child.stem
        if base_id in keep:
            continue
        try:
            if min_age_sec > 0 and (now - child.stat().st_mtime) < min_age_sec:
                continue
            child.unlink(missing_ok=True)
            removed += 1
        except OSError:
            continue
    return removed


def finalize_draft_to_project(
    job: dict,
    target_folder_override: str = "",
    filename_override: str = "",
) -> dict:
    """Copy a cached draft safely (FUSE/rclone-safe) into the project folder and remove cache copy."""
    job_id = validate_job_id(str(job.get("job_id") or ""))
    draft_path = find_existing_draft(job_id, draft_file=str(job.get("draft_file") or ""))
    if draft_path is None:
        raise HTTPException(
            status_code=404,
            detail="Cached draft audio was not found (it may have been cleared or already finalized).",
        )

    effective_target = (target_folder_override or "").strip() or str(job.get("target_folder") or "").strip()
    base_dir, target_dir = resolve_safe_dir(effective_target, "")
    target_dir.mkdir(parents=True, exist_ok=True)

    ext = draft_path.suffix.lower() if draft_path.suffix.lower() in {".wav", ".mp3"} else ".wav"
    raw_name = (filename_override or "").strip() or str(job.get("suggested_name") or job.get("name") or "voiceover")
    if raw_name.lower().endswith((".wav", ".mp3")):
        raw_name = raw_name[:-4]
    dest_file = unique_dest_path(target_dir, raw_name or "voiceover", ext, fallback="voiceover")

    # Use FUSE-safe atomic write so Google Drive (rclone) mounted projects work reliably too
    safe_write_bytes(dest_file, draft_path.read_bytes())
    if not dest_file.is_file():
        raise HTTPException(status_code=500, detail="Could not verify finalized voice file on disk.")

    draft_path.unlink(missing_ok=True)
    raw_path = find_existing_raw_draft(job_id)
    if raw_path is not None:
        raw_path.unlink(missing_ok=True)

    try:
        rel_output = to_project_rel(dest_file)
    except Exception:
        rel_output = dest_file.relative_to(base_dir).as_posix()

    try:
        target_rel = to_project_rel(target_dir)
    except Exception:
        target_rel = target_dir.relative_to(base_dir).as_posix() if target_dir != base_dir else ""

    return {
        "output_file": rel_output,
        "name": dest_file.name,
        "target_folder": target_rel,
    }
