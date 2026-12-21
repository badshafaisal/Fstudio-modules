import os
from pathlib import Path
import shutil
import subprocess
from typing import Any
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import get_projects_root, resolve_safe_dir, resolve_safe_path, to_project_rel
from backend.app.shared.ffmpeg_client import (
    delete_preview_and_thumb_caches,
    get_portable_env,
    resolve_ffmpeg_exe,
    run_ffmpeg_convert,
)
from backend.app.shared.file_helpers import VIDEO_EXTS, sanitize_stem, unique_dest_path
from .encoder_plan import EncodePlan, build_encode_plan, build_ffmpeg_commands, build_retry_plan
from .prober import detect_capabilities, probe_video
from .schemas import SourceAction, VideoBatchRequest, VideoProcessRequest, VideoToAudioRequest

JOB_NAMESPACE = "tools"
DISK_SAFETY_MARGIN_BYTES = 64_000_000


def _ensure_not_symlink_for_destructive(rel_path: str, action: SourceAction) -> None:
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


def move_to_trash(path: Path, projects_root: Path) -> str:
    """Move a file to OS Trash (gio/Recycle Bin) or atomic same-drive .fstudio_trash fallback."""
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

    # Atomic fallback inside projects_root (same mount -> instant zero-copy)
    trash_dir = projects_root / ".fstudio_trash"
    trash_dir.mkdir(parents=True, exist_ok=True)
    target = unique_dest_path(trash_dir, path.stem, path.suffix or ".bak", fallback="trashed")
    shutil.move(str(path), str(target))
    return f"Moved original to .fstudio_trash/{target.name}"


def _check_free_disk_space(dest_dir: Path, required_bytes: int, needs_two_pass_log: bool) -> None:
    dest_dir.mkdir(parents=True, exist_ok=True)
    free_dest = shutil.disk_usage(dest_dir).free
    need = required_bytes + DISK_SAFETY_MARGIN_BYTES
    if free_dest < need:
        raise HTTPException(
            status_code=507,
            detail=f"Not enough free disk space in destination folder: need ~{need / 1_000_000:.1f} MB, available {free_dest / 1_000_000:.1f} MB.",
        )
    if needs_two_pass_log:
        tmp_root = settings.resolved_cache_dir / "tmp"
        tmp_root.mkdir(parents=True, exist_ok=True)
        free_tmp = shutil.disk_usage(tmp_root).free
        if free_tmp < 32_000_000:
            raise HTTPException(status_code=507, detail="Not enough free disk space in cache/tmp for 2-pass encoding logs.")


def video_to_audio_service(payload: VideoToAudioRequest) -> dict[str, Any]:
    source = resolve_safe_path(payload.source_path)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")
    _ensure_not_symlink_for_destructive(payload.source_path, payload.source_action)
    if payload.source_action == "delete" and not payload.confirm_permanent_delete:
        raise HTTPException(status_code=400, detail="Permanent deletion requires explicit confirmation.")

    base, dest_dir = resolve_safe_dir(payload.target_folder)
    dest_dir.mkdir(parents=True, exist_ok=True)

    ext = ".wav" if payload.format == "audio_wav" else ".mp3"
    dest_file = unique_dest_path(dest_dir, source.stem, ext, fallback="audio")

    try:
        run_ffmpeg_convert(src_file=source, dest_file=dest_file, mode=payload.format)
    except Exception as exc:
        dest_file.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    if not dest_file.is_file() or dest_file.stat().st_size <= 0:
        dest_file.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Audio output file is empty; original was kept.")

    source_note = "Original kept"
    if payload.source_action == "trash" and dest_file.resolve() != source.resolve():
        delete_preview_and_thumb_caches(source, to_project_rel(source))
        source_note = move_to_trash(source, base)
    elif payload.source_action == "delete" and dest_file.resolve() != source.resolve():
        delete_preview_and_thumb_caches(source, to_project_rel(source))
        source.unlink()
        source_note = "Original deleted permanently"

    return {
        "status": "ok",
        "output_file": dest_file.relative_to(base).as_posix(),
        "name": dest_file.name,
        "size": dest_file.stat().st_size,
        "source_note": source_note,
    }


