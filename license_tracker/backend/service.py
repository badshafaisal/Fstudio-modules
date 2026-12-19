"""Core business logic for Media License & Copyright Tracker."""
from datetime import datetime
import os
from pathlib import Path
import re
from typing import Any
import uuid
from fastapi import HTTPException, UploadFile
from backend.app.core.path_guard import get_projects_root, resolve_safe_path
from backend.app.shared.file_helpers import detect_media_kind
from .file_ops import (
    MAX_UPLOAD_BYTES,
    MIME_TO_EXT,
    copy_working_asset,
    download_remote_image,
    file_sha256,
    next_proof_path,
    sanitize_filename,
    scan_project_media_files,
    unique_path,
    write_upload_atomic,
)
from .metadata_fetcher import resolve_url_metadata
from .proof_processor import process_and_save_proof_image
from .timeline_importer import match_timeline_to_rows
from .repository import (
    ASSETS_SUBDIR,
    LICENSED_SUBDIR,
    PROOF_SUBDIR,
    delete_row_by_id,
    get_row_by_id,
    hydrate_from_disk_if_needed,
    infer_license_status,
    list_project_rows,
    parse_video_time_range,
    project_licensed_dir,
    project_proof_dir,
    sync_hard_backup,
    today_iso,
    upsert_row,
)
from .schemas import (
    BulkLicenseUpdateRequest,
    CleanupMissingRequest,
    DownloadLicensedUrlRequest,
    ExportPackageRequest,
    LicenseRowUpdate,
    RenameAssetRequest,
)
from .xlsx_exporter import build_copyright_package_zip

def _enrich_row(row: dict[str, Any], project_path: str) -> dict[str, Any]:
    out = dict(row)
    proof_name = str(row.get("proof_file") or "").strip()
    out["proof_rel_path"] = f"{project_path}/{PROOF_SUBDIR}/{proof_name}" if proof_name else ""
    out["in_licensed_folder"] = f"/{LICENSED_SUBDIR}/" in f"/{out.get('rel_path', '')}"
    return out


