from math import gcd
from pathlib import Path
import shutil
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.job_queue import job_queue
from backend.app.core.path_guard import resolve_safe_dir, resolve_safe_path, safe_write_bytes, safe_write_text, to_project_rel
from backend.app.shared.ffmpeg_client import (
    generate_minimal_preview_mp4,
    preview_cache_path,
    probe_duration_seconds,
    probe_media_info,
)
from backend.app.shared.file_helpers import sanitize_stem, unique_dest_path
from backend.app.shared.gpu_detect import active_compute_device, get_cuda_device_count
from .alpha_export import check_alpha_render_support, render_alpha_mov, render_burned_mp4
from .ass_builder import build_srt
from .draft_cache import DRAFT_SUFFIX, build_draft, load_draft_by_rel_path, save_draft_file
from .presets_repo import get_preset, list_presets
from .schemas import (
    ExportSubtitlesRequest,
    SaveDraftRequest,
    SubtitleDraft,
    SubtitleStyleConfig,
    TranscribeRequest,
)
from .sfx_engine import draft_has_sfx_enabled, render_sfx_wav
from .transcriber import (
    SUPPORTED_LANGUAGES,
    extract_audio_16k_wav,
    list_all_whisper_models,
    list_cached_whisper_models,
    transcribe_wav_file,
)

SUBTITLE_NAMESPACE = "subtitles"
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac", ".opus"}
MEDIA_EXTS = VIDEO_EXTS | AUDIO_EXTS


def _format_aspect_label(width: int, height: int) -> str:
    if width <= 0 or height <= 0:
        return "16:9"
    ratio = width / height
    known = [
        (16 / 9, "16:9"),
        (9 / 16, "9:16"),
        (1.0, "1:1"),
        (4 / 5, "4:5"),
        (5 / 4, "5:4"),
        (4 / 3, "4:3"),
        (3 / 4, "3:4"),
        (21 / 9, "21:9"),
    ]
    for target, label in known:
        tol = 0.06 if label == "21:9" else 0.025
        if abs(ratio - target) <= tol:
            return label
    g = gcd(width, height)
    rw, rh = width // g, height // g
    if rw <= 32 and rh <= 32:
        return f"{rw}:{rh}"
    return f"{ratio:.2f}:1"