def _run_ffmpeg_pass(
    cmd: list[str],
    expected_duration: float,
    job_id: str,
    pct_start: float,
    pct_end: float,
    label: str,
    status_name: str,
    env: dict[str, str],
    cwd: Path | None = None,
) -> None:
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd) if cwd is not None else None,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    job_queue.set_proc(job_id, proc)
    job_queue.update(job_id, status=status_name, percent=round(pct_start, 1), detail=label)
    try:
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            if job_queue.is_cancelled(job_id):
                terminate_subprocess(proc)
                raise InterruptedError("Cancelled by user.")
            line = raw_line.strip()
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                val_str = line.split("=", 1)[1].strip()
                if val_str.isdigit() and expected_duration > 0:
                    sec = int(val_str) / 1_000_000.0
                    frac = max(0.0, min(1.0, sec / expected_duration))
                    pct = pct_start + (pct_end - pct_start) * frac
                    job_queue.update(job_id, percent=round(pct, 1), detail=f"{label} · {int(frac * 100)}%")
        stderr_out = proc.stderr.read() if proc.stderr else ""
        rc = proc.wait()
        if job_queue.is_cancelled(job_id):
            raise InterruptedError("Cancelled by user.")
        if rc != 0:
            lines = [ln.strip() for ln in (stderr_out or "").splitlines() if ln.strip()]
            key_lines = [
                ln for ln in lines
                if any(k in ln.lower() for k in ("driver", "nvenc api", "minimum required", "error while opening", "not supported", "invalid", "no such"))
                and "task finished with error" not in ln.lower()
                and "terminating thread" not in ln.lower()
            ]
            picked = key_lines[:3] or lines[:3] or [f"FFmpeg exited with code {rc}"]
            raise RuntimeError(" | ".join(picked))
    finally:
        job_queue.set_proc(job_id, None)


def _execute_plan_passes(
    ffmpeg_exe: str,
    source: Path,
    tmp_out: Path,
    plan: EncodePlan,
    passlog: Path,
    job_id: str,
    env: dict[str, str],
    pct_floor: float = 4.0,
    pct_ceil: float = 90.0,
) -> None:
    cmds = build_ffmpeg_commands(ffmpeg_exe, source, tmp_out, plan, passlog)
    status_name = "compressing" if plan.mode == "compress" else "converting"
    span = pct_ceil - pct_floor
    if len(cmds) == 2:
        _run_ffmpeg_pass(cmds[0][1], plan.expected_duration, job_id, pct_floor, pct_floor + span * 0.45, cmds[0][0], status_name, env, cwd=passlog.parent)
        _run_ffmpeg_pass(cmds[1][1], plan.expected_duration, job_id, pct_floor + span * 0.45, pct_ceil, cmds[1][0], status_name, env, cwd=passlog.parent)
    else:
        _run_ffmpeg_pass(cmds[0][1], plan.expected_duration, job_id, pct_floor, pct_ceil, cmds[0][0], status_name, env, cwd=passlog.parent)


def _verify_encoded_output(tmp_out: Path, src_meta: dict[str, Any], plan: EncodePlan) -> dict[str, Any]:
    if not tmp_out.is_file() or tmp_out.stat().st_size <= 0:
        raise RuntimeError("Encoded output file is missing or empty; original was kept.")

    out_meta = probe_video(tmp_out)
    if not out_meta.get("has_video"):
        raise RuntimeError("Encoded output has no valid video stream; original was kept.")

    exp_dur = plan.expected_duration
    out_dur = float(out_meta.get("duration") or 0.0)
    if exp_dur > 0.5 and out_dur > 0:
        tol = max(1.0, exp_dur * 0.12) if plan.sample_10s else max(1.5, exp_dur * 0.025)
        if abs(out_dur - exp_dur) > tol:
            raise RuntimeError(
                f"Output duration mismatch ({out_dur:.2f}s vs expected {exp_dur:.2f}s); original was kept."
            )

    if out_meta.get("audio_count", 0) != plan.kept_audio_tracks:
        raise RuntimeError(
            f"Audio track count mismatch (got {out_meta.get('audio_count', 0)}, expected {plan.kept_audio_tracks}); original was kept."
        )

    if plan.expected_alpha and not out_meta.get("has_alpha"):
        raise RuntimeError("Expected alpha transparency was lost in the output; original was kept.")

    return out_meta


