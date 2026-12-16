import gc
import os
from pathlib import Path
import subprocess
import threading
from typing import Callable
import wave
import numpy as np
from backend.app.core.config import settings
from backend.app.core.job_queue import terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env, resolve_ffmpeg_exe
from backend.app.shared.gpu_detect import active_compute_device
from backend.app.shared.model_resolver import (
    WHISPER_KNOWN_REPOS,
    get_category_dir,
    get_whisper_target_dir,
    list_custom_whisper_models,
    list_installed_whisper_ids,
    resolve_whisper_model_source,
)

_WHISPER_LOCK = threading.Lock()

SUPPORTED_WHISPER_MODELS: list[dict] = [
    {"id": "tiny", "label": "Tiny (Fastest · ~75MB)", "vram_hint": "~0.5 GB"},
    {"id": "base", "label": "Base (Very Fast · ~145MB)", "vram_hint": "~0.7 GB"},
    {"id": "small", "label": "Small (Balanced · ~465MB)", "vram_hint": "~1.1 GB"},
    {"id": "medium", "label": "Medium (High Accuracy · ~1.5GB)", "vram_hint": "~2.4 GB"},
    {"id": "large-v3-turbo", "label": "Large-v3 Turbo (Best · ~1.6GB)", "vram_hint": "~2.6 GB"},
]

SUPPORTED_LANGUAGES: list[dict] = [
    {"id": "auto", "label": "Auto Detect"},
    {"id": "en", "label": "English"},
    {"id": "bn", "label": "Bengali (বাংলা)"},
    {"id": "hi", "label": "Hindi (हिन्दी)"},
    {"id": "ur", "label": "Urdu"},
    {"id": "ar", "label": "Arabic"},
    {"id": "es", "label": "Spanish"},
    {"id": "fr", "label": "French"},
    {"id": "de", "label": "German"},
    {"id": "ja", "label": "Japanese"},
]


def get_whisper_cache_dir() -> Path:
    return get_category_dir("whisper")


def list_all_whisper_models() -> list[dict]:
    return [*SUPPORTED_WHISPER_MODELS, *list_custom_whisper_models()]


def list_cached_whisper_models() -> list[str]:
    return list_installed_whisper_ids()