def get_media_meta_service(rel_path: str) -> dict:
    """Probe native resolution, aspect ratio, fps & duration so videos auto-lock canvas ratio."""
    target = resolve_safe_path(rel_path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")
    ext = target.suffix.lower()
    if ext not in MEDIA_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported media file '{ext}'.")

    info = probe_media_info(target)
    width = int(info.get("width") or 0)
    height = int(info.get("height") or 0)
    is_video = ext in VIDEO_EXTS and width > 0 and height > 0
    raw_fps = info.get("fps")
    fps = int(round(float(raw_fps))) if raw_fps else 30
    fps = max(15, min(120, fps))
    duration = float(info.get("duration") or 0.0)
    if duration <= 0:
        duration = probe_duration_seconds(target)

    return {
        "path": rel_path,
        "name": target.name,
        "kind": "video" if is_video else "audio",
        "is_video": is_video,
        "auto_ratio": is_video,
        "width": width if is_video else 1920,
        "height": height if is_video else 1080,
        "aspect_label": _format_aspect_label(width, height) if is_video else "16:9",
        "fps": fps,
        "duration": round(duration, 3),
        "video_codec": info.get("video_codec"),
        "audio_codec": info.get("audio_codec"),
    }


def get_subtitles_status() -> dict:
    try:
        import faster_whisper

        fw_version = getattr(faster_whisper, "__version__", "installed")
        fw_ok = True
    except Exception:
        fw_version = ""
        fw_ok = False

    alpha_caps = check_alpha_render_support()
    device = active_compute_device()
    return {
        "ready": fw_ok,
        "faster_whisper_version": fw_version,
        "compute_device": device,
        "cuda_devices": get_cuda_device_count(),
        "compute_type": "int8_float16" if device == "cuda" else "int8",
        "alpha_mov_ready": alpha_caps["ready"],
        "libass": alpha_caps["libass"],
        "prores_4444": alpha_caps["prores_4444"],
        "cached_models": list_cached_whisper_models(),
        "models": list_all_whisper_models(),
        "languages": SUPPORTED_LANGUAGES,
    }


def _resolve_default_subtitles_folder(source_rel_path: str, explicit_target: str) -> tuple[Path, Path]:
    if explicit_target and explicit_target.strip():
        return resolve_safe_dir(explicit_target.strip())
    parts = [p for p in source_rel_path.replace("\\", "/").split("/") if p]
    if parts:
        project_root = parts[0]
        return resolve_safe_dir(f"{project_root}/05_Subtitles")
    return resolve_safe_dir("")


def _write_srt_file(draft: SubtitleDraft, dest_srt: Path) -> str:
    safe_write_text(dest_srt, build_srt(draft))
    return to_project_rel(dest_srt)


def _load_presets_map() -> dict[int, SubtitleStyleConfig]:
    items = list_presets()
    out: dict[int, SubtitleStyleConfig] = {}
    for p in items:
        try:
            out[int(p["id"])] = SubtitleStyleConfig.model_validate(p["config"])
        except Exception:
            pass
    return out


def _run_with_heavy_slot(fn, job_id: str, *args) -> None:
    try:
        with job_queue.heavy_slot(job_id):
            fn(job_id, *args)
    except InterruptedError:
        if not job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled while waiting.")
        job_queue.finish_cleanup(job_id)


def _execute_subtitle_exports(
    job_id: str,
    draft: SubtitleDraft,
    src_path: Path,
    dest_dir: Path,
    work_dir: Path,
    stem: str,
    *,
    export_mode: str,
    alpha_codec: str,
    render_engine: str,
    embed_sfx: bool,
    export_sfx_separate: bool,
    pct_base: float,
) -> dict[str, str]:
    """Shared export runner for SRT, Alpha .mov (+ optional PCM SFX), Burned .mp4 (+ optional SFX mix), and Standalone SFX .wav."""
    wants_mov = export_mode in {"mov", "both"}
    wants_mp4 = export_mode == "mp4_burned"
    wants_srt = export_mode in {"srt", "both"}
    wants_sfx_only = export_mode == "sfx_only"

    srt_rel = ""
    mov_rel = ""
    mp4_rel = ""
    sfx_rel = ""

    presets_map = _load_presets_map() if (wants_mov or wants_mp4 or wants_sfx_only or export_sfx_separate) else None
    sfx_enabled = draft_has_sfx_enabled(draft, presets_map)
    need_sfx_wav = (
        wants_sfx_only
        or (export_sfx_separate and sfx_enabled)
        or ((wants_mov or wants_mp4) and embed_sfx and sfx_enabled)
    )
    tmp_sfx_wav: Path | None = None
    if need_sfx_wav:
        job_queue.update(job_id, status="exporting", percent=pct_base + 1.0, detail="Synthesizing synced keyboard SFX track...")
        tmp_sfx_wav = work_dir / "keyboard_sfx.wav"
        render_sfx_wav(draft, tmp_sfx_wav, presets_by_id=presets_map, force_enable=wants_sfx_only)
        if wants_sfx_only or export_sfx_separate:
            dest_sfx = unique_dest_path(dest_dir, f"{stem}_sfx", ".wav")
            safe_write_bytes(dest_sfx, tmp_sfx_wav.read_bytes())
            sfx_rel = to_project_rel(dest_sfx)

    if wants_srt:
        job_queue.update(job_id, status="exporting", percent=pct_base + 2.0, detail="Writing .srt subtitle file...")
        dest_srt = unique_dest_path(dest_dir, stem, ".srt")
        srt_rel = _write_srt_file(draft, dest_srt)

    embed_sfx_path = tmp_sfx_wav if (embed_sfx and sfx_enabled) else None
    span = max(10.0, 96.0 - (pct_base + 4.0))

    if wants_mov:
        codec_label = "PNG Alpha .mov" if alpha_codec == "png_mov" else "ProRes 4444 .mov"
        job_queue.update(
            job_id,
            status="rendering",
            percent=pct_base + 4.0,
            detail=f"Rendering transparent {codec_label}{' + SFX' if embed_sfx_path else ''}...",
        )
        dest_mov = unique_dest_path(dest_dir, f"{stem}_subs", ".mov")
        used_engine = render_alpha_mov(
            draft,
            dest_mov,
            work_dir=work_dir / "alpha",
            alpha_codec=alpha_codec,
            render_engine=render_engine,
            presets_by_id=presets_map,
            sfx_wav=embed_sfx_path,
            on_progress=lambda pct: job_queue.update(
                job_id,
                percent=round(pct_base + 4.0 + (pct / 100.0) * span, 1),
                detail=f"Rendering transparent .mov ({int(pct)}%)...",
            ),
            on_proc=lambda p: job_queue.set_proc(job_id, p),
            is_cancelled=lambda: job_queue.is_cancelled(job_id),
        )
        mov_rel = to_project_rel(dest_mov)
        job_queue.update(job_id, percent=97.5, detail=f"Creating preview proxy ({used_engine})...")
        generate_minimal_preview_mp4(dest_mov, preview_cache_path(mov_rel))

    if wants_mp4:
        job_queue.update(
            job_id,
            status="rendering",
            percent=pct_base + 4.0,
            detail=f"Rendering burned-in .mp4{' + SFX' if embed_sfx_path else ''}...",
        )
        dest_mp4 = unique_dest_path(dest_dir, f"{stem}_subtitled", ".mp4")
        render_burned_mp4(
            draft,
            src_path,
            dest_mp4,
            work_dir=work_dir / "mp4",
            presets_by_id=presets_map,
            sfx_wav=embed_sfx_path,
            on_progress=lambda pct: job_queue.update(
                job_id,
                percent=round(pct_base + 4.0 + (pct / 100.0) * span, 1),
                detail=f"Rendering burned-in .mp4 ({int(pct)}%)...",
            ),
            on_proc=lambda p: job_queue.set_proc(job_id, p),
            is_cancelled=lambda: job_queue.is_cancelled(job_id),
        )
        mp4_rel = to_project_rel(dest_mp4)

    return {"srt_file": srt_rel, "mov_file": mov_rel, "mp4_file": mp4_rel, "sfx_file": sfx_rel}


def _run_transcribe_job(job_id: str, payload: TranscribeRequest) -> None:
    work_dir = settings.resolved_cache_dir / "tmp" / f"sub_{job_id}"
    work_dir.mkdir(parents=True, exist_ok=True)

    try:
        src_path = resolve_safe_path(payload.source_path, allow_root=False)
        if not src_path.is_file():
            raise RuntimeError("Source audio/video file not found.")

        _, dest_dir = _resolve_default_subtitles_folder(payload.source_path, payload.target_folder)
        dest_dir.mkdir(parents=True, exist_ok=True)
        rel_source = to_project_rel(src_path)

        meta = get_media_meta_service(payload.source_path)
        is_video_auto = bool(meta["is_video"])
        canvas_w = int(meta["width"]) if is_video_auto else int(payload.canvas_width or 1920)
        canvas_h = int(meta["height"]) if is_video_auto else int(payload.canvas_height or 1080)
        fps = int(meta["fps"]) if is_video_auto else int(payload.fps or 30)

        active_style = payload.style
        if payload.preset_id is not None:
            pr = get_preset(payload.preset_id)
            if pr is not None:
                active_style = SubtitleStyleConfig.model_validate(pr["config"])

        job_queue.update(job_id, status="extracting", percent=4.0, detail="Extracting 16kHz audio...")
        duration = float(meta["duration"] or 0.0) or probe_duration_seconds(src_path)
        wav_path = work_dir / "audio_16k.wav"
        extract_audio_16k_wav(
            src_path,
            wav_path,
            on_proc=lambda p: job_queue.set_proc(job_id, p),
            is_cancelled=lambda: job_queue.is_cancelled(job_id),
        )
        if duration <= 0:
            duration = probe_duration_seconds(wav_path)

        whisper_end_pct = 62.0 if payload.export_mode in {"mov", "both", "mp4_burned"} else 90.0
        job_queue.update(job_id, status="transcribing", percent=10.0, detail=f"Loading Whisper ({payload.model})...")
        result = transcribe_wav_file(
            wav_path,
            model_size=payload.model,
            language=payload.language,
            duration_hint=duration,
            on_stage=lambda msg: job_queue.update(job_id, detail=msg),
            on_progress=lambda pct: job_queue.update(
                job_id,
                percent=round(10.0 + (pct / 100.0) * (whisper_end_pct - 10.0), 1),
            ),
            is_cancelled=lambda: job_queue.is_cancelled(job_id),
        )
        if job_queue.is_cancelled(job_id):
            return

        draft = build_draft(
            source_rel_path=rel_source,
            duration=result["duration"] or duration,
            language=result["language"],
            model=payload.model,
            raw_segments=result["segments"],
            max_words_per_cue=payload.max_words_per_cue,
            canvas_width=canvas_w,
            canvas_height=canvas_h,
            fps=fps,
            style=active_style,
            auto_ratio=is_video_auto,
        )
        stem = sanitize_stem(payload.output_stem or src_path.stem, fallback="subtitles")
        rel_draft = save_draft_file(draft, dest_dir / f"{stem}{DRAFT_SUFFIX}")

        out = _execute_subtitle_exports(
            job_id, draft, src_path, dest_dir, work_dir, stem,
            export_mode=payload.export_mode, alpha_codec=payload.alpha_codec,
            render_engine=payload.render_engine, embed_sfx=payload.embed_sfx,
            export_sfx_separate=payload.export_sfx_separate, pct_base=whisper_end_pct,
        )
        if job_queue.is_cancelled(job_id):
            return

        outputs = [x for x in (out["mp4_file"], out["mov_file"], out["sfx_file"], out["srt_file"]) if x]
        summary_detail = (
            f"{len(draft.segments)} cues · {result['language'].upper()} · "
            f"{result['device_used'].upper()} ({result['compute_type']})"
        )
        job_queue.update(
            job_id, status="completed", percent=100.0, detail=summary_detail,
            draft_path=rel_draft, **out, output_file=outputs[0] if outputs else rel_draft,
            detected_language=result["language"], segment_count=len(draft.segments),
        )
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", error="")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail=str(exc))
    finally:
        job_queue.finish_cleanup(job_id)
        shutil.rmtree(work_dir, ignore_errors=True)


def _run_export_job(
    job_id: str,
    draft: SubtitleDraft,
    draft_rel_path: str,
    target_folder: str,
    output_stem: str,
    export_mode: str,
    alpha_codec: str = "prores_4444",
    render_engine: str = "auto",
    embed_sfx: bool = True,
    export_sfx_separate: bool = False,
) -> None:
    work_dir = settings.resolved_cache_dir / "tmp" / f"sub_exp_{job_id}"
    work_dir.mkdir(parents=True, exist_ok=True)
    try:
        _, dest_dir = _resolve_default_subtitles_folder(draft.source_path, target_folder)
        dest_dir.mkdir(parents=True, exist_ok=True)

        rel_draft = draft_rel_path
        if draft_rel_path:
            draft_disk = resolve_safe_path(draft_rel_path, allow_root=False)
            rel_draft = save_draft_file(draft, draft_disk)

        src_abs = resolve_safe_path(draft.source_path, allow_root=False) if draft.source_path else Path("")
        fallback_stem = Path(draft.source_path).stem if draft.source_path else "subtitles"
        stem = sanitize_stem(output_stem or fallback_stem, fallback="subtitles")

        out = _execute_subtitle_exports(
            job_id, draft, src_abs, dest_dir, work_dir, stem,
            export_mode=export_mode, alpha_codec=alpha_codec,
            render_engine=render_engine, embed_sfx=embed_sfx,
            export_sfx_separate=export_sfx_separate, pct_base=14.0,
        )
        if job_queue.is_cancelled(job_id):
            return

        outputs = [x for x in (out["mp4_file"], out["mov_file"], out["sfx_file"], out["srt_file"]) if x]
        job_queue.update(
            job_id, status="completed", percent=100.0, detail="Export completed",
            draft_path=rel_draft, **out, output_file=outputs[0] if outputs else rel_draft,
            segment_count=len(draft.segments),
        )
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", error="")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail=str(exc))
    finally:
        job_queue.finish_cleanup(job_id)
        shutil.rmtree(work_dir, ignore_errors=True)


def start_transcribe_service(payload: TranscribeRequest) -> dict:
    src = resolve_safe_path(payload.source_path, allow_root=False)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Source audio/video file not found.")
    if src.suffix.lower() not in MEDIA_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media file '{src.suffix}'. Drop an audio or video clip.",
        )

    job = job_queue.create(
        SUBTITLE_NAMESPACE,
        {
            "kind": "transcribe",
            "title": src.name,
            "source_path": payload.source_path,
            "model": payload.model,
            "export_mode": payload.export_mode,
            "detail": "Queued for Whisper...",
            "draft_path": "",
            "srt_file": "",
            "mov_file": "",
            "output_file": "",
            "detected_language": "",
            "segment_count": 0,
        },
    )
    job_queue.submit(_run_with_heavy_slot, _run_transcribe_job, job["job_id"], payload)
    return job