def _finalize_safely(
    tmp_out: Path,
    source: Path,
    dest_dir: Path,
    desired_stem: str,
    ext: str,
    source_action: SourceAction,
    replace_in_place: bool,
    job_id: str,
    projects_root: Path,
) -> tuple[Path, str]:
    """
    Atomically move tmp_out into final destination without ever:
      - deleting the newly written file when source == final_dest
      - overwriting an existing unrelated file when source_action == 'keep' (or when another file shares the name)
    """
    src_resolved = source.resolve()
    can_replace = replace_in_place and source_action in {"trash", "delete"}
    candidate = dest_dir / f"{sanitize_stem(desired_stem, fallback='video')}{ext}"

    if can_replace and candidate.exists() and candidate.resolve() == src_resolved:
        if source_action == "trash":
            backup = source.parent / f"{sanitize_stem(source.stem)}.fstudio_orig_backup_{job_id}{source.suffix}"
            os.replace(str(source), str(backup))
            try:
                os.replace(str(tmp_out), str(candidate))
            except Exception:
                os.replace(str(backup), str(source))
                raise
            note = move_to_trash(backup, projects_root)
            return candidate, note
        # Permanent delete + same path: os.replace atomically replaces source; DO NOT unlink candidate!
        delete_preview_and_thumb_caches(source, to_project_rel(source))
        os.replace(str(tmp_out), str(candidate))
        return candidate, "Replaced original (deleted permanently)"

    # Otherwise never clobber any existing file (including source or an unrelated file of the same name)
    final_dest = unique_dest_path(dest_dir, desired_stem, ext, fallback="video")
    os.replace(str(tmp_out), str(final_dest))

    source_note = "Original kept"
    if source_action == "trash" and final_dest.resolve() != src_resolved:
        delete_preview_and_thumb_caches(source, to_project_rel(source))
        source_note = move_to_trash(source, projects_root)
    elif source_action == "delete" and final_dest.resolve() != src_resolved:
        delete_preview_and_thumb_caches(source, to_project_rel(source))
        source.unlink()
        source_note = "Original deleted permanently"
    return final_dest, source_note


