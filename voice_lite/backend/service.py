import json
from pathlib import Path
import shutil
import subprocess
import threading
from typing import Any
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import set_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import resolve_safe_dir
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
from backend.app.shared.hardware_probe import get_cpu_cores, probe_hardware
from backend.app.shared.model_resolver import list_installed_custom_onnx_voice_models
from .installer import (
    WORKER_SCRIPT,
    build_lite_env,
    get_lite_disk_usage_mb,
    get_lite_python_bin,
    is_lite_gpu_runtime_installed,
    is_lite_runtime_installed,
    resolve_engine_model_dir,
    run_download_engine_model_job,
    run_enable_lite_gpu_job,
    run_install_lite_runtime_job,
    uninstall_lite_runtime,
)
from .schemas import GenerateLiteVoiceRequest, LiteVoiceSettingsRequest
from .voices_catalog import (
    KOKORO_VOICES,
    LITE_ENGINES,
    LITE_ENGINES_BY_ID,
    PIPER_VOICES,
    resolve_voice_lang,
)

VOICE_LITE_NAMESPACE = "voice_lite"
_CPU_VOICE_LOCK = threading.Lock()
_ACTIVE_STATES = {"queued", "installing", "downloading", "loading", "generating", "mastering", "converting"}
PAUSE_TAGS = ["[pause 0.5s]", "[pause 1s]", "[pause 1.5s]"]


def get_lite_status_service() -> dict[str, Any]:
    hw = probe_hardware()
    compute = get_compute_preferences()
    jobs = job_queue.list(VOICE_LITE_NAMESPACE)
    active_install = next(
        (j for j in jobs if j.get("kind") == "install" and j.get("status") in _ACTIVE_STATES),
        None,
    )
    active_downloads = {
        str(j.get("engine_id") or ""): j
        for j in jobs
        if j.get("kind") == "model_download" and j.get("status") in _ACTIVE_STATES
    }
    ram_free_mb = int(hw.get("ram_free_mb") or 0)
    engines_out: list[dict[str, Any]] = []
    for spec in LITE_ENGINES:
        mdir = resolve_engine_model_dir(spec["id"])
        min_ram = int(spec["min_recommended_ram_mb"])
        low_ram = bool(ram_free_mb > 0 and ram_free_mb < min_ram)
        engines_out.append(
            {
                "id": spec["id"],
                "backend": spec["backend"],
                "model_id": spec["model_id"],
                "label": spec["label"],
                "short_label": spec["short_label"],
                "estimated_mb": spec["estimated_mb"],
                "ram_hint": spec["ram_hint"],
                "min_recommended_ram_mb": min_ram,
                "default_voice": spec["default_voice"],
                "description": spec["description"],
                "installed": mdir is not None,
                "path": str(mdir) if mdir else "",
                "low_ram_warning": (
                    f"Only {round(ram_free_mb / 1024, 1)} GB RAM free — consider Kokoro int8 or Piper for smoother playback."
                    if low_ram and spec["id"] == "kokoro_v1"
                    else (
                        f"Only {round(ram_free_mb / 1024, 1)} GB RAM free — Piper uses the least memory."
                        if low_ram and spec["id"] == "kokoro_v1_int8"
                        else ""
                    )
                ),
            }
        )

    known_folders = {str(spec["folder_name"]) for spec in LITE_ENGINES}
    installed_models: list[dict[str, Any]] = []
    for eng in engines_out:
        if eng["installed"]:
            spec = LITE_ENGINES_BY_ID[eng["id"]]
            mdir = Path(eng["path"])
            installed_models.append(
                {
                    "id": eng["id"],
                    "backend": eng["backend"],
                    "label": eng["label"],
                    "short_label": eng["short_label"],
                    "model_file_path": str(mdir / spec["model_file"]),
                    "voices_file_path": str(mdir / spec["voices_file"]) if spec.get("voices_file") else "",
                    "config_file_path": str(mdir / spec["config_file"]) if spec.get("config_file") else "",
                    "default_voice": eng["default_voice"],
                    "ram_hint": eng["ram_hint"],
                    "low_ram_warning": eng["low_ram_warning"],
                    "is_custom": False,
                }
            )
    for cm in list_installed_custom_onnx_voice_models(known_folders):
        installed_models.append({**cm, "low_ram_warning": ""})

    gpu_rt = is_lite_gpu_runtime_installed()
    eff_dev = resolve_effective_device() if gpu_rt else "cpu"
    return {
        "hardware": hw,
        "compute": compute,
        "effective_device": eff_dev,
        "effective_threads": resolve_effective_threads(compute["cpu_threads"]),
        "runtime_installed": is_lite_runtime_installed(),
        "gpu_runtime_installed": gpu_rt,
        "engines": engines_out,
        "installed_models": installed_models,
        "voices": {"kokoro": KOKORO_VOICES, "piper": PIPER_VOICES},
        "disk_usage": get_lite_disk_usage_mb(),
        "active_install_job": active_install,
        "active_download_jobs": active_downloads,
        "pause_tags": PAUSE_TAGS,
    }


