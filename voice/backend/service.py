import json
import math
from pathlib import Path
import shutil
import subprocess
import threading
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import delete_app_setting, get_app_setting, set_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import resolve_safe_dir, resolve_safe_path
from backend.app.shared.ffmpeg_client import (
    get_portable_env,
    probe_duration_seconds,
    resolve_ffmpeg_exe,
)
from backend.app.shared.file_helpers import unique_dest_path
from backend.app.shared.gpu_detect import (
    get_compute_preferences,
    probe_nvidia_gpu,
    resolve_effective_device,
    resolve_effective_threads,
)
from backend.app.shared.hardware_probe import probe_hardware
from backend.app.shared.model_resolver import list_installed_chatterbox_models
from .installer import (
    MAIN_REPO_ID,
    WORKER_SCRIPT,
    build_tts_env,
    get_disk_usage_mb,
    is_engine_installed,
    is_main_model_cached,
    run_install_engine_job,
    uninstall_voice_engine,
)
from .schemas import GenerateVoiceRequest, VoiceSettingsRequest

VOICE_NAMESPACE = "voice"
_GPU_VOICE_LOCK = threading.Lock()
MIN_REF_SECONDS = 2.5
TURBO_MIN_REF_SECONDS = 5.2
TARGET_EXTENDED_SECONDS = 6.0

PAUSE_TAGS = ["[pause 0.5s]", "[pause 1s]", "[pause 1.5s]"]
EXPRESSION_TAGS = ["[chuckle]", "[laugh]", "[sigh]", "[gasp]", "[cough]", "[clear throat]"]
CATALOG_MODELS = [
    {"id": "chatterbox-main", "variant": "main", "label": "Chatterbox Main (500M)", "size_mb": 3050},
    {"id": "chatterbox-turbo", "variant": "turbo", "label": "Chatterbox Turbo (350M)", "size_mb": 3100},
]


def get_effective_hf_token() -> str:
    saved = get_app_setting("hf_token")
    if saved is not None and saved.strip():
        return saved.strip()
    return (settings.hf_token or "").strip()


def get_voice_status_service() -> dict:
    gpu = probe_nvidia_gpu()
    jobs = job_queue.list(VOICE_NAMESPACE)
    active_install = next(
        (
            j
            for j in jobs
            if j.get("kind") == "install"
            and j.get("status") in {"queued", "installing"}
        ),
        None,
    )
    compute = get_compute_preferences()
    installed_models = list_installed_chatterbox_models()
    return {
        "gpu": gpu,
        "hardware": probe_hardware(),
        "compute": compute,
        "effective_device": resolve_effective_device(),
        "effective_threads": resolve_effective_threads(compute["cpu_threads"]),
        "engine_installed": is_engine_installed(),
        "model_cached": len(installed_models) > 0,
        "installed_models": installed_models,
        "catalog_models": CATALOG_MODELS,
        "model_repo": MAIN_REPO_ID,
        "model_label": installed_models[0]["label"] if installed_models else "Chatterbox",
        "disk_usage": get_disk_usage_mb(),
        "has_hf_token": bool(get_effective_hf_token()),
        "active_install_job": active_install,
        "pause_tags": PAUSE_TAGS,
        "expression_tags": EXPRESSION_TAGS,
    }


def update_voice_settings_service(payload: VoiceSettingsRequest) -> dict:
    if payload.hf_token is not None:
        cleaned = payload.hf_token.strip()
        set_app_setting("hf_token", cleaned) if cleaned else delete_app_setting("hf_token")
    if payload.preferred_compute_device is not None:
        set_app_setting("preferred_compute_device", payload.preferred_compute_device)
    return {"has_hf_token": bool(get_effective_hf_token()), "compute": get_compute_preferences(), "effective_device": resolve_effective_device()}


def _classify_ref_duration(duration: float) -> tuple[str, str]:
    if duration <= 0:
        return "too_short", "Could not read audio duration from this clip."
    if duration < MIN_REF_SECONDS:
        return (
            "too_short",
            f"Clip is {duration:.1f}s — record at least 6–10s for clean cloning",
        )
    if duration < TURBO_MIN_REF_SECONDS:
        return (
            "auto_extend",
            f"Auto-extended short clip ({duration:.1f}s) to 6.0s for cleaner voice cloning",
        )
    return "ok", ""