def list_and_reconcile_service(project_path: str, scope: str = "licensed_and_images") -> dict[str, Any]:
    """Scan project files, auto-restore DB from JSON/CSV if empty, re-link renames via SHA-256, and return rows."""
    base = get_projects_root()
    project_dir = resolve_safe_path(project_path, allow_root=False)
    if not project_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")
    norm_proj = project_dir.relative_to(base).as_posix()

    restored = hydrate_from_disk_if_needed(norm_proj)
    existing_rows = list_project_rows(norm_proj)

    by_rel: dict[str, dict[str, Any]] = {r["rel_path"]: r for r in existing_rows}
    by_sha: dict[str, list[dict[str, Any]]] = {}
    for r in existing_rows:
        if r.get("file_sha256"):
            by_sha.setdefault(r["file_sha256"], []).append(r)

    disk_files = scan_project_media_files(project_dir, scope=scope)
    disk_rel_set: set[str] = set()
    matched_row_ids: set[str] = set()
    dirty = restored > 0

    for fpath in disk_files:
        rel = fpath.relative_to(base).as_posix()
        disk_rel_set.add(rel)

        # Priority 1: Exact rel_path match (handles in-place edits/crops cleanly)
        if rel in by_rel:
            row = by_rel[rel]
            matched_row_ids.add(row["id"])
            if row.get("file_missing"):
                row = upsert_row({**row, "file_missing": False, "file_name": fpath.name})
                dirty = True
            elif not row.get("file_sha256"):
                row = upsert_row({**row, "file_sha256": file_sha256(fpath)})
                dirty = True
            continue

        # Priority 2: SHA-256 match against an unmatched row (auto-relinks renames/moves!)
        sha = file_sha256(fpath)
        # Skip working-copy duplicates inside Assets/ that are already tracked in Licensed_Assets/
        if f"/{ASSETS_SUBDIR}/" in f"/{rel}" and any(
            f"/{LICENSED_SUBDIR}/" in f"/{c.get('rel_path', '')}" and (base / c["rel_path"]).is_file()
            for c in by_sha.get(sha, [])
        ):
            continue
        candidates = [c for c in by_sha.get(sha, []) if c["id"] not in matched_row_ids and not (base / c["rel_path"]).is_file()]
        if candidates:
            row = candidates[0]
            matched_row_ids.add(row["id"])
            upsert_row({
                **row,
                "rel_path": rel,
                "file_name": fpath.name,
                "file_sha256": sha,
                "file_missing": False,
            })
            dirty = True
            continue

        # New untracked media file inside project
        kind = detect_media_kind(fpath)
        dl_date = datetime.fromtimestamp(fpath.stat().st_mtime).strftime("%Y-%m-%d")
        created = upsert_row({
            "project_path": norm_proj,
            "rel_path": rel,
            "file_name": fpath.name,
            "file_sha256": sha,
            "media_kind": kind,
            "download_date": dl_date,
            "file_missing": False,
        })
        matched_row_ids.add(created["id"])
        dirty = True

    # Soft-mark missing files (NEVER auto-delete copyright proof!)
    for r in existing_rows:
        if r["id"] in matched_row_ids:
            continue
        actual_exists = (base / r["rel_path"]).is_file()
        if not actual_exists and not r.get("file_missing"):
            upsert_row({**r, "file_missing": True})
            dirty = True
        elif actual_exists and r.get("file_missing"):
            upsert_row({**r, "file_missing": False})
            dirty = True

    backup_info = sync_hard_backup(norm_proj) if dirty else None
    final_rows = [_enrich_row(r, norm_proj) for r in list_project_rows(norm_proj)]

    stats = {
        "total": len(final_rows),
        "safe_pd": sum(1 for r in final_rows if r["license_status"] == "safe_pd"),
        "attribution": sum(1 for r in final_rows if r["license_status"] == "attribution"),
        "risky": sum(1 for r in final_rows if r["license_status"] == "risky" and not r["file_missing"]),
        "licensed": sum(1 for r in final_rows if r["license_status"] in {"licensed", "ai_generated", "fair_use"}),
        "missing_proof": sum(1 for r in final_rows if not r["proof_file"] and not r["file_missing"]),
        "unverified": sum(1 for r in final_rows if r["license_status"] == "unverified" and not r["file_missing"]),
        "file_missing": sum(1 for r in final_rows if r["file_missing"]),
    }

    return {
        "project_path": norm_proj,
        "rows": final_rows,
        "stats": stats,
        "restored_from_backup": restored,
        "backup": backup_info,
        "licensed_folder": f"{norm_proj}/{LICENSED_SUBDIR}",
        "assets_folder": f"{norm_proj}/{ASSETS_SUBDIR}",
    }


def _sync_auto_wayback(merged: dict[str, Any], old_row: dict[str, Any], updates: dict[str, Any]) -> None:
    """Keep auto-generated web.archive.org/save/<url> links in sync when source_page_url changes."""
    if "source_page_url" not in updates or "wayback_url" in updates:
        return
    old_wb = str(old_row.get("wayback_url") or "").strip()
    if old_wb and not old_wb.startswith("https://web.archive.org/save/"):
        return  # Preserve user-saved permanent /web/... archive snapshot URL
    new_src = str(merged.get("source_page_url") or "").strip()
    merged["wayback_url"] = (
        f"https://web.archive.org/save/{new_src}" if new_src.startswith(("http://", "https://")) else ""
    )


def update_row_service(row_id: str, payload: LicenseRowUpdate) -> dict[str, Any]:
    row = get_row_by_id(row_id)
    if not row:
        raise HTTPException(status_code=404, detail="License row not found.")

    merged = dict(row)
    updates = payload.model_dump(exclude_unset=True)
    for k, v in updates.items():
        merged[k] = "" if v is None else v
    if "license_type" in updates and "license_status" not in updates:
        merged["license_status"] = infer_license_status(merged["license_type"])
    _sync_auto_wayback(merged, row, updates)
    saved = upsert_row(merged)
    backup = sync_hard_backup(saved["project_path"])
    return {"status": "ok", "row": _enrich_row(saved, saved["project_path"]), "backup": backup}


