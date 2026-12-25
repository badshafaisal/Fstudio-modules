"""Core service orchestration for VoxCPM2 Studio (status, cloning toolkit, jobs, profiles)."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from typing import Any
from fastapi import HTTPException, UploadFile
from backend.app.core.config import settings
from backend.app.core.database import delete_app_setting, get_app_setting, set_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import resolve_safe_dir, resolve_safe_path, safe_write_bytes, to_project_rel
from backend.app.shared.ffmpeg_client import get_portable_env, probe_duration_seconds, resolve_ffmpeg_exe
from backend.app.shared.file_helpers import sanitize_stem, unique_dest_path
from backend.app.shared.gpu_detect import (
    get_compute_preferences,
    probe_nvidia_gpu,
    resolve_effective_device,
    resolve_effective_threads,
)
from backend.app.shared.hardware_probe import probe_hardware
from backend.app.shared.model_resolver import list_installed_voxcpm_models
from .installer import (
    VOXCPM2_REPO_ID,
    WORKER_SCRIPT,
    build_voxcpm_env,
    get_disk_usage_mb,
    get_installed_voxcpm_version,
    is_engine_installed,
    is_voxcpm_v2_installed,
    run_install_engine_job,
    uninstall_voxcpm_engine,
)
from .profiles_repo import delete_profile, list_profiles, save_profile
from .schemas import (
    GenerateVoxCpmRequest,
    TranscribeRefRequest,
    VoiceProfileCreateRequest,
    VoxCpmSettingsRequest,
)

VOXCPM_NAMESPACE = "voxcpm2"
ALLOWED_REF_EXTS = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".aac", ".webm"}
MAX_REF_UPLOAD_BYTES = 80 * 1024 * 1024
PAUSE_TAGS = ["[pause 0.5s]", "[pause 1s]", "[pause 1.5s]", "[pause 2s]"]
CATALOG_MODELS = [
    {"id": "voxcpm2", "variant": "voxcpm2", "label": "VoxCPM2 (2B · 48kHz Studio · 30 Langs)", "size_mb": 4960},
    {"id": "voxcpm1.5", "variant": "voxcpm1.5", "label": "VoxCPM 1.5 (800M · 44.1kHz · Fast 6GB)", "size_mb": 1950},
]


def _get_hf_token() -> str:
    saved = get_app_setting("hf_token")
    if saved is not None and saved.strip():
        return saved.strip()
    return (settings.hf_token or "").strip()


def _whisper_available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        from backend.app.shared.model_resolver import list_installed_whisper_ids

        return len(list_installed_whisper_ids()) > 0
    except Exception:
        return False


def get_voxcpm_status_service() -> dict[str, Any]:
    gpu = probe_nvidia_gpu()
    jobs = job_queue.list(VOXCPM_NAMESPACE)
    active_install = next(
        (j for j in jobs if j.get("kind") == "install" and j.get("status") in {"queued", "installing"}),
        None,
    )
    compute = get_compute_preferences()
    installed_models = list_installed_voxcpm_models()
    vram_mb = int(gpu.get("vram_mb") or 0)
    recommend_low_vram = vram_mb <= 9000
    installed_ver = get_installed_voxcpm_version()
    engine_outdated = bool(installed_ver and not is_voxcpm_v2_installed())
    return {
        "gpu": gpu,
        "hardware": probe_hardware(),
        "compute": compute,
        "effective_device": resolve_effective_device(),
        "effective_threads": resolve_effective_threads(compute["cpu_threads"]),
        "engine_installed": is_engine_installed(),
        "engine_outdated": engine_outdated,
        "voxcpm_version": installed_ver,
        "model_cached": len(installed_models) > 0,
        "installed_models": installed_models,
        "catalog_models": CATALOG_MODELS,
        "model_repo": VOXCPM2_REPO_ID,
        "disk_usage": get_disk_usage_mb(),
        "has_hf_token": bool(_get_hf_token()),
        "active_install_job": active_install,
        "pause_tags": PAUSE_TAGS,
        "can_auto_transcribe_ref": _whisper_available(),
        "recommend_low_vram": recommend_low_vram,
        "profiles": list_profiles(),
    }


def update_voxcpm_settings_service(payload: VoxCpmSettingsRequest) -> dict[str, Any]:
    if payload.hf_token is not None:
        cleaned = payload.hf_token.strip()
        set_app_setting("hf_token", cleaned) if cleaned else delete_app_setting("hf_token")
    if payload.preferred_compute_device is not None:
        set_app_setting("preferred_compute_device", payload.preferred_compute_device)
    if payload.cpu_threads is not None:
        set_app_setting("cpu_threads", str(payload.cpu_threads))
    compute = get_compute_preferences()
    return {
        "has_hf_token": bool(_get_hf_token()),
        "compute": compute,
        "effective_device": resolve_effective_device(),
    }


def start_install_voxcpm_service(model_id: str = "voxcpm2") -> dict[str, Any]:
    variant = "voxcpm1.5" if "1.5" in (model_id or "").lower() else "voxcpm2"
    v_label = "VoxCPM 1.5 (800M)" if variant == "voxcpm1.5" else "VoxCPM2 (2B · 48kHz)"
    existing = next(
        (j for j in job_queue.list(VOXCPM_NAMESPACE) if j.get("kind") == "install" and j.get("status") in {"queued", "installing"}),
        None,
    )
    if existing:
        return existing
    job = job_queue.create(
        VOXCPM_NAMESPACE,
        {
            "kind": "install",
            "title": f"Install {v_label}",
            "stage": "queued",
            "detail": f"Preparing isolated runtime/venv-voxcpm/ & {v_label}...",
            "output_file": "",
        },
    )
    job_queue.submit(run_install_engine_job, job["job_id"], _get_hf_token(), model_variant=variant)
    return job


def uninstall_voxcpm_service(remove_models: bool = True) -> dict[str, Any]:
    running = [
        j
        for j in job_queue.list(VOXCPM_NAMESPACE)
        if j.get("status") in {"queued", "waiting", "installing", "loading", "generating"}
    ]
    if running:
        raise HTTPException(status_code=409, detail="Cancel active VoxCPM2 jobs before uninstalling.")
    res = uninstall_voxcpm_engine(remove_models=remove_models)
    return {"status": "ok", **res}


def probe_reference_audio_service(rel_path: str) -> dict[str, Any]:
    target = resolve_safe_path(rel_path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Reference audio clip not found.")
    duration = round(probe_duration_seconds(target, get_portable_env()), 2)
    if duration <= 0:
        status, msg = "too_short", "Could not read audio duration."
    elif duration < 3.0:
        status, msg = "too_short", f"Clip is {duration:.1f}s — use 5–20s of clean speech for best cloning."
    elif duration > 35.0:
        status, msg = "long", f"Clip is {duration:.1f}s — set Start/End trim (e.g. 0s → 15s) to save VRAM & improve likeness."
    else:
        status, msg = "ok", f"Clean {duration:.1f}s reference ready for cloning."
    return {
        "path": to_project_rel(target),
        "name": target.name,
        "duration": duration,
        "status": status,
        "message": msg,
    }


def upload_reference_audio_service(project_path: str, file: UploadFile) -> dict[str, Any]:
    proj_dir = resolve_safe_path(project_path, allow_root=False)
    if not proj_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")
    refs_dir = proj_dir / "03_Audio" / "Voice_References"
    refs_dir.mkdir(parents=True, exist_ok=True)

    raw_name = file.filename or "voice_ref.wav"
    ext = Path(raw_name).suffix.lower()
    if ext not in ALLOWED_REF_EXTS:
        ext = ".wav"
    data = file.file.read(MAX_REF_UPLOAD_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
    if len(data) > MAX_REF_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Reference audio exceeds 80 MB limit.")

    stem = sanitize_stem(Path(raw_name).stem, fallback="voice_ref")
    dest = unique_dest_path(refs_dir, stem, ext, fallback="voice_ref")
    safe_write_bytes(dest, data)
    return probe_reference_audio_service(to_project_rel(dest))


def transcribe_reference_audio_service(payload: TranscribeRefRequest) -> dict[str, Any]:
    """Auto-transcribe reference clip via local faster-whisper for Ultimate Cloning prompt_text."""
    target = resolve_safe_path(payload.path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Reference audio clip not found.")
    try:
        from faster_whisper import WhisperModel
        from backend.app.shared.model_resolver import list_installed_whisper_ids, resolve_whisper_model_source
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail="Auto-transcribe requires Subtitle Studio (faster-whisper). Type the reference transcript manually.",
        ) from exc

    installed = list_installed_whisper_ids()
    pick = next((m for m in ("small", "base", "tiny", "medium", "large-v3-turbo") if m in installed), None)
    if not pick:
        raise HTTPException(
            status_code=400,
            detail="No local Whisper model installed yet. Download Whisper Small in Studio Manager, or type prompt text manually.",
        )
    src, _ = resolve_whisper_model_source(pick)
    # Run tiny/small transcription on CPU so we don't fight VRAM; respect optional Start/End trim!
    model = WhisperModel(src, device="cpu", compute_type="int8")
    lang = None if (payload.language or "auto").lower() == "auto" else payload.language.strip()
    with tempfile.TemporaryDirectory(prefix="fstudio_vox_tr_") as td:
        audio_input = target
        if payload.ref_start_sec is not None or payload.ref_end_sec is not None:
            audio_input = _prepare_reference_wav(
                target, Path(td), payload.ref_start_sec, payload.ref_end_sec, preclean=False
            )
        segs, info = model.transcribe(str(audio_input), language=lang, beam_size=3, vad_filter=True)
        text = " ".join(s.text.strip() for s in segs if s.text.strip()).strip()
    return {
        "text": text,
        "language": getattr(info, "language", "") or "",
        "model_used": pick,
    }


def _prepare_reference_wav(
    src_path: Path,
    tmp_dir: Path,
    start_sec: float | None,
    end_sec: float | None,
    preclean: bool,
) -> Path:
    """Convert/trim/optionally pre-clean reference audio into a clean mono 48kHz WAV for VoxCPM2."""
    ffmpeg = resolve_ffmpeg_exe()
    if not ffmpeg:
        return src_path
    out_wav = tmp_dir / "ref_prepared.wav"
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
    if start_sec is not None and start_sec > 0:
        cmd.extend(["-ss", f"{start_sec:.3f}"])
    cmd.extend(["-i", str(src_path)])
    if end_sec is not None and end_sec > (start_sec or 0.0) + 0.5:
        dur = end_sec - (start_sec or 0.0)
        cmd.extend(["-t", f"{dur:.3f}"])
    filters = []
    if preclean:
        filters.extend(["highpass=f=70", "afftdn=nf=-25", "loudnorm=I=-16:TP=-1.5:LRA=11"])
    if filters:
        cmd.extend(["-af", ",".join(filters)])
    cmd.extend(["-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", str(out_wav)])
    res = subprocess.run(cmd, capture_output=True, text=True, env=get_portable_env(), timeout=60)
    if res.returncode != 0 or not out_wav.is_file():
        return src_path
    return out_wav


def _postprocess_audio(raw_wav: Path, final_dest: Path, speed: float, out_format: str) -> None:
    ffmpeg = resolve_ffmpeg_exe()
    needs_speed = abs(speed - 1.0) > 0.015
    if not needs_speed and out_format == "wav":
        safe_write_bytes(final_dest, raw_wav.read_bytes())
        return
    if not ffmpeg:
        safe_write_bytes(final_dest, raw_wav.read_bytes())
        return
    with tempfile.TemporaryDirectory(prefix="fstudio_vox_post_") as td:
        tmp_out = Path(td) / f"final.{out_format}"
        cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(raw_wav)]
        if needs_speed:
            cmd.extend(["-af", f"atempo={speed:.3f}"])
        if out_format == "mp3":
            cmd.extend(["-c:a", "libmp3lame", "-b:a", "320k"])
        elif out_format == "flac":
            cmd.extend(["-c:a", "flac"])
        else:
            cmd.extend(["-c:a", "pcm_s16le"])
        cmd.append(str(tmp_out))
        res = subprocess.run(cmd, capture_output=True, text=True, env=get_portable_env(), timeout=120)
        if res.returncode != 0 or not tmp_out.is_file():
            raise RuntimeError(f"Audio post-processing failed: {res.stderr.strip()}")
        safe_write_bytes(final_dest, tmp_out.read_bytes())


def _run_generate_job(
    job_id: str,
    payload: GenerateVoxCpmRequest,
    model_info: dict[str, Any],
    dest_dir: Path,
    ref_abs: Path | None,
) -> None:
    py_bin = settings.venv_voxcpm_python_bin
    try:
        with job_queue.heavy_slot(job_id, waiting_detail="Waiting for another GPU/CPU job to finish..."):
            with tempfile.TemporaryDirectory(prefix="fstudio_voxcpm_") as td:
                tmp = Path(td)
                prepared_ref = ""
                effective_prompt_text = (payload.prompt_text or "").strip()
                is_v2 = model_info.get("variant") == "voxcpm2"
                effective_mode = (
                    "clone_ultimate"
                    if (not is_v2 and payload.mode == "clone_controllable")
                    else payload.mode
                )
                if ref_abs is not None:
                    job_queue.update(job_id, status="loading", percent=6.0, detail="Preparing reference audio...")
                    prep = _prepare_reference_wav(
                        ref_abs, tmp, payload.ref_start_sec, payload.ref_end_sec, payload.preclean_reference
                    )
                    prepared_ref = str(prep)
                    if (not is_v2) and effective_mode == "clone_ultimate" and not effective_prompt_text:
                        job_queue.update(
                            job_id,
                            status="loading",
                            percent=8.0,
                            detail="Auto-transcribing reference clip for VoxCPM 1.5 cloning...",
                        )
                        tr = transcribe_reference_audio_service(
                            TranscribeRefRequest(
                                path=payload.reference_audio_path or to_project_rel(ref_abs),
                                language="auto",
                                ref_start_sec=payload.ref_start_sec,
                                ref_end_sec=payload.ref_end_sec,
                            )
                        )
                        effective_prompt_text = (tr.get("text") or "").strip()
                        if not effective_prompt_text:
                            raise RuntimeError(
                                "Could not detect speech in reference audio for VoxCPM 1.5 cloning. "
                                "Type the exact reference transcript (prompt_text) manually."
                            )

                raw_wav = tmp / "generated_raw.wav"
                batch_tmp = tmp / "batch_parts"
                cfg_file = tmp / "job_config.json"
                compute = get_compute_preferences()
                eff_threads = payload.cpu_threads or resolve_effective_threads(compute["cpu_threads"])
                worker_cfg = {
                    "text": payload.text,
                    "mode": effective_mode,
                    "variant": model_info.get("variant", "voxcpm2"),
                    "model_path": model_info.get("path", ""),
                    "hf_token": _get_hf_token(),
                    "style_prompt": payload.style_prompt if is_v2 else "",
                    "reference_audio_path": prepared_ref,
                    "prompt_text": effective_prompt_text,
                    "cfg_value": payload.cfg_value,
                    "inference_timesteps": payload.inference_timesteps,
                    "normalize": payload.normalize,
                    "denoise": payload.denoise,
                    "retry_badcase": payload.retry_badcase,
                    "retry_badcase_max_times": payload.retry_badcase_max_times,
                    "retry_badcase_ratio_threshold": payload.retry_badcase_ratio_threshold,
                    "max_len": payload.max_len,
                    "seed": payload.seed,
                    "pause_ms": payload.pause_ms,
                    "output_mode": payload.output_mode,
                    "chunk_chars": payload.chunk_chars,
                    "compute_device": payload.compute_device,
                    "cpu_threads": eff_threads,
                    "low_vram_mode": payload.low_vram_mode,
                    "optimize": payload.optimize,
                    "output_wav": str(raw_wav),
                    "batch_dir": str(batch_tmp),
                }
                cfg_file.write_text(json.dumps(worker_cfg, ensure_ascii=False), encoding="utf-8")

                env = build_voxcpm_env(_get_hf_token(), variant=model_info.get("variant", "voxcpm2"))
                proc = subprocess.Popen(
                    [str(py_bin), str(WORKER_SCRIPT), "--action", "generate", "--config", str(cfg_file)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    env=env,
                )
                job_queue.set_proc(job_id, proc)

                done_ev: dict[str, Any] = {}
                err_msg = ""
                tail: list[str] = []
                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    if job_queue.is_cancelled(job_id):
                        terminate_subprocess(proc)
                        job_queue.update(job_id, status="cancelled", detail="Cancelled by user.")
                        return
                    line = raw_line.strip()
                    if not line:
                        continue
                    tail.append(line)
                    if len(tail) > 25:
                        tail.pop(0)
                    if line.startswith("{") and line.endswith("}"):
                        try:
                            ev = json.loads(line)
                            etype = ev.get("event")
                            if etype == "progress":
                                job_queue.update(
                                    job_id,
                                    status=ev.get("stage") or "generating",
                                    percent=float(ev.get("percent", 50.0)),
                                    detail=ev.get("detail") or "Generating...",
                                )
                            elif etype == "done":
                                done_ev = ev
                            elif etype == "error":
                                err_msg = str(ev.get("message") or "")
                        except json.JSONDecodeError:
                            pass

                rc = proc.wait()
                job_queue.set_proc(job_id, None)
                if job_queue.is_cancelled(job_id):
                    job_queue.update(job_id, status="cancelled", detail="Cancelled by user.")
                    return
                is_batch_out = payload.output_mode == "batch_files"
                batch_wavs = [Path(p) for p in (done_ev.get("batch_files") or []) if Path(p).is_file()]
                if rc != 0 or (not is_batch_out and not raw_wav.is_file()) or (is_batch_out and not batch_wavs):
                    raise RuntimeError(err_msg or "\n".join(tail[-6:]) or f"VoxCPM2 worker exited with code {rc}.")

                job_queue.update(job_id, status="exporting", percent=95.0, detail="Saving final 48kHz audio...")
                stem = sanitize_stem(payload.filename or payload.text[:40], fallback="voxcpm2_voice")
                ext = f".{payload.output_format}"
                dev_used = str(done_ev.get("device_used") or payload.compute_device).upper()
                sr = int(done_ev.get("sample_rate") or 48000)

                if is_batch_out:
                    out_sub = dest_dir / stem
                    idx_s = 1
                    while out_sub.exists():
                        idx_s += 1
                        out_sub = dest_dir / f"{stem}_{idx_s}"
                    out_sub.mkdir(parents=True, exist_ok=True)
                    saved_rels: list[str] = []
                    for i_clip, clip_w in enumerate(batch_wavs, start=1):
                        dest_clip = out_sub / f"{stem}_{i_clip:02d}{ext}"
                        _postprocess_audio(clip_w, dest_clip, speed=payload.speed, out_format=payload.output_format)
                        saved_rels.append(to_project_rel(dest_clip))
                    dur = float(done_ev.get("duration") or 0)
                    job_queue.update(
                        job_id,
                        status="completed",
                        percent=100.0,
                        output_file=saved_rels[0],
                        output_name=f"{out_sub.name}/ ({len(saved_rels)} clips)",
                        batch_files=saved_rels,
                        duration=dur,
                        sample_rate=sr,
                        device_used=dev_used,
                        detail=f"Saved {len(saved_rels)} batch clips ({dur:.1f}s · {sr // 1000}kHz · {dev_used})",
                    )
                else:
                    final_dest = unique_dest_path(dest_dir, stem, ext, fallback="voxcpm2_voice")
                    _postprocess_audio(raw_wav, final_dest, speed=payload.speed, out_format=payload.output_format)
                    dur = round(probe_duration_seconds(final_dest, get_portable_env()), 2) or float(done_ev.get("duration") or 0)
                    job_queue.update(
                        job_id,
                        status="completed",
                        percent=100.0,
                        output_file=to_project_rel(final_dest),
                        output_name=final_dest.name,
                        duration=dur,
                        sample_rate=sr,
                        device_used=dev_used,
                        detail=f"Ready ({dur:.1f}s · {sr // 1000}kHz · {dev_used})",
                    )
    except InterruptedError:
        job_queue.update(job_id, status="cancelled", detail="Cancelled.")
    except Exception as exc:
        job_queue.update(job_id, status="error", error=str(exc), detail=str(exc))
    finally:
        job_queue.finish_cleanup(job_id)


def start_generate_voxcpm_service(payload: GenerateVoxCpmRequest) -> dict[str, Any]:
    if not is_engine_installed():
        raise HTTPException(status_code=400, detail="VoxCPM2 runtime is not installed yet. Click Install Runtime first.")
    installed = list_installed_voxcpm_models()
    if not installed:
        raise HTTPException(status_code=400, detail="No VoxCPM model downloaded yet. Download VoxCPM2 first.")

    model_info = next((m for m in installed if m["id"] == payload.model_id), installed[0])
    is_v2 = model_info.get("variant") == "voxcpm2"
    if not is_v2 and payload.mode == "voice_design":
        raise HTTPException(
            status_code=400,
            detail="Voice Design text prompts are only supported by VoxCPM2 (2B). Switch to Standard TTS or Ultimate Clone for VoxCPM 1.5 (800M).",
        )

    _, dest_dir = resolve_safe_dir(payload.target_folder)
    dest_dir.mkdir(parents=True, exist_ok=True)

    ref_abs: Path | None = None
    if payload.mode in {"clone_controllable", "clone_ultimate"}:
        if not payload.reference_audio_path:
            raise HTTPException(status_code=400, detail="Voice cloning requires a reference audio clip.")
        ref_abs = resolve_safe_path(payload.reference_audio_path, allow_root=False)
        if not ref_abs.is_file():
            raise HTTPException(status_code=404, detail="Selected reference audio file not found.")
        needs_prompt = payload.mode == "clone_ultimate" or (not is_v2)
        if needs_prompt and not payload.prompt_text.strip():
            if is_v2 or not _whisper_available():
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "VoxCPM 1.5 (800M) requires the exact transcript (prompt_text) of your reference clip to clone "
                        "your voice. Click 'Auto-Transcribe Ref', type what the clip says, or install Whisper Small in Studio Manager."
                        if not is_v2
                        else "Ultimate Cloning requires the exact transcript of the reference clip (or switch to Clone No Transcript)."
                    ),
                )

    title = (payload.filename or "").strip() or payload.text.strip().replace("\n", " ")[:44]
    job = job_queue.create(
        VOXCPM_NAMESPACE,
        {
            "kind": "generate",
            "title": title,
            "mode": payload.mode,
            "model_label": model_info["label"],
            "output_file": "",
            "detail": "Queued...",
        },
    )
    job_queue.submit(_run_generate_job, job["job_id"], payload, model_info, dest_dir, ref_abs)
    return job


def list_voxcpm_jobs_service() -> dict[str, Any]:
    return {"jobs": job_queue.list(VOXCPM_NAMESPACE)}


def cancel_voxcpm_job_service(job_id: str) -> dict[str, Any]:
    job = job_queue.cancel(job_id, namespace=VOXCPM_NAMESPACE)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {"status": "ok", "job": job}


def clear_voxcpm_jobs_service() -> dict[str, Any]:
    return {"status": "ok", "removed": job_queue.clear_finished(VOXCPM_NAMESPACE)}


def create_profile_service(payload: VoiceProfileCreateRequest) -> dict[str, Any]:
    ref = resolve_safe_path(payload.reference_audio_path, allow_root=False)
    if not ref.is_file():
        raise HTTPException(status_code=404, detail="Reference audio file not found.")
    saved = save_profile({**payload.model_dump(), "reference_audio_path": to_project_rel(ref)})
    return {"status": "ok", "profile": saved, "profiles": list_profiles()}


def delete_profile_service(profile_id: str) -> dict[str, Any]:
    removed = delete_profile(profile_id)
    if not removed:
        raise HTTPException(status_code=404, detail="Voice profile not found.")
    return {"status": "ok", "profiles": list_profiles()}
