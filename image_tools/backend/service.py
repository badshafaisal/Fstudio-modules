"""Background job runner & safe file handling for Image Tools (single + batch/folder)."""
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any
from fastapi import HTTPException
from backend.app.core.job_queue import job_queue
from backend.app.core.path_guard import (
    get_projects_root,
    resolve_safe_dir,
    resolve_safe_path,
    safe_write_bytes,
    to_project_rel,
)
from backend.app.shared.ffmpeg_client import delete_preview_and_thumb_caches
from backend.app.shared.file_helpers import unique_dest_path
from .converter import INPUT_IMAGE_EXTS, OUTPUT_EXT_MAP, convert_image_to_bytes, probe_image
from .schemas import ImageBatchRequest, ImageOptions, ImageProcessRequest, SourceAction

JOB_NAMESPACE = "image_tools"


def _ensure_not_symlink(rel_path: str, action: SourceAction) -> None:
    if action not in {"trash", "delete"}:
        return
    cleaned = (rel_path or "").strip().replace("\\", "/").strip("/")
    parts = Path(cleaned).parts
    if not parts:
        return
    from backend.app.core.project_mounts import list_project_mounts

    mounts = list_project_mounts()
    if parts[0] in mounts:
        raw_candidate = Path(mounts[parts[0]]["abs_path"]) / Path(*parts[1:])
    else:
        raw_candidate = get_projects_root() / cleaned
    if raw_candidate.is_symlink():
        raise HTTPException(status_code=400, detail="Refusing to trash or delete a symlinked file.")


def _move_to_trash(path: Path, projects_root: Path) -> str:
    if os.name == "nt":
        escaped = str(path).replace("'", "''")
        ps = (
            "Add-Type -AssemblyName Microsoft.VisualBasic; "
            f"[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('{escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')"
        )
        res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=20)
        if res.returncode == 0 and not path.exists():
            return "Moved original to Recycle Bin"
    else:
        gio = shutil.which("gio")
        if gio:
            res = subprocess.run([gio, "trash", str(path)], capture_output=True, text=True, timeout=20)
            if res.returncode == 0 and not path.exists():
                return "Moved original to Trash"

    trash_dir = projects_root / ".fstudio_trash"
    trash_dir.mkdir(parents=True, exist_ok=True)
    target = unique_dest_path(trash_dir, path.stem, path.suffix or ".bak", fallback="trashed")
    shutil.move(str(path), str(target))
    return f"Moved original to .fstudio_trash/{target.name}"


def _is_protected_proof_path(path: Path) -> bool:
    parts = {p.lower() for p in path.parts}
    return "license_proof" in parts or ".fstudio_research" in parts or ".fstudio_trash" in parts


def _resolve_dest_path(source: Path, opts: ImageOptions, custom_name: str = "") -> Path:
    ext = OUTPUT_EXT_MAP[opts.output_format]
    if opts.target_folder and opts.target_folder.strip():
        _, dest_dir = resolve_safe_dir(opts.target_folder.strip())
    else:
        dest_dir = source.parent
    dest_dir.mkdir(parents=True, exist_ok=True)

    stem_raw = Path(custom_name).stem if custom_name.strip() else source.stem
    candidate = dest_dir / f"{stem_raw}{ext}"

    # Never overwrite the source file in place or an unrelated existing file
    if candidate.resolve() == source.resolve():
        suffix = "_compressed" if (opts.target_kb or opts.resize_mode != "none") else "_converted"
        return unique_dest_path(dest_dir, f"{stem_raw}{suffix}", ext, fallback="image")
    if candidate.exists():
        return unique_dest_path(dest_dir, stem_raw, ext, fallback="image")
    return candidate