def _save_optimized_proof(
    proof_file: UploadFile,
    proof_dir: Path,
    source_page_url: str,
    already_stamped: bool = False,
) -> Path:
    raw = proof_file.file.read(MAX_UPLOAD_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="Proof screenshot file is empty.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Proof screenshot exceeds 50 MB limit.")
    dest = next_proof_path(proof_dir, ext=".webp")
    try:
        return process_and_save_proof_image(
            raw_bytes=raw,
            dest_webp=dest,
            source_page_url=source_page_url,
            already_stamped=already_stamped,
        )
    except Exception:
        # Fallback to raw image write if file is an exotic format Pillow cannot decode
        proof_file.file.seek(0)
        ext = MIME_TO_EXT.get((proof_file.content_type or "").lower(), ".png")
        fallback_dest = next_proof_path(proof_dir, ext=ext)
        write_upload_atomic(proof_file, fallback_dest)
        return fallback_dest


def upload_proof_service(row_id: str, proof_file: UploadFile, already_stamped: bool = False) -> dict[str, Any]:
    row = get_row_by_id(row_id)
    if not row:
        raise HTTPException(status_code=404, detail="License row not found.")
    proof_dir = project_proof_dir(row["project_path"], create=True)

    # Remove old proof file when replacing
    existing_proof = str(row.get("proof_file") or "").strip()
    if existing_proof:
        old_p = (proof_dir / Path(existing_proof).name).resolve()
        if proof_dir in old_p.parents and old_p.is_file():
            old_p.unlink(missing_ok=True)
    dest = _save_optimized_proof(
        proof_file=proof_file,
        proof_dir=proof_dir,
        source_page_url=str(row.get("source_page_url") or ""),
        already_stamped=already_stamped,
    )

    saved = upsert_row({**row, "proof_file": dest.name})
    backup = sync_hard_backup(saved["project_path"])
    return {"status": "ok", "row": _enrich_row(saved, saved["project_path"]), "backup": backup}


def save_normal_assets_service(project_path: str, files: list[UploadFile]) -> dict[str, Any]:
    """Box 1: Fast normal asset upload straight into 04_Images_and_Thumbnails/Assets/."""
    base = get_projects_root()
    project_dir = resolve_safe_path(project_path, allow_root=False)
    assets_dir = (project_dir / ASSETS_SUBDIR).resolve()
    if base not in assets_dir.parents:
        raise HTTPException(status_code=400, detail="Invalid project path.")
    assets_dir.mkdir(parents=True, exist_ok=True)

    saved_paths: list[str] = []
    for up in files:
        ext_guess = MIME_TO_EXT.get((up.content_type or "").lower(), ".png")
        stem, ext = sanitize_filename(up.filename or "asset.png", fallback_stem="asset", fallback_ext=ext_guess)
        dest = unique_path(assets_dir, stem, ext)
        write_upload_atomic(up, dest)
        saved_paths.append(dest.relative_to(base).as_posix())
    return {"status": "ok", "uploaded": saved_paths}


