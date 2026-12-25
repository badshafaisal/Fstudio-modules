import json
from pathlib import Path
import shutil
import subprocess
import threading
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import delete_app_setting, get_app_setting, set_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import resolve_safe_dir, resolve_safe_path, to_project_rel
from backend.app.shared.ffmpeg_client import get_portable_env, probe_duration_seconds
from backend.app.shared.gpu_detect import (
    get_compute_preferences,
    probe_nvidia_gpu,
    resolve_effective_device,
    resolve_effective_threads,
)
from backend.app.shared.hardware_probe import probe_hardware
from backend.app.shared.model_resolver import list_installed_chatterbox_models
from .audio_ops import (
    MIN_REF_SECONDS,
    TURBO_MIN_REF_SECONDS,
    master_voice_output,
    prepare_clean_reference_wav,
)
from .draft_store import (
    build_suggested_name,
    cleanup_orphaned_drafts,
    delete_draft_file,
    draft_path_for,
    finalize_draft_to_project,
    find_existing_draft,
    find_existing_raw_draft,
    media_type_for_draft,
    raw_draft_path_for,
)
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
from .profiles_repo import delete_master_profile, list_master_profiles, upsert_master_profile
from .schemas import (
    FinalizeVoiceRequest,
    GenerateVoiceRequest,
    MasterVoiceProfileRequest,
    RemasterDraftRequest,
    VoiceSettingsRequest,
)

VOICE_NAMESPACE = "voice"
_GPU_VOICE_LOCK = threading.Lock()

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
        "master_profiles": list_master_profiles(),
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
            ref_meta = prepare_clean_reference_wav(ref_media, ref_wav, tmp_dir, ffmpeg_env)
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

        # Final FFmpeg mastering into cache/voice_drafts/ (only moved to project folder on Finalize!)
        job_queue.update(
            job_id,
            status="converting",
            percent=96.0,
            detail="Mastering draft into cache...",
        )
        # Keep raw Chatterbox WAV in cache so user can tweak Pitch/Body/Speed in 1s without GPU re-run!
        raw_cache = raw_draft_path_for(job_id)
        shutil.copy2(str(raw_wav), str(raw_cache))

        draft_file = draft_path_for(job_id, payload.output_format)
        suggested_name = build_suggested_name(payload.filename, payload.output_format, script_text=payload.text)

        master_voice_output(
            raw_wav=raw_cache,
            dest_file=draft_file,
            output_format=payload.output_format,
            speed=float(payload.speed),
            job_id=job_id,
            env=ffmpeg_env,
            pitch_semitones=float(payload.pitch_semitones),
            voice_body=str(payload.voice_body),
        )

        final_duration = probe_duration_seconds(draft_file, ffmpeg_env) or duration_sec
        perf = f"{final_duration:.1f}s" if final_duration else "Ready"
        if elapsed_sec and peak_vram_mb:
            perf = f"{perf} in {elapsed_sec:.1f}s (GPU {peak_vram_mb} MB)"
        elif elapsed_sec and eff_device == "cpu":
            perf = f"{perf} in {elapsed_sec:.1f}s (CPU · {eff_threads}T)"
        tone_note = ""
        if abs(float(payload.pitch_semitones)) >= 0.05 or payload.voice_body != "natural":
            p_str = f"{payload.pitch_semitones:+.1f}st" if abs(float(payload.pitch_semitones)) >= 0.05 else ""
            b_str = payload.voice_body.capitalize() if payload.voice_body != "natural" else ""
            tone_note = f" · {' '.join(x for x in (p_str, b_str) if x)}"
        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            detail=f"Draft in cache · {perf}{tone_note} — preview & Save to Project",
            is_draft=True,
            saved=False,
            can_remaster=True,
            draft_file=draft_file.name,
            output_format=payload.output_format,
            speed=float(payload.speed),
            pitch_semitones=float(payload.pitch_semitones),
            voice_body=str(payload.voice_body),
            output_file="",
            name=suggested_name,
            suggested_name=suggested_name,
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

    try:
        target_rel = to_project_rel(target_dir)
    except Exception:
        target_rel = target_dir.relative_to(base_dir).as_posix() if target_dir != base_dir else ""
    suggested_name = build_suggested_name(payload.filename, payload.output_format, script_text=cleaned_text)
    preview_title = (payload.filename or "").strip() or suggested_name.rsplit(".", 1)[0]
    job = job_queue.create(
        VOICE_NAMESPACE,
        {
            "kind": "generate",
            "title": preview_title,
            "model_label": selected_model["label"],
            "target_folder": target_rel,
            "output_format": payload.output_format,
            "suggested_name": suggested_name,
            "is_draft": True,
            "saved": False,
            "draft_file": "",
            "output_file": "",
            "detail": f"Queued ({selected_model['label']})...",
            "cloned": ref_media is not None,
        },
    )
    job_queue.submit(_run_generate_voice_job, job["job_id"], payload, base_dir, target_dir, ref_media, get_effective_hf_token(), selected_model)
    return job


def get_voice_draft_file_service(job_id: str) -> tuple[Path, str]:
    job = job_queue.get(job_id, VOICE_NAMESPACE)
    draft_name = str(job.get("draft_file") or "") if job else ""
    found = find_existing_draft(job_id, draft_file=draft_name)
    if found is None:
        raise HTTPException(status_code=404, detail="Cached draft voice not found.")
    return found, media_type_for_draft(found)