def _process_one_image(source: Path, opts: ImageOptions, custom_name: str = "") -> dict[str, Any]:
    src_size = source.stat().st_size
    src_rel = to_project_rel(source)
    out_bytes, stats = convert_image_to_bytes(source, opts)
    if not out_bytes:
        raise RuntimeError("Converted image output was empty; original kept.")

    dest = _resolve_dest_path(source, opts, custom_name=custom_name)
    safe_write_bytes(dest, out_bytes)

    if not dest.is_file() or dest.stat().st_size <= 0:
        dest.unlink(missing_ok=True)
        raise RuntimeError("Output file verification failed; original kept.")

    source_note = "Original kept"
    if opts.source_action in {"trash", "delete"} and dest.resolve() != source.resolve():
        if _is_protected_proof_path(source):
            source_note = "Protected proof file kept"
        elif opts.source_action == "trash":
            delete_preview_and_thumb_caches(source, src_rel)
            proj_key = src_rel.split("/", 1)[0]
            try:
                trash_root = resolve_safe_path(proj_key, allow_root=False)
            except Exception:
                trash_root = get_projects_root()
            source_note = _move_to_trash(source, trash_root)
        elif opts.source_action == "delete":
            delete_preview_and_thumb_caches(source, src_rel)
            source.unlink()
            source_note = "Original deleted permanently"

    return {
        "source_path": src_rel,
        "output_file": to_project_rel(dest),
        "output_name": dest.name,
        "input_bytes": src_size,
        "output_bytes": len(out_bytes),
        "width": stats["width"],
        "height": stats["height"],
        "output_format": opts.output_format,
        "source_note": source_note,
    }


def _run_single_job(job_id: str, source: Path, opts: ImageOptions, output_name: str) -> None:
    try:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled.")
            return
        job_queue.update(job_id, status="converting", percent=25.0, detail=f"Converting {source.name} → .{opts.output_format}…")
        res = _process_one_image(source, opts, custom_name=output_name)
        delta_pct = round(((res["output_bytes"] / max(1, res["input_bytes"])) - 1.0) * 100)
        delta = f" ({delta_pct:+d}%)" if delta_pct != 0 else ""
        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            output_file=res["output_file"],
            output_name=res["output_name"],
            input_bytes=res["input_bytes"],
            output_bytes=res["output_bytes"],
            source_note=res["source_note"],
            detail=f"{res['width']}×{res['height']} {opts.output_format.upper()}{delta} · {res['source_note']}",
        )
    except HTTPException as exc:
        job_queue.update(job_id, status="error", error=str(exc.detail), detail=str(exc.detail))
    except Exception as exc:
        job_queue.update(job_id, status="error", error=str(exc), detail=f"Failed: {exc}")
    finally:
        job_queue.finish_cleanup(job_id)


def _run_batch_job(job_id: str, sources: list[Path], opts: ImageOptions) -> None:
    total = len(sources)
    done = 0
    failed = 0
    total_in = 0
    total_out = 0
    last_out = ""
    last_name = ""
    errors: list[str] = []

    try:
        for idx, src in enumerate(sources, start=1):
            if job_queue.is_cancelled(job_id):
                job_queue.update(
                    job_id,
                    status="cancelled",
                    detail=f"Cancelled after {done}/{total} images.",
                )
                return
            pct = round(((idx - 1) / max(1, total)) * 98.0, 1)
            job_queue.update(
                job_id,
                status="converting",
                percent=pct,
                detail=f"[{idx}/{total}] Converting {src.name} → .{opts.output_format}…",
            )
            try:
                res = _process_one_image(src, opts)
                done += 1
                total_in += res["input_bytes"]
                total_out += res["output_bytes"]
                last_out = res["output_file"]
                last_name = res["output_name"]
            except Exception as exc:
                failed += 1
                errors.append(f"{src.name}: {exc}")

        summary = f"Converted {done}/{total} images → .{opts.output_format.upper()}"
        if failed:
            summary += f" ({failed} failed)"
        job_queue.update(
            job_id,
            status="completed" if done > 0 or failed == 0 else "error",
            percent=100.0,
            output_file=last_out,
            output_name=f"{done} image{'s' if done != 1 else ''} (.{opts.output_format})" if total > 1 else last_name,
            input_bytes=total_in,
            output_bytes=total_out,
            converted_count=done,
            failed_count=failed,
            error="; ".join(errors[:3]) if errors else "",
            detail=summary,
        )
    except Exception as exc:
        job_queue.update(job_id, status="error", error=str(exc), detail=f"Batch failed: {exc}")
    finally:
        job_queue.finish_cleanup(job_id)