def capture_licensed_asset_service(
    project_path: str,
    image_file: UploadFile | None,
    proof_file: UploadFile | None,
    file_name: str,
    video_time: str,
    source_page_url: str,
    original_source: str,
    license_type: str,
    license_status: str | None,
    download_date: str,
    author: str,
    attribution_text: str,
    notes: str,
    image_download_url: str = "",
    changes_made: str = "",
    wayback_url: str = "",
    proof_already_stamped: bool = False,
) -> dict[str, Any]:
    """Box 2: Save licensed image into Licensed_Assets/ + optional proof PNG + atomic DB/CSV/JSON."""
    base = get_projects_root()
    project_dir = resolve_safe_path(project_path, allow_root=False)
    if not project_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")
    norm_proj = project_dir.relative_to(base).as_posix()
    lic_dir = project_licensed_dir(norm_proj, create=True)
    proof_dir = project_proof_dir(norm_proj, create=True)

    if image_file is not None:
        ext_guess = MIME_TO_EXT.get((image_file.content_type or "").lower(), ".jpg")
        stem, ext = sanitize_filename(file_name or image_file.filename or "licensed_image.jpg", fallback_stem="licensed_image", fallback_ext=ext_guess)
        dest_img = unique_path(lic_dir, stem, ext)
        write_upload_atomic(image_file, dest_img)
    elif image_download_url.strip():
        dest_img = download_remote_image(
            image_download_url=image_download_url,
            lic_dir=lic_dir,
            file_name=file_name,
            source_page_url=source_page_url,
        )
    else:
        raise HTTPException(status_code=400, detail="Provide an image file or a valid image download URL.")

    proof_name = ""
    if proof_file is not None:
        proof_dest = _save_optimized_proof(
            proof_file=proof_file,
            proof_dir=proof_dir,
            source_page_url=source_page_url,
            already_stamped=proof_already_stamped,
        )
        proof_name = proof_dest.name

    rel_img = dest_img.relative_to(base).as_posix()
    img_sha = file_sha256(dest_img)

    # Deduplicate: if exact same image SHA-256 already exists in Licensed_Assets/, update that row & remove duplicate file
    existing_same = next(
        (
            r
            for r in list_project_rows(norm_proj)
            if r.get("file_sha256") == img_sha
            and not r.get("file_missing")
            and f"/{LICENSED_SUBDIR}/" in f"/{r.get('rel_path', '')}"
            and r.get("rel_path") != rel_img
            and (base / r["rel_path"]).is_file()
        ),
        None,
    )
    if existing_same:
        dest_img.unlink(missing_ok=True)
        existing_id = existing_same["id"]
        rel_img = existing_same["rel_path"]
        final_name = existing_same["file_name"]
        old_proof = str(existing_same.get("proof_file") or "").strip()
        if proof_name and old_proof and old_proof != proof_name:
            old_p = (proof_dir / Path(old_proof).name).resolve()
            if proof_dir in old_p.parents and old_p.is_file():
                old_p.unlink(missing_ok=True)
        final_proof = proof_name or old_proof
        new_src = source_page_url or existing_same.get("source_page_url", "")
        old_wb = str(existing_same.get("wayback_url") or "").strip()
        if wayback_url:
            final_wb = wayback_url
        elif source_page_url and (not old_wb or old_wb.startswith("https://web.archive.org/save/")):
            final_wb = f"https://web.archive.org/save/{new_src}" if new_src.startswith(("http://", "https://")) else ""
        else:
            final_wb = old_wb
        saved = upsert_row({
            **existing_same,
            "id": existing_id,
            "rel_path": rel_img,
            "file_name": final_name,
            "video_time": video_time or existing_same.get("video_time", ""),
            "source_page_url": new_src,
            "original_source": original_source or existing_same.get("original_source", ""),
            "license_type": license_type or existing_same.get("license_type", ""),
            "license_status": infer_license_status(license_type or existing_same.get("license_type", ""), license_status),
            "download_date": download_date or existing_same.get("download_date") or today_iso(),
            "proof_file": final_proof,
            "author": author or existing_same.get("author", ""),
            "attribution_text": attribution_text or existing_same.get("attribution_text", ""),
            "changes_made": changes_made or existing_same.get("changes_made", ""),
            "wayback_url": final_wb,
            "notes": notes or existing_same.get("notes", ""),
            "file_missing": False,
        })
        backup = sync_hard_backup(norm_proj)
        return {"status": "ok", "deduplicated": True, "row": _enrich_row(saved, norm_proj), "backup": backup}

    # Ensure a working copy also exists in Assets/ for video editing (visible in Media Bin)
    working_asset_rel = copy_working_asset(project_dir, base, dest_img, img_sha)

    saved = upsert_row({
        "project_path": norm_proj,
        "rel_path": rel_img,
        "file_name": dest_img.name,
        "file_sha256": img_sha,
        "media_kind": detect_media_kind(dest_img),
        "video_time": video_time,
        "source_page_url": source_page_url,
        "original_source": original_source,
        "license_type": license_type,
        "license_status": infer_license_status(license_type, license_status),
        "download_date": download_date or today_iso(),
        "proof_file": proof_name,
        "author": author,
        "attribution_text": attribution_text,
        "changes_made": changes_made,
        "wayback_url": wayback_url,
        "notes": notes,
        "file_missing": False,
    })
    backup = sync_hard_backup(norm_proj)
    return {
        "status": "ok",
        "deduplicated": False,
        "working_asset_path": working_asset_rel,
        "row": _enrich_row(saved, norm_proj),
        "backup": backup,
    }