def extract_audio_16k_wav(
    src_media: Path,
    dest_wav: Path,
    on_proc: Callable[[subprocess.Popen | None], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> None:
    """Extract 16kHz mono PCM WAV into cache/tmp/ for clean Whisper transcription."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        str(src_media),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        "-loglevel",
        "error",
        str(dest_wav),
    ]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        env=get_portable_env(),
    )
    if on_proc:
        on_proc(proc)
    try:
        stderr_text = proc.stderr.read().strip() if proc.stderr else ""
        rc = proc.wait()
        if is_cancelled and is_cancelled():
            terminate_subprocess(proc)
            dest_wav.unlink(missing_ok=True)
            raise RuntimeError("Transcription cancelled by user.")
        if rc != 0 or not dest_wav.is_file():
            dest_wav.unlink(missing_ok=True)
            raise RuntimeError(f"Audio extraction failed: {stderr_text or f'FFmpeg exit {rc}'}")
    finally:
        if on_proc:
            on_proc(None)


def _load_wav_as_float32(wav_path: Path) -> np.ndarray:
    """
    Read FFmpeg-extracted 16kHz mono PCM16 WAV directly into a float32 NumPy array.
    Bypasses PyAV's av.open() completely so PyAV 19+ never conflicts with faster-whisper!
    """
    with wave.open(str(wav_path), "rb") as wf:
        if wf.getnchannels() != 1 or wf.getsampwidth() != 2 or wf.getframerate() != 16000:
            raise RuntimeError("Expected 16kHz mono 16-bit PCM WAV for Whisper transcription.")
        raw = wf.readframes(wf.getnframes())
    if not raw:
        return np.zeros(0, dtype=np.float32)
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def transcribe_wav_file(
    wav_path: Path,
    *,
    model_size: str = "small",
    language: str = "auto",
    duration_hint: float = 0.0,
    on_stage: Callable[[str], None] | None = None,
    on_progress: Callable[[float], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> dict:
    """
    Run faster-whisper with word timestamps.
    - GPU (6GB VRAM safe): cuda + int8_float16 (fallback float16 -> cpu int8)
    - CPU: cpu + int8
    - Models stored strictly inside ./cache/hf/whisper/
    - Releases model & VRAM cleanly in finally block to avoid Voice Studio collisions.
    """
    from faster_whisper import WhisperModel

    os.environ["HF_HOME"] = str(settings.resolved_cache_dir / "hf")
    resolved_src, is_local = resolve_whisper_model_source(model_size)

    # Download fresh official Whisper models into portable models/whisper/<id>/ as real files (no symlinks)
    if not is_local and model_size in WHISPER_KNOWN_REPOS:
        from huggingface_hub import snapshot_download

        target_dir = get_whisper_target_dir(model_size)
        target_dir.mkdir(parents=True, exist_ok=True)
        if on_stage:
            on_stage(f"Downloading Whisper '{model_size}' into models/whisper/{model_size}/...")
        snapshot_download(
            repo_id=WHISPER_KNOWN_REPOS[model_size],
            local_dir=str(target_dir),
            allow_patterns=["model.bin", "config.json", "tokenizer.json", "vocabulary.*", "preprocessor_config.json"],
        )
        resolved_src, is_local = resolve_whisper_model_source(model_size)

    device = active_compute_device()
    cpu_threads = max(1, min(8, os.cpu_count() or 4))

    def _load_model() -> tuple[WhisperModel, str, str]:
        if device == "cuda":
            for ctype in ("int8_float16", "float16"):
                try:
                    m = WhisperModel(
                        resolved_src,
                        device="cuda",
                        compute_type=ctype,
                        local_files_only=is_local,
                    )
                    return m, "cuda", ctype
                except Exception:
                    continue
        m = WhisperModel(
            resolved_src,
            device="cpu",
            compute_type="int8",
            cpu_threads=cpu_threads,
            local_files_only=is_local,
        )
        return m, "cpu", "int8"

    with _WHISPER_LOCK:
        if is_cancelled and is_cancelled():
            raise RuntimeError("Transcription cancelled by user.")

        if on_stage:
            on_stage(f"Loading Whisper '{model_size}' ({device.upper()})...")

        model = None
        try:
            model, used_device, used_compute = _load_model()
            if is_cancelled and is_cancelled():
                raise RuntimeError("Transcription cancelled by user.")

            if on_stage:
                on_stage(f"Transcribing on {used_device.upper()} ({used_compute})...")

            lang_arg = None if not language or language.lower() == "auto" else language.lower().strip()
            audio_f32 = _load_wav_as_float32(wav_path)
            if audio_f32.size == 0:
                raise RuntimeError("Extracted audio track is silent or empty.")

            segments_iter, info = model.transcribe(
                audio_f32,
                language=lang_arg,
                word_timestamps=True,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 400},
                beam_size=5,
            )

            total_dur = max(float(getattr(info, "duration", 0.0) or 0.0), float(duration_hint or 0.0))
            detected_lang = str(getattr(info, "language", "") or lang_arg or "en")
            collected: list[dict] = []

            for seg in segments_iter:
                if is_cancelled and is_cancelled():
                    raise RuntimeError("Transcription cancelled by user.")

                words_out: list[dict] = []
                for w in getattr(seg, "words", None) or []:
                    w_txt = str(getattr(w, "word", "") or "").strip()
                    if not w_txt:
                        continue
                    words_out.append(
                        {
                            "word": w_txt,
                            "start": round(max(0.0, float(w.start)), 3),
                            "end": round(max(float(w.start), float(w.end)), 3),
                        }
                    )

                collected.append(
                    {
                        "start": round(max(0.0, float(seg.start)), 3),
                        "end": round(max(float(seg.start), float(seg.end)), 3),
                        "text": str(seg.text or "").strip(),
                        "words": words_out,
                    }
                )

                if total_dur > 0 and on_progress:
                    pct = min(99.0, max(0.0, (float(seg.end) / total_dur) * 100.0))
                    on_progress(round(pct, 1))

            if on_progress:
                on_progress(100.0)

            return {
                "language": detected_lang,
                "duration": round(total_dur, 3),
                "device_used": used_device,
                "compute_type": used_compute,
                "segments": collected,
            }
        finally:
            if model is not None:
                del model
            gc.collect()