def start_image_job(payload: ImageProcessRequest) -> dict[str, Any]:
    source = resolve_safe_path(payload.source_path, allow_root=False)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source image file not found.")
    if source.suffix.lower() not in INPUT_IMAGE_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported image file extension: {source.suffix}")
    _ensure_not_symlink(payload.source_path, payload.source_action)
    if payload.source_action == "delete" and not payload.confirm_permanent_delete:
        raise HTTPException(status_code=400, detail="Permanent deletion requires explicit confirmation.")

    src_ext = source.suffix.lstrip(".").upper() or "IMG"
    job = job_queue.create(
        JOB_NAMESPACE,
        {
            "title": f"{source.name} ({src_ext} → {payload.output_format.upper()})",
            "source_path": to_project_rel(source),
            "output_format": payload.output_format,
            "input_bytes": source.stat().st_size,
            "detail": "Queued…",
        },
    )
    job_queue.submit(_run_single_job, job["job_id"], source, payload, payload.output_name)
    return {"status": "queued", "job": job}


def start_image_batch_job(payload: ImageBatchRequest) -> dict[str, Any]:
    if payload.source_action == "delete" and not payload.confirm_permanent_delete:
        raise HTTPException(status_code=400, detail="Permanent deletion requires explicit confirmation.")

    allowed_exts = {
        (e.lower() if e.startswith(".") else f".{e.lower()}")
        for e in (payload.only_extensions or [])
        if e.strip()
    } or INPUT_IMAGE_EXTS

    candidates: list[Path] = []
    seen: set[Path] = set()

    if payload.source_folder and payload.source_folder.strip():
        folder = resolve_safe_path(payload.source_folder.strip(), allow_root=False)
        if not folder.is_dir():
            raise HTTPException(status_code=404, detail="Source folder not found.")
        it = folder.rglob("*") if payload.recursive else folder.iterdir()
        for p in sorted(it, key=lambda x: str(x).lower()):
            if not p.is_file() or p.name.startswith(".") or _is_protected_proof_path(p):
                continue
            if p.suffix.lower() not in INPUT_IMAGE_EXTS:
                continue
            if p.suffix.lower() not in allowed_exts:
                continue
            rp = p.resolve()
            if rp not in seen:
                seen.add(rp)
                candidates.append(p)
    else:
        for rel in payload.source_paths:
            p = resolve_safe_path(rel, allow_root=False)
            if not p.is_file() or p.suffix.lower() not in INPUT_IMAGE_EXTS:
                continue
            if p.suffix.lower() not in allowed_exts:
                continue
            _ensure_not_symlink(rel, payload.source_action)
            rp = p.resolve()
            if rp not in seen:
                seen.add(rp)
                candidates.append(p)

    if not candidates:
        raise HTTPException(status_code=400, detail="No matching images found for batch conversion.")

    total_bytes = sum(p.stat().st_size for p in candidates)
    label = f"Batch {len(candidates)} images → {payload.output_format.upper()}"
    job = job_queue.create(
        JOB_NAMESPACE,
        {
            "title": label,
            "source_path": payload.source_folder or to_project_rel(candidates[0]),
            "output_format": payload.output_format,
            "input_bytes": total_bytes,
            "total_files": len(candidates),
            "detail": f"Queued {len(candidates)} images…",
        },
    )
    job_queue.submit(_run_batch_job, job["job_id"], candidates, payload)
    return {"status": "queued", "count": len(candidates), "job": job}


def list_image_jobs() -> list[dict[str, Any]]:
    return job_queue.list(JOB_NAMESPACE)


def cancel_image_job(job_id: str) -> dict[str, Any]:
    job = job_queue.cancel(job_id, namespace=JOB_NAMESPACE)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {"status": "ok", "job": job}


def clear_image_jobs() -> dict[str, Any]:
    removed = job_queue.clear_finished(JOB_NAMESPACE)
    return {"status": "ok", "removed": removed}