def bulk_update_rows_service(payload: BulkLicenseUpdateRequest) -> dict[str, Any]:
    """Update multiple CSV rows atomically and flush copyright_log.csv + copyright_log.json once."""
    project_dir = resolve_safe_path(payload.project_path, allow_root=False)
    norm_proj = project_dir.relative_to(get_projects_root()).as_posix()
    updated_count = 0
    for item in payload.updates:
        row = get_row_by_id(item.id)
        if not row or row["project_path"] != norm_proj:
            continue
        merged = dict(row)
        patch = item.model_dump(exclude={"id"}, exclude_unset=True)
        for k, v in patch.items():
            merged[k] = "" if v is None else v
        if "license_type" in patch and "license_status" not in patch:
            merged["license_status"] = infer_license_status(merged["license_type"])
        _sync_auto_wayback(merged, row, patch)
        upsert_row(merged)
        updated_count += 1
    backup = sync_hard_backup(norm_proj)
    rows = [_enrich_row(r, norm_proj) for r in list_project_rows(norm_proj)]
    return {"status": "ok", "updated": updated_count, "rows": rows, "backup": backup}


def rename_asset_service(payload: RenameAssetRequest) -> dict[str, Any]:
    """Safely rename the actual image file on disk and atomically refresh DB + CSV/JSON backup."""
    row = get_row_by_id(payload.row_id)
    if not row:
        raise HTTPException(status_code=404, detail="License row not found.")

    base = get_projects_root()
    src = resolve_safe_path(row["rel_path"], allow_root=False)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Image file no longer exists on disk.")

    stem, ext = sanitize_filename(payload.new_name, fallback_stem=src.stem, fallback_ext=src.suffix.lower())
    # Preserve original extension if user omitted it
    if "." not in payload.new_name.strip():
        ext = src.suffix.lower()
    new_name = f"{stem}{ext}"
    dest = (src.parent / new_name).resolve()
    if base not in dest.parents or dest.parent != src.parent:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    if dest != src and dest.exists():
        raise HTTPException(status_code=409, detail=f"A file named '{new_name}' already exists in this folder.")

    if dest != src:
        old_name = src.name
        src.rename(dest)
        # Keep matching working copy in Assets/ synced by name if present with same hash
        assets_dir = (resolve_safe_path(row["project_path"], allow_root=False) / ASSETS_SUBDIR).resolve()
        old_asset = assets_dir / old_name
        new_asset = assets_dir / dest.name
        if old_asset.is_file() and not new_asset.exists() and row.get("file_sha256"):
            if file_sha256(old_asset) == row["file_sha256"]:
                old_asset.rename(new_asset)

    new_rel = dest.relative_to(base).as_posix()
    saved = upsert_row({**row, "rel_path": new_rel, "file_name": dest.name, "file_missing": False})
    backup = sync_hard_backup(saved["project_path"])
    return {"status": "ok", "row": _enrich_row(saved, saved["project_path"]), "backup": backup}


def cleanup_rows_service(payload: CleanupMissingRequest) -> dict[str, Any]:
    """Explicitly remove chosen rows (and optionally their proof screenshots) with user confirmation."""
    project_dir = resolve_safe_path(payload.project_path, allow_root=False)
    norm_proj = project_dir.relative_to(get_projects_root()).as_posix()
    proof_dir = project_proof_dir(norm_proj, create=False)

    removed = 0
    for rid in payload.row_ids:
        row = get_row_by_id(rid)
        if not row or row["project_path"] != norm_proj:
            continue
        if payload.delete_proof_files and row.get("proof_file") and proof_dir.is_dir():
            pf = (proof_dir / Path(row["proof_file"]).name).resolve()
            if proof_dir in pf.parents and pf.is_file():
                pf.unlink(missing_ok=True)
        delete_row_by_id(rid)
        removed += 1

    backup = sync_hard_backup(norm_proj)
    return {"status": "ok", "removed": removed, "backup": backup}