def _run_video_job(job_id: str, req: VideoProcessRequest) -> None:
    work_dir = settings.resolved_cache_dir / "tmp" / f"vtool_{job_id}"
    tmp_out: Path | None = None
    try:
        with job_queue.heavy_slot(job_id):
            source = resolve_safe_path(req.source_path)
            if not source.is_file():
                raise RuntimeError("Source video file no longer exists.")

            # Sample 10s preview NEVER modifies or removes the original file
            eff_action: SourceAction = "keep" if req.sample_10s else req.source_action
            eff_replace = False if req.sample_10s else bool(req.replace_in_place)
            _ensure_not_symlink_for_destructive(req.source_path, eff_action)
            if eff_action == "delete" and not req.confirm_permanent_delete:
                raise RuntimeError("Permanent deletion requires explicit confirmation.")

            base, dest_dir = resolve_safe_dir(req.target_folder or to_project_rel(source.parent))
            dest_dir.mkdir(parents=True, exist_ok=True)

            job_queue.update(job_id, status="verifying", percent=2.0, detail="Probing video metadata...")
            src_meta = probe_video(source)
            caps = detect_capabilities()
            if not caps["ffmpeg_available"]:
                raise RuntimeError("Portable FFmpeg not found in runtime/ffmpeg.")

            plan = build_encode_plan(req, src_meta, caps)
            _check_free_disk_space(dest_dir, plan.estimated_bytes, plan.is_two_pass)

            work_dir.mkdir(parents=True, exist_ok=True)
            passlog = work_dir / "passlog"
            safe_stem = sanitize_stem(req.output_stem or source.stem, fallback="video")
            tmp_out = dest_dir / f".{safe_stem}.fstudio_tmp_{job_id}{plan.ext}"
            portable_ffmpeg = resolve_ffmpeg_exe()
            nvenc_ffmpeg = str(caps.get("nvenc_ffmpeg_exe") or "") or portable_ffmpeg
            active_ffmpeg = nvenc_ffmpeg if plan.is_nvenc else portable_ffmpeg
            if plan.is_nvenc and caps.get("nvenc_source") == "system":
                plan.warnings.append(
                    f"Used system FFmpeg ({Path(nvenc_ffmpeg).name}) for GPU NVENC because bundled portable FFmpeg requires a newer NVIDIA driver."
                )
            env = get_portable_env()

            # Execute (with automatic CPU fallback if NVENC fails at runtime in 'auto' mode)
            try:
                _execute_plan_passes(active_ffmpeg, source, tmp_out, plan, passlog, job_id, env, 4.0, 88.0)
            except InterruptedError:
                raise
            except Exception as exc:
                if plan.is_nvenc and req.engine == "auto":
                    tmp_out.unlink(missing_ok=True)
                    plan = build_encode_plan(req, src_meta, caps, force_cpu=True)
                    plan.warnings.append(f"GPU NVENC failed ({str(exc)[:100]}); automatically fell back to CPU.")
                    job_queue.update(job_id, detail="NVENC unavailable, falling back to CPU...")
                    active_ffmpeg = portable_ffmpeg
                    _execute_plan_passes(active_ffmpeg, source, tmp_out, plan, passlog, job_id, env, 6.0, 88.0)
                else:
                    raise

            # If target MB overshot, run at most 1 proportional retry
            if plan.target_bytes and tmp_out.is_file() and tmp_out.stat().st_size > plan.target_bytes:
                retry_plan = build_retry_plan(plan, tmp_out.stat().st_size)
                if retry_plan is not None:
                    tmp_out.unlink(missing_ok=True)
                    plan = retry_plan
                    _execute_plan_passes(active_ffmpeg, source, tmp_out, plan, passlog, job_id, env, 88.0, 95.0)
                else:
                    plan.warnings.append(
                        f"Output ({tmp_out.stat().st_size / 1_000_000:.2f} MB) slightly exceeded target ({plan.target_bytes / 1_000_000:.2f} MB) at minimum bitrate."
                    )

            job_queue.update(job_id, status="verifying", percent=96.0, detail="Verifying output streams...")
            out_meta = _verify_encoded_output(tmp_out, src_meta, plan)
            out_size = int(out_meta["size_bytes"])
            src_size = int(src_meta["size_bytes"])

            # Anti-bloat guard for compression
            if plan.is_lossy_compress and not plan.allow_larger and out_size >= src_size:
                raise RuntimeError(
                    f"Compressed output ({out_size / 1_000_000:.2f} MB) is not smaller than original ({src_size / 1_000_000:.2f} MB). Original was kept; enable 'Allow larger output' or lower target MB."
                )

            if eff_replace and eff_action in {"trash", "delete"} and not req.output_stem:
                desired_stem = source.stem
            elif req.output_stem:
                desired_stem = req.output_stem
            else:
                desired_stem = f"{source.stem}{plan.suffix}"

            final_dest, source_note = _finalize_safely(
                tmp_out, source, dest_dir, desired_stem, plan.ext, eff_action, eff_replace, job_id, base
            )
            tmp_out = None  # already moved

            saved_bytes = max(0, src_size - out_size) if not plan.sample_10s else 0
            saved_pct = round((saved_bytes / src_size) * 100.0, 1) if (src_size > 0 and not plan.sample_10s) else 0.0
            rel_out = final_dest.relative_to(base).as_posix()

            detail_parts = [f"{src_size / 1_000_000:.2f} → {out_size / 1_000_000:.2f} MB"]
            if saved_pct > 0:
                detail_parts.append(f"saved {saved_pct:.1f}%")
            if plan.sample_10s:
                detail_parts.append("10s sample")
            detail_parts.append(source_note)

            job_queue.update(
                job_id,
                status="completed",
                percent=100.0,
                detail=" · ".join(detail_parts),
                output_file=rel_out,
                output_name=final_dest.name,
                output_size=out_size,
                source_size=src_size,
                saved_bytes=saved_bytes,
                saved_pct=saved_pct,
                source_note=source_note,
                warnings=plan.warnings,
                has_alpha=bool(out_meta.get("has_alpha")),
                audio_count=int(out_meta.get("audio_count") or 0),
                encoder=plan.ffmpeg_video_encoder,
            )
    except InterruptedError as exc:
        if not job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail=str(exc))
    except HTTPException as exc:
        job_queue.update(job_id, status="error", error=str(exc.detail), detail=str(exc.detail))
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail=str(exc))
    finally:
        if tmp_out is not None:
            tmp_out.unlink(missing_ok=True)
        shutil.rmtree(work_dir, ignore_errors=True)
        job_queue.finish_cleanup(job_id)