def probe_reference_audio_service(rel_path: str) -> dict:
    target = resolve_safe_path(rel_path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Reference voice clip not found.")

    duration = round(probe_duration_seconds(target, get_portable_env()), 2)
    status, message = _classify_ref_duration(duration)
    return {
        "path": rel_path.strip().strip("/\\").replace("\\", "/"),
        "name": target.name,
        "duration": duration,
        "status": status,
        "message": message,
    }


def _require_eligible_gpu() -> dict:
    gpu = probe_nvidia_gpu()
    if not gpu["eligible"]:
        raise HTTPException(status_code=400, detail=gpu["message"])
    return gpu


def start_install_engine_service(model_id: str = "chatterbox-main") -> dict:
    gpu = _require_eligible_gpu()
    variant = "turbo" if "turbo" in (model_id or "").lower() else "main"
    v_label = "Chatterbox Turbo 350M" if variant == "turbo" else "Chatterbox Main 500M"
    existing = next((j for j in job_queue.list(VOICE_NAMESPACE) if j.get("kind") == "install" and j.get("status") in {"queued", "installing"}), None)
    if existing:
        return existing

    job = job_queue.create(
        VOICE_NAMESPACE,
        {"kind": "install", "title": f"Install {v_label} (GPU)", "stage": "queued", "detail": f"Preparing isolated CUDA setup on {gpu['gpu_name']}...", "output_file": ""},
    )
    job_queue.submit(run_install_engine_job, job["job_id"], get_effective_hf_token(), model_variant=variant)
    return job


def uninstall_voice_engine_service() -> dict:
    running = [
        j
        for j in job_queue.list(VOICE_NAMESPACE)
        if j.get("status")
        in {
            "queued",
            "installing",
            "downloading",
            "loading",
            "conditioning",
            "generating",
            "mastering",
            "converting",
        }
    ]
    if running:
        raise HTTPException(
            status_code=409,
            detail="Cancel active voice jobs before uninstalling the Voice Engine.",
        )
    return uninstall_voice_engine()


def _prepare_clean_reference_wav(src_media: Path, dest_wav: Path, tmp_dir: Path, env: dict[str, str]) -> dict:
    """Extract, clean (highpass 70Hz + loudnorm, 24kHz mono), and auto-extend 2.5s–5.2s clips to ~6.0s."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    orig_dur = probe_duration_seconds(src_media, env)
    if orig_dur <= 0:
        raise RuntimeError("Could not read audio track from the selected reference clip.")
    if orig_dur < MIN_REF_SECONDS:
        raise RuntimeError(f"Clip is {orig_dur:.1f}s — record at least 6–10s for clean cloning.")

    clean_wav = tmp_dir / "ref_clean.wav"
    res = subprocess.run(
        [
            ffmpeg_exe,
            "-y",
            "-i",
            str(src_media),
            "-t",
            "15",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-af",
            "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11",
            "-c:a",
            "pcm_s16le",
            "-loglevel",
            "error",
            str(clean_wav),
        ],
        capture_output=True,
        text=True,
        env=env,
        timeout=45,
    )
    if res.returncode != 0 or not clean_wav.is_file():
        raise RuntimeError(
            f"Could not clean reference voice clip: {res.stderr.strip() or 'FFmpeg error'}"
        )

    actual_dur = probe_duration_seconds(clean_wav, env)
    if actual_dur < MIN_REF_SECONDS:
        raise RuntimeError(f"Clip is {actual_dur:.1f}s — record at least 6–10s for clean cloning.")

    # Auto-extend clips between 2.5s and 5.2s cleanly with a 0.3s pause to reach ~6.0s for Turbo (>5s requirement)
    if actual_dur < TURBO_MIN_REF_SECONDS:
        gap_sec = 0.3
        repeats = max(2, min(4, math.ceil((TARGET_EXTENDED_SECONDS + gap_sec) / (actual_dur + gap_sec))))
        sil_wav = tmp_dir / "ref_gap.wav"
        res_sil = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=24000:cl=mono",
                "-t",
                str(gap_sec),
                "-c:a",
                "pcm_s16le",
                "-loglevel",
                "error",
                str(sil_wav),
            ],
            capture_output=True,
            text=True,
            env=env,
            timeout=15,
        )
        if res_sil.returncode != 0 or not sil_wav.is_file():
            raise RuntimeError("Could not build silence padding for short reference clip.")

        # Build [0:a][1:a][0:a]... concat filter chain cleanly
        cmd = [ffmpeg_exe, "-y", "-i", str(clean_wav), "-i", str(sil_wav)]
        stream_refs: list[str] = []
        for idx in range(repeats):
            stream_refs.append("[0:a]")
            if idx < repeats - 1:
                stream_refs.append("[1:a]")
        filter_complex = f"{''.join(stream_refs)}concat=n={len(stream_refs)}:v=0:a=1[out]"
        cmd.extend(
            [
                "-filter_complex",
                filter_complex,
                "-map",
                "[out]",
                "-t",
                "6.2",
                "-ac",
                "1",
                "-ar",
                "24000",
                "-c:a",
                "pcm_s16le",
                "-loglevel",
                "error",
                str(dest_wav),
            ]
        )
        res_ext = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30)
        if res_ext.returncode != 0 or not dest_wav.is_file():
            raise RuntimeError(
                f"Failed to extend short reference clip: {res_ext.stderr.strip() or 'FFmpeg error'}"
            )
        final_dur = probe_duration_seconds(dest_wav, env)
        return {"extended": True, "original_duration": actual_dur, "final_duration": final_dur}

    shutil.move(str(clean_wav), str(dest_wav))
    return {"extended": False, "original_duration": actual_dur, "final_duration": actual_dur}


def _master_voice_output(
    raw_wav: Path,
    dest_file: Path,
    output_format: str,
    speed: float,
    job_id: str,
    env: dict[str, str],
) -> None:
    """Apply pitch-preserving atempo speed + EBU R128 broadcast loudnorm into 48kHz WAV or MP3."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    af_parts: list[str] = []
    if abs(speed - 1.0) >= 0.005:
        af_parts.append(f"atempo={speed:.3f}")
    af_parts.append("loudnorm=I=-16:TP=-1.5:LRA=11")
    af_chain = ",".join(af_parts)

    if output_format == "mp3":
        codec_args = ["-vn", "-af", af_chain, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000"]
    else:
        codec_args = ["-vn", "-af", af_chain, "-c:a", "pcm_s16le", "-ar", "48000"]

    cmd = [ffmpeg_exe, "-y", "-i", str(raw_wav), *codec_args, "-loglevel", "error", str(dest_file)]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    job_queue.set_proc(job_id, proc)
    try:
        _, stderr_out = proc.communicate()
        if job_queue.is_cancelled(job_id):
            dest_file.unlink(missing_ok=True)
            raise RuntimeError("Cancelled by user.")
        if proc.returncode != 0 or not dest_file.is_file():
            dest_file.unlink(missing_ok=True)
            raise RuntimeError(
                f"Studio mastering failed: {(stderr_out or '').strip() or f'exit code {proc.returncode}'}"
            )
    finally:
        job_queue.set_proc(job_id, None)


def _run_generate_voice_job(
    job_id: str,
    payload: GenerateVoiceRequest,
    base_dir: Path,
    target_dir: Path,
    ref_media: Path | None,
    hf_token: str,
    selected_model: dict,
) -> None:
    tmp_dir = settings.resolved_cache_dir / "tmp" / f"voice_{job_id}"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    try:
        if job_queue.is_cancelled(job_id):
            return

        py_bin = settings.venv_tts_python_bin
        if not py_bin.is_file():
            raise RuntimeError("Voice Engine is not installed yet. Click 'Auto-Install Engine (GPU)' first.")

        env = build_tts_env(hf_token)
        ffmpeg_env = get_portable_env()
        text_file = tmp_dir / "script.txt"
        text_file.write_text(payload.text.strip(), encoding="utf-8")

        ref_wav_arg = ""
        if ref_media is not None:
            job_queue.update(
                job_id,
                status="conditioning",
                percent=4.0,
                detail="Cleaning & normalizing reference voice clip...",
            )
            ref_wav = tmp_dir / "ref_prompt.wav"
            ref_meta = _prepare_clean_reference_wav(ref_media, ref_wav, tmp_dir, ffmpeg_env)
            ref_wav_arg = str(ref_wav)
            if ref_meta.get("extended"):
                job_queue.update(
                    job_id,
                    detail=f"Auto-extended {ref_meta['original_duration']:.1f}s clip to {ref_meta['final_duration']:.1f}s",
                )

        eff_device = resolve_effective_device(payload.device)
        compute = get_compute_preferences()
        eff_threads = resolve_effective_threads(compute["cpu_threads"])
        raw_wav = tmp_dir / "generated_raw.wav"
        cmd = [
            str(py_bin), str(WORKER_SCRIPT), "--action", "generate",
            "--text-file", str(text_file), "--output", str(raw_wav),
            "--exaggeration", str(payload.exaggeration), "--cfg-weight", str(payload.cfg_weight),
            "--temperature", str(min(0.98, payload.temperature)), "--top-p", str(payload.top_p),
            "--repetition-penalty", str(payload.repetition_penalty), "--pause-ms", str(payload.pause_ms),
            "--device", eff_device, "--threads", str(eff_threads),
            "--variant", str(selected_model["variant"]), "--model-dir", str(selected_model["path"]),
        ]
        if compute["low_priority_cpu"]:
            cmd.append("--low-priority")
        if ref_wav_arg:
            cmd.extend(["--ref-audio", ref_wav_arg])

        slot_label = "GPU" if eff_device == "cuda" else f"CPU ({eff_threads}T)"
        job_queue.update(job_id, status="queued", percent=5.0, detail=f"Waiting for {slot_label} slot...")
        with _GPU_VOICE_LOCK:
            if job_queue.is_cancelled(job_id):
                return
            job_queue.update(job_id, status="loading", percent=6.0, detail=f"Starting isolated {slot_label} voice worker...")
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
            )
            job_queue.set_proc(job_id, proc)

            worker_error = ""
            tail_lines: list[str] = []
            duration_sec = 0.0
            elapsed_sec = 0.0
            peak_vram_mb = 0
            try:
                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    if job_queue.is_cancelled(job_id):
                        terminate_subprocess(proc)
                        return
                    line = raw_line.strip()
                    if not line:
                        continue
                    if line.startswith("{") and line.endswith("}"):
                        try:
                            ev = json.loads(line)
                            ev_type = ev.get("event")
                            if ev_type == "progress":
                                job_queue.update(
                                    job_id,
                                    status=ev.get("stage", "generating"),
                                    percent=float(ev.get("percent", 0.0)),
                                    detail=ev.get("detail", ""),
                                )
                                continue
                            if ev_type == "done":
                                duration_sec = float(ev.get("duration", 0.0))
                                elapsed_sec = float(ev.get("elapsed_sec", 0.0))
                                peak_vram_mb = int(ev.get("peak_vram_mb", 0))
                                continue
                            if ev_type == "error":
                                worker_error = str(ev.get("message", "Voice generation failed."))
                                continue
                        except json.JSONDecodeError:
                            pass
                    tail_lines.append(line)
                    if len(tail_lines) > 15:
                        tail_lines.pop(0)

                rc = proc.wait()
            finally:
                job_queue.set_proc(job_id, None)

        if job_queue.is_cancelled(job_id):
            return
        if rc != 0 or not raw_wav.is_file():
            raise RuntimeError(
                worker_error or "\n".join(tail_lines[-5:]) or f"Voice worker exited with code {rc}"
            )

        # Final FFmpeg mastering: pitch-preserving speed (atempo) + broadcast loudnorm + 48kHz WAV/MP3
        job_queue.update(
            job_id,
            status="converting",
            percent=96.0,
            detail="Applying speed & broadcast loudness mastering...",
        )
        target_dir.mkdir(parents=True, exist_ok=True)
        ext = ".mp3" if payload.output_format == "mp3" else ".wav"
        stem = (payload.filename or "").strip()
        if stem.lower().endswith((".wav", ".mp3")):
            stem = stem[:-4]
        dest_file = unique_dest_path(target_dir, stem or "voiceover", ext, fallback="voiceover")

        _master_voice_output(
            raw_wav=raw_wav,
            dest_file=dest_file,
            output_format=payload.output_format,
            speed=float(payload.speed),
            job_id=job_id,
            env=ffmpeg_env,
        )

        final_duration = probe_duration_seconds(dest_file, ffmpeg_env) or duration_sec
        rel_output = dest_file.relative_to(base_dir).as_posix()
        summary = f"Saved {final_duration:.1f}s" if final_duration else "Saved"
        if elapsed_sec and peak_vram_mb:
            summary = f"{summary} in {elapsed_sec:.1f}s (GPU {peak_vram_mb} MB)"
        elif elapsed_sec and eff_device == "cpu":
            summary = f"{summary} in {elapsed_sec:.1f}s (CPU · {eff_threads}T)"
        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            detail=summary,
            output_file=rel_output,
            name=dest_file.name,
            duration=round(final_duration, 2),
            elapsed_sec=elapsed_sec,
            peak_vram_mb=peak_vram_mb,
        )
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail="Generation failed")
    finally:
        job_queue.finish_cleanup(job_id)
        shutil.rmtree(tmp_dir, ignore_errors=True)