def update_lite_settings_service(payload: LiteVoiceSettingsRequest) -> dict[str, Any]:
    if payload.cpu_threads is not None:
        cores = get_cpu_cores()
        set_app_setting("cpu_threads", str(max(0, min(cores, int(payload.cpu_threads)))))
    if payload.low_priority_cpu is not None:
        set_app_setting("low_priority_cpu", "1" if payload.low_priority_cpu else "0")
    if payload.preferred_compute_device is not None:
        set_app_setting("preferred_compute_device", payload.preferred_compute_device)
    compute = get_compute_preferences()
    gpu_rt = is_lite_gpu_runtime_installed()
    return {
        "compute": compute,
        "effective_device": resolve_effective_device() if gpu_rt else "cpu",
        "effective_threads": resolve_effective_threads(compute["cpu_threads"]),
    }


def start_install_lite_runtime_service(enable_gpu: bool | None = None) -> dict[str, Any]:
    existing = next(
        (j for j in job_queue.list(VOICE_LITE_NAMESPACE) if j.get("kind") == "install" and j.get("status") in _ACTIVE_STATES),
        None,
    )
    if existing:
        return existing
    want_gpu = bool(probe_nvidia_gpu().get("eligible")) if enable_gpu is None else bool(enable_gpu and probe_nvidia_gpu().get("eligible"))
    job = job_queue.create(
        VOICE_LITE_NAMESPACE,
        {
            "kind": "install",
            "title": f"Install Voice Lite Runtime ({'GPU + CPU' if want_gpu else 'CPU'})",
            "detail": "Preparing isolated runtime/venv-tts-cpu...",
            "output_file": "",
        },
    )
    job_queue.submit(run_install_lite_runtime_job, job["job_id"], enable_gpu=enable_gpu)
    return job


def start_enable_lite_gpu_service() -> dict[str, Any]:
    gpu = probe_nvidia_gpu()
    if not gpu.get("eligible"):
        raise HTTPException(status_code=400, detail=gpu.get("message") or "No active NVIDIA CUDA GPU detected.")
    if not is_lite_runtime_installed():
        raise HTTPException(status_code=400, detail="Install Voice Lite runtime first.")
    existing = next(
        (j for j in job_queue.list(VOICE_LITE_NAMESPACE) if j.get("kind") == "install" and j.get("status") in _ACTIVE_STATES),
        None,
    )
    if existing:
        return existing
    job = job_queue.create(
        VOICE_LITE_NAMESPACE,
        {
            "kind": "install",
            "title": "Enable ONNX GPU Acceleration",
            "detail": f"Upgrading runtime/venv-tts-cpu for {gpu.get('gpu_name') or 'NVIDIA GPU'}...",
            "output_file": "",
        },
    )
    job_queue.submit(run_enable_lite_gpu_job, job["job_id"])
    return job


def uninstall_lite_runtime_service() -> dict[str, Any]:
    if any(j.get("status") in _ACTIVE_STATES for j in job_queue.list(VOICE_LITE_NAMESPACE)):
        raise HTTPException(status_code=409, detail="Cancel active Voice Lite jobs before uninstalling the runtime.")
    return uninstall_lite_runtime()


def start_download_lite_model_service(engine_id: str) -> dict[str, Any]:
    spec = LITE_ENGINES_BY_ID.get(engine_id)
    if not spec:
        raise HTTPException(status_code=404, detail=f"Unknown Voice Lite engine '{engine_id}'.")
    existing = next(
        (
            j
            for j in job_queue.list(VOICE_LITE_NAMESPACE)
            if j.get("kind") == "model_download" and j.get("engine_id") == engine_id and j.get("status") in _ACTIVE_STATES
        ),
        None,
    )
    if existing:
        return existing
    job = job_queue.create(
        VOICE_LITE_NAMESPACE,
        {
            "kind": "model_download",
            "engine_id": engine_id,
            "title": f"Download {spec['short_label']}",
            "detail": f"Queued (~{spec['estimated_mb']} MB)...",
            "output_file": "",
        },
    )
    job_queue.submit(run_download_engine_model_job, job["job_id"], engine_id)
    return job