def start_export_service(payload: ExportSubtitlesRequest) -> dict:
    draft = payload.draft
    draft_rel = (payload.draft_path or "").strip()
    if draft is None:
        if not draft_rel:
            raise HTTPException(status_code=400, detail="Provide either draft JSON or draft_path.")
        _, draft = load_draft_by_rel_path(draft_rel)

    if not draft.segments:
        raise HTTPException(status_code=400, detail="Subtitle draft has no segments to export.")

    if payload.timeline_mode is not None:
        draft = draft.model_copy(update={"timeline_mode": payload.timeline_mode})
    if payload.render_ranges is not None:
        draft = draft.model_copy(update={"render_ranges": payload.render_ranges})

    title = payload.output_stem.strip() or Path(draft.source_path or "subtitles").stem
    job = job_queue.create(
        SUBTITLE_NAMESPACE,
        {
            "kind": "export",
            "title": title,
            "source_path": draft.source_path,
            "model": draft.model,
            "export_mode": payload.export_mode,
            "detail": "Queued for export...",
            "draft_path": draft_rel,
            "srt_file": "",
            "mov_file": "",
            "mp4_file": "",
            "sfx_file": "",
            "output_file": "",
            "detected_language": draft.language,
            "segment_count": len(draft.segments),
        },
    )
    job_queue.submit(
        _run_with_heavy_slot,
        _run_export_job,
        job["job_id"],
        draft,
        draft_rel,
        payload.target_folder,
        payload.output_stem,
        payload.export_mode,
        payload.alpha_codec,
        payload.render_engine,
        payload.embed_sfx,
        payload.export_sfx_separate,
    )
    return job


def load_draft_service(rel_path: str) -> dict:
    target, draft = load_draft_by_rel_path(rel_path)
    return {
        "draft_path": to_project_rel(target),
        "draft": draft.model_dump(),
    }


def save_draft_service(payload: SaveDraftRequest) -> dict:
    target = resolve_safe_path(payload.draft_path, allow_root=False)
    rel = save_draft_file(payload.draft, target)
    return {"saved": True, "draft_path": rel}


def list_subtitle_jobs() -> list[dict]:
    return job_queue.list(namespace=SUBTITLE_NAMESPACE)


def cancel_subtitle_job(job_id: str) -> dict:
    job = job_queue.cancel(job_id, namespace=SUBTITLE_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Subtitle job not found.")
    return job


def clear_finished_subtitle_jobs() -> dict:
    removed = job_queue.clear_finished(namespace=SUBTITLE_NAMESPACE)
    return {"cleared": removed}