def start_generate_voice_service(payload: GenerateVoiceRequest) -> dict:
    _require_eligible_gpu()
    if not is_engine_installed():
        raise HTTPException(
            status_code=400,
            detail="Chatterbox Main Voice Engine is not installed yet. Click 'Auto-Install Engine (GPU)' first.",
        )

    installed_models = list_installed_chatterbox_models()
    if not installed_models:
        raise HTTPException(status_code=400, detail="No Chatterbox model is installed. Download Main or Turbo first.")
    req_mid = (payload.model_id or "").strip()
    selected_model = next((m for m in installed_models if m["id"] == req_mid), None) if req_mid else installed_models[0]
    if selected_model is None:
        raise HTTPException(status_code=400, detail="Selected model is no longer installed. Please refresh and pick another model.")

    cleaned_text = payload.text.strip()
    if not cleaned_text:
        raise HTTPException(status_code=400, detail="Please enter text to generate speech.")

    base_dir, target_dir = resolve_safe_dir(payload.target_folder, "")

    ref_media: Path | None = None
    if payload.ref_audio_path.strip():
        candidate = resolve_safe_path(payload.ref_audio_path.strip(), allow_root=False)
        if not candidate.is_file():
            raise HTTPException(status_code=404, detail="Reference voice file not found.")
        ref_dur = probe_duration_seconds(candidate, get_portable_env())
        ref_status, ref_msg = _classify_ref_duration(ref_dur)
        if ref_status == "too_short":
            raise HTTPException(status_code=400, detail=ref_msg)
        ref_media = candidate

    preview_title = (payload.filename or "").strip() or cleaned_text[:44].replace("\n", " ")
    job = job_queue.create(
        VOICE_NAMESPACE,
        {"kind": "generate", "title": preview_title, "model_label": selected_model["label"], "target_folder": target_dir.relative_to(base_dir).as_posix() if target_dir != base_dir else "", "output_file": "", "detail": f"Queued ({selected_model['label']})...", "cloned": ref_media is not None},
    )
    job_queue.submit(_run_generate_voice_job, job["job_id"], payload, base_dir, target_dir, ref_media, get_effective_hf_token(), selected_model)
    return job


def list_voice_jobs_service() -> dict:
    return {"jobs": job_queue.list(VOICE_NAMESPACE)}


def cancel_voice_job_service(job_id: str) -> dict:
    res = job_queue.cancel(job_id, VOICE_NAMESPACE)
    if res is None:
        raise HTTPException(status_code=404, detail="Voice job not found.")
    return res


def clear_voice_jobs_service() -> dict:
    return {"cleared": job_queue.clear_finished(VOICE_NAMESPACE)}