def _master_audio(raw_wav: Path, dest_file: Path, output_format: str, job_id: str, env: dict[str, str]) -> None:
    ffmpeg_exe = resolve_ffmpeg_exe()
    af = "loudnorm=I=-16:TP=-1.5:LRA=11"
    if output_format == "mp3":
        codec = ["-vn", "-af", af, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000"]
    else:
        codec = ["-vn", "-af", af, "-c:a", "pcm_s16le", "-ar", "48000"]
    proc = subprocess.Popen(
        [ffmpeg_exe, "-y", "-i", str(raw_wav), *codec, "-loglevel", "error", str(dest_file)],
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
            raise RuntimeError(f"Mastering failed: {(stderr_out or '').strip() or f'exit {proc.returncode}'}")
    finally:
        job_queue.set_proc(job_id, None)


def _run_generate_job(
    job_id: str,
    payload: GenerateLiteVoiceRequest,
    model_info: dict[str, Any],
    base_dir: Path,
    target_dir: Path,
    threads: int,
    low_priority: bool,
    req_device: str,
) -> None:
    tmp_dir = settings.resolved_cache_dir / "tmp" / f"voice_lite_{job_id}"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    try:
        if job_queue.is_cancelled(job_id):
            return
        py_bin = get_lite_python_bin()
        if not py_bin.is_file():
            raise RuntimeError("Voice Lite CPU runtime is not installed yet.")

        text_file = tmp_dir / "script.txt"
        text_file.write_text(payload.text.strip(), encoding="utf-8")
        raw_wav = tmp_dir / "raw.wav"

        backend = str(model_info["backend"])
        voice_id = (payload.voice or model_info["default_voice"]).strip() or str(model_info["default_voice"])
        lang = resolve_voice_lang(backend, voice_id)

        cmd = [
            str(py_bin),
            str(WORKER_SCRIPT),
            "--backend",
            backend,
            "--model-file",
            str(model_info["model_file_path"]),
            "--voice",
            voice_id,
            "--lang",
            lang,
            "--text-file",
            str(text_file),
            "--output",
            str(raw_wav),
            "--pause-ms",
            str(payload.pause_ms),
            "--speed",
            str(payload.speed),
            "--threads",
            str(threads),
            "--device",
            req_device,
        ]
        if backend == "kokoro" and model_info.get("voices_file_path"):
            cmd.extend(["--voices-file", str(model_info["voices_file_path"])])
        elif model_info.get("config_file_path"):
            cmd.extend(["--config-file", str(model_info["config_file_path"])])
        if low_priority:
            cmd.append("--low-priority")

        slot_label = "GPU" if req_device == "cuda" else f"CPU ({threads}T)"
        job_queue.update(job_id, status="queued", percent=4.0, detail=f"Waiting for {slot_label} slot...")
        with _CPU_VOICE_LOCK:
            if job_queue.is_cancelled(job_id):
                return
            job_queue.update(job_id, status="loading", percent=6.0, detail=f"Starting ONNX worker ({slot_label})...")
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=build_lite_env(),
            )
            job_queue.set_proc(job_id, proc)
            worker_error = ""
            tail: list[str] = []
            duration_sec = 0.0
            elapsed_sec = 0.0
            used_device = req_device
            try:
                assert proc.stdout is not None
                for raw in proc.stdout:
                    if job_queue.is_cancelled(job_id):
                        terminate_subprocess(proc)
                        return
                    line = raw.strip()
                    if not line:
                        continue
                    if line.startswith("{") and line.endswith("}"):
                        try:
                            ev = json.loads(line)
                            et = ev.get("event")
                            if et == "progress":
                                job_queue.update(
                                    job_id,
                                    status=ev.get("stage", "generating"),
                                    percent=float(ev.get("percent", 0.0)),
                                    detail=ev.get("detail", ""),
                                )
                                continue
                            if et == "done":
                                duration_sec = float(ev.get("duration", 0.0))
                                elapsed_sec = float(ev.get("elapsed_sec", 0.0))
                                used_device = str(ev.get("device") or req_device)
                                continue
                            if et == "error":
                                worker_error = str(ev.get("message", "Generation failed."))
                                continue
                        except json.JSONDecodeError:
                            pass
                    tail.append(line)
                    if len(tail) > 15:
                        tail.pop(0)
                rc = proc.wait()
            finally:
                job_queue.set_proc(job_id, None)

        if job_queue.is_cancelled(job_id):
            return
        if rc != 0 or not raw_wav.is_file():
            msg = worker_error or f"ONNX worker exited with code {rc}"
            hints = [
                ln for ln in tail
                if any(tok in ln.lower() for tok in ("cannot open", "libcuda", "libcud", "libnv", "cublas", "cudnn", "failed to load library", "cudaerror"))
            ]
            if hints and hints[-1] not in msg:
                msg = f"{msg} — {hints[-1][-220:]}"
            elif not worker_error and tail:
                msg = "\n".join(tail[-5:])
            raise RuntimeError(msg)

        job_queue.update(job_id, status="converting", percent=96.0, detail="Mastering broadcast loudness...")
        target_dir.mkdir(parents=True, exist_ok=True)
        ext = ".mp3" if payload.output_format == "mp3" else ".wav"
        stem = (payload.filename or "").strip()
        if stem.lower().endswith((".wav", ".mp3")):
            stem = stem[:-4]
        dest_file = unique_dest_path(target_dir, stem or "voice_lite", ext, fallback="voice_lite")
        ffmpeg_env = get_portable_env()
        _master_audio(raw_wav, dest_file, payload.output_format, job_id, ffmpeg_env)

        final_dur = probe_duration_seconds(dest_file, ffmpeg_env) or duration_sec
        rel_out = dest_file.relative_to(base_dir).as_posix()
        summary = f"Saved {final_dur:.1f}s" if final_dur else "Saved"
        if elapsed_sec:
            tag = "GPU" if used_device == "cuda" else f"CPU · {threads}T"
            summary = f"{summary} in {elapsed_sec:.1f}s ({tag})"
        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            detail=summary,
            output_file=rel_out,
            name=dest_file.name,
            duration=round(final_dur, 2),
            elapsed_sec=elapsed_sec,
        )
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail="Generation failed")
    finally:
        job_queue.finish_cleanup(job_id)
        shutil.rmtree(tmp_dir, ignore_errors=True)