def start_video_job(req: VideoProcessRequest) -> dict[str, Any]:
    source = resolve_safe_path(req.source_path)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source video file not found.")
    eff_action: SourceAction = "keep" if req.sample_10s else req.source_action
    _ensure_not_symlink_for_destructive(req.source_path, eff_action)
    if eff_action == "delete" and not req.confirm_permanent_delete:
        raise HTTPException(status_code=400, detail="Permanent deletion requires explicit confirmation.")

    base, dest_dir = resolve_safe_dir(req.target_folder or to_project_rel(source.parent))
    caps = detect_capabilities()
    if not caps["ffmpeg_available"]:
        raise HTTPException(status_code=503, detail="Portable FFmpeg not found in runtime/ffmpeg.")
    src_meta = probe_video(source)
    plan = build_encode_plan(req, src_meta, caps)
    _check_free_disk_space(dest_dir, plan.estimated_bytes, plan.is_two_pass)

    record = job_queue.create(
        JOB_NAMESPACE,
        {
            "title": f"{'Sample 10s · ' if req.sample_10s else ''}{source.name}",
            "mode": req.mode,
            "source_path": req.source_path,
            "source_name": source.name,
            "source_size": int(src_meta["size_bytes"]),
            "target_folder": dest_dir.relative_to(base).as_posix() if dest_dir != base else "",
            "container": plan.container,
            "codec": plan.codec,
            "encoder": plan.ffmpeg_video_encoder,
            "source_action": eff_action,
            "sample_10s": plan.sample_10s,
            "detail": f"Queued ({plan.container.upper()} · {plan.ffmpeg_video_encoder})",
            "warnings": plan.warnings,
            "output_file": "",
            "output_name": "",
            "output_size": 0,
            "saved_bytes": 0,
            "saved_pct": 0.0,
            "source_note": "",
        },
    )
    job_queue.submit(_run_video_job, record["job_id"], req)
    return record


def start_batch_jobs(req: VideoBatchRequest) -> dict[str, Any]:
    paths: list[str] = list(req.source_paths)
    if req.folder_path.strip():
        base, folder = resolve_safe_dir(req.folder_path)
        if not folder.is_dir():
            raise HTTPException(status_code=404, detail="Selected folder not found.")
        for child in sorted(folder.rglob("*")):
            if child.is_file() and not child.is_symlink() and child.suffix.lower() in VIDEO_EXTS:
                if ".fstudio_trash" in child.parts or ".fstudio_tmp_" in child.name or ".fstudio_orig_backup_" in child.name:
                    continue
                rel = child.relative_to(base).as_posix()
                if rel not in paths:
                    paths.append(rel)

    if not paths:
        raise HTTPException(status_code=400, detail="No video files selected for batch processing.")

    queued: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    opts = req.model_dump(exclude={"source_paths", "folder_path"})
    for rel_path in paths[:200]:
        try:
            job = start_video_job(VideoProcessRequest(source_path=rel_path, **opts))
            queued.append(job)
        except HTTPException as exc:
            skipped.append({"path": rel_path, "reason": str(exc.detail)})

    return {"queued_count": len(queued), "skipped_count": len(skipped), "jobs": queued, "skipped": skipped}


def list_video_jobs() -> list[dict[str, Any]]:
    return job_queue.list(JOB_NAMESPACE)


def cancel_video_job(job_id: str) -> dict[str, Any]:
    job = job_queue.cancel(job_id, JOB_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Video tool job not found.")
    return job


def clear_video_jobs() -> dict[str, Any]:
    return {"cleared": job_queue.clear_finished(JOB_NAMESPACE)}