def finalize_voice_job_service(job_id: str, payload: FinalizeVoiceRequest) -> dict:
    job = job_queue.get(job_id, VOICE_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Voice job not found.")
    if job.get("saved") and job.get("output_file"):
        return job
    if job.get("status") != "completed":
        raise HTTPException(status_code=409, detail="Wait until voice generation finishes before finalizing.")
    saved = finalize_draft_to_project(
        job,
        target_folder_override=payload.target_folder,
        filename_override=payload.filename,
    )
    dest_label = f"{saved['target_folder']}/{saved['name']}" if saved["target_folder"] else saved["name"]
    job_queue.update(
        job_id,
        is_draft=False,
        saved=True,
        can_remaster=False,
        draft_file="",
        output_file=saved["output_file"],
        name=saved["name"],
        target_folder=saved["target_folder"],
        detail=f"Finalized & saved → {dest_label}",
    )
    return job_queue.get(job_id, VOICE_NAMESPACE) or {**job, **saved, "is_draft": False, "saved": True}


def remaster_voice_draft_service(job_id: str, payload: RemasterDraftRequest) -> dict:
    """Re-apply Pitch, Voice Body & Speed to a cached draft in ~1s without re-running GPU inference."""
    job = job_queue.get(job_id, VOICE_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Voice draft job not found.")
    if job.get("saved"):
        raise HTTPException(status_code=409, detail="Already saved to project. Generate a new draft to modify tone.")
    raw_path = find_existing_raw_draft(job_id)
    if raw_path is None:
        raise HTTPException(status_code=404, detail="Raw draft audio is no longer in cache. Generate again to tweak tone.")

    out_fmt = payload.output_format or str(job.get("output_format") or "wav")
    old_draft = find_existing_draft(job_id, draft_file=str(job.get("draft_file") or ""))
    new_draft = draft_path_for(job_id, out_fmt)
    ffmpeg_env = get_portable_env()

    master_voice_output(
        raw_wav=raw_path,
        dest_file=new_draft,
        output_format=out_fmt,
        speed=float(payload.speed),
        job_id=job_id,
        env=ffmpeg_env,
        pitch_semitones=float(payload.pitch_semitones),
        voice_body=str(payload.voice_body),
    )
    if old_draft is not None and old_draft != new_draft:
        old_draft.unlink(missing_ok=True)

    final_dur = probe_duration_seconds(new_draft, ffmpeg_env) or float(job.get("duration") or 0.0)
    ext = ".mp3" if out_fmt == "mp3" else ".wav"
    cur_stem = str(job.get("suggested_name") or job.get("name") or "voiceover").rsplit(".", 1)[0]
    next_name = f"{cur_stem}{ext}"
    p_str = f"{payload.pitch_semitones:+.1f}st" if abs(float(payload.pitch_semitones)) >= 0.05 else "0st"
    job_queue.update(
        job_id,
        draft_file=new_draft.name,
        output_format=out_fmt,
        name=next_name,
        suggested_name=next_name,
        duration=round(final_dur, 2),
        speed=float(payload.speed),
        pitch_semitones=float(payload.pitch_semitones),
        voice_body=str(payload.voice_body),
        detail=f"Re-toned draft · {final_dur:.1f}s ({p_str} · {payload.voice_body.capitalize()} · {payload.speed:.2f}x)",
    )
    return job_queue.get(job_id, VOICE_NAMESPACE) or job


def list_master_profiles_service() -> dict:
    return {"profiles": list_master_profiles()}


def save_master_profile_service(payload: MasterVoiceProfileRequest) -> dict:
    saved = upsert_master_profile(payload.model_dump())
    return {"status": "ok", "profile": saved, "profiles": list_master_profiles()}


def update_master_profile_service(profile_id: str, payload: MasterVoiceProfileRequest) -> dict:
    saved = upsert_master_profile(payload.model_dump(), target_id=profile_id)
    return {"status": "ok", "profile": saved, "profiles": list_master_profiles()}


def delete_master_profile_service(profile_id: str) -> dict:
    if not delete_master_profile(profile_id):
        raise HTTPException(status_code=404, detail="Master voice profile not found.")
    return {"status": "ok", "profiles": list_master_profiles()}


def discard_voice_draft_service(job_id: str) -> dict:
    job = job_queue.get(job_id, VOICE_NAMESPACE)
    if job is None:
        deleted = delete_draft_file(job_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Voice draft not found.")
        return {"status": "ok", "discarded": True, "job_id": job_id}
    if job.get("status") not in {"completed", "error", "cancelled"}:
        raise HTTPException(status_code=409, detail="Cancel this running job before discarding it.")
    delete_draft_file(job_id, draft_file=str(job.get("draft_file") or ""))
    job_queue.remove(job_id, VOICE_NAMESPACE)
    return {"status": "ok", "discarded": True, "job_id": job_id}


def list_voice_jobs_service() -> dict:
    return {"jobs": job_queue.list(VOICE_NAMESPACE)}


def cancel_voice_job_service(job_id: str) -> dict:
    res = job_queue.cancel(job_id, VOICE_NAMESPACE)
    if res is None:
        raise HTTPException(status_code=404, detail="Voice job not found.")
    return res


def clear_voice_jobs_service() -> dict:
    all_jobs = job_queue.list(VOICE_NAMESPACE)
    keep_ids: set[str] = set()
    for j in all_jobs:
        if j.get("status") in {"completed", "error", "cancelled"}:
            if j.get("is_draft") or j.get("draft_file"):
                delete_draft_file(str(j["job_id"]), draft_file=str(j.get("draft_file") or ""))
        else:
            keep_ids.add(str(j["job_id"]))
    cleared = job_queue.clear_finished(VOICE_NAMESPACE)
    cleanup_orphaned_drafts(keep_job_ids=keep_ids)
    return {"cleared": cleared}