def start_generate_lite_voice_service(payload: GenerateLiteVoiceRequest) -> dict[str, Any]:
    if not is_lite_runtime_installed():
        raise HTTPException(status_code=400, detail="Voice Lite CPU runtime is not installed yet.")
    installed = get_lite_status_service()["installed_models"]
    if not installed:
        raise HTTPException(status_code=400, detail="No CPU voice model is installed. Download Kokoro or Piper first.")
    req_id = (payload.engine or "").strip()
    model_info = next((m for m in installed if m["id"] == req_id), None) if req_id else installed[0]
    if model_info is None:
        raise HTTPException(status_code=400, detail="Selected model is no longer installed. Please refresh and pick another model.")

    cleaned = payload.text.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Please enter text to generate speech.")

    base_dir, target_dir = resolve_safe_dir(payload.target_folder, "")
    compute = get_compute_preferences()
    threads = resolve_effective_threads(payload.cpu_threads)
    low_priority = bool(compute["low_priority_cpu"])
    gpu_rt = is_lite_gpu_runtime_installed()
    gpu_ok = bool(probe_nvidia_gpu().get("eligible"))
    req_choice = (payload.device or compute["preferred_compute_device"] or "auto").strip().lower()
    if req_choice == "cuda" and (not gpu_ok or not gpu_rt):
        raise HTTPException(
            status_code=400,
            detail="GPU ONNX runtime is not active. Click 'Enable GPU' in Voice Studio Lite or switch to CPU.",
        )
    if not gpu_rt or not gpu_ok or req_choice == "cpu":
        req_device = "cpu"
    elif req_choice == "auto":
        req_device = "auto"
    else:
        req_device = "cuda"
    queue_tag = "GPU" if req_device in {"cuda", "auto"} else f"{threads}T"
    title = (payload.filename or "").strip() or cleaned[:44].replace("\n", " ")

    job = job_queue.create(
        VOICE_LITE_NAMESPACE,
        {
            "kind": "generate",
            "title": title,
            "engine_id": model_info["id"],
            "engine_label": model_info["short_label"],
            "voice": payload.voice,
            "detail": f"Queued ({model_info['short_label']} · {queue_tag})...",
            "output_file": "",
        },
    )
    job_queue.submit(_run_generate_job, job["job_id"], payload, model_info, base_dir, target_dir, threads, low_priority, req_device)
    return job


def list_lite_jobs_service() -> dict[str, Any]:
    return {"jobs": job_queue.list(VOICE_LITE_NAMESPACE)}


def cancel_lite_job_service(job_id: str) -> dict[str, Any]:
    res = job_queue.cancel(job_id, VOICE_LITE_NAMESPACE)
    if res is None:
        raise HTTPException(status_code=404, detail="Voice Lite job not found.")
    return res


def clear_lite_jobs_service() -> dict[str, Any]:
    return {"cleared": job_queue.clear_finished(VOICE_LITE_NAMESPACE)}