def export_package_service(payload: ExportPackageRequest) -> tuple[bytes, str, str]:
    """Build complete copyright package .zip and optionally save a copy into 06_Exports/."""
    base = get_projects_root()
    project_dir = resolve_safe_path(payload.project_path, allow_root=False)
    norm_proj = project_dir.relative_to(base).as_posix()

    # Reconcile first so package always has latest filenames & fresh CSV/JSON
    list_and_reconcile_service(norm_proj, scope="licensed_and_images")
    rows = list_project_rows(norm_proj)
    sync_hard_backup(norm_proj)

    zip_bytes = build_copyright_package_zip(norm_proj, rows, base, include_images=payload.include_images)
    slug = re.sub(r"[^A-Za-z0-9_-]+", "_", project_dir.name).strip("_") or "project"
    zip_name = f"copyright_package_{slug}_{datetime.now().strftime('%Y%m%d')}.zip"

    saved_rel = ""
    if payload.save_to_exports:
        exports_dir = (project_dir / "06_Exports").resolve()
        if base in exports_dir.parents:
            exports_dir.mkdir(parents=True, exist_ok=True)
            out_path = exports_dir / zip_name
            tmp = out_path.with_name(f".{zip_name}.{uuid.uuid4().hex[:6]}.tmp")
            try:
                tmp.write_bytes(zip_bytes)
                os.replace(tmp, out_path)
                saved_rel = out_path.relative_to(base).as_posix()
            finally:
                if tmp.exists():
                    tmp.unlink(missing_ok=True)

    return zip_bytes, zip_name, saved_rel


def resolve_url_service(raw_url: str) -> dict[str, Any]:
    try:
        return resolve_url_metadata(raw_url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def check_duplicate_url_service(project_path: str, url: str) -> dict[str, Any]:
    project_dir = resolve_safe_path(project_path, allow_root=False)
    norm_proj = project_dir.relative_to(get_projects_root()).as_posix()
    clean = str(url or "").strip().rstrip("/").lower()
    if not clean:
        return {"duplicate": False, "matches": []}
    rows = list_project_rows(norm_proj)
    matches = [
        {"id": r["id"], "file_name": r["file_name"], "license_status": r["license_status"]}
        for r in rows
        if str(r.get("source_page_url") or "").strip().rstrip("/").lower() == clean
    ]
    return {"duplicate": len(matches) > 0, "matches": matches}


def import_timeline_service(
    project_path: str,
    timeline_file: UploadFile,
    subtract_offset_sec: float | None = None,
    apply_changes: bool = False,
) -> dict[str, Any]:
    project_dir = resolve_safe_path(project_path, allow_root=False)
    norm_proj = project_dir.relative_to(get_projects_root()).as_posix()
    raw_bytes = timeline_file.file.read(10 * 1024 * 1024)
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Timeline file is empty.")
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw_bytes.decode("latin-1", errors="ignore")

    rows = list_project_rows(norm_proj)
    result = match_timeline_to_rows(
        raw_text=text,
        filename=timeline_file.filename or "edit_index.csv",
        rows=rows,
        subtract_offset_sec=subtract_offset_sec,
    )

    applied = 0
    backup = None
    if apply_changes and result["matches"]:
        for m in result["matches"]:
            row = get_row_by_id(m["row_id"])
            if not row or row["project_path"] != norm_proj:
                continue
            upsert_row({**row, "video_time": m["new_video_time"]})
            applied += 1
        backup = sync_hard_backup(norm_proj)

    return {
        "status": "ok",
        "applied": applied,
        "backup": backup,
        **result,
    }
