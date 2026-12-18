from datetime import datetime
import os
from pathlib import Path
import re
import shutil
import time
import uuid
from fastapi import HTTPException, UploadFile
from backend.app.core.config import settings
from backend.app.core.path_guard import get_projects_root, resolve_safe_dir, resolve_safe_path
from backend.app.shared.ffmpeg_client import probe_duration_seconds
from backend.app.shared.file_helpers import AUDIO_EXTS
from .audio_pipeline import FORMAT_EXT, resolve_codec_spec, transcode_audio_file
from .schemas import AudioDspOptions, AudioFormat, BitDepth, ChannelMode, ProcessExistingRequest, SampleRate

MAX_UPLOAD_BYTES = 512 * 1024 * 1024  # 512 MB safety cap
_UNSAFE_FILENAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')


def recorder_tmp_dir() -> Path:
    d = settings.resolved_cache_dir / "tmp" / "voice_recorder"
    d.mkdir(parents=True, exist_ok=True)
    return d


def cleanup_stale_tmp(max_age_sec: int = 1800) -> int:
    root = settings.resolved_cache_dir / "tmp" / "voice_recorder"
    if not root.is_dir():
        return 0
    now = time.time()
    removed = 0
    for item in root.iterdir():
        try:
            if (now - item.stat().st_mtime) < max_age_sec:
                continue
            if item.is_dir():
                shutil.rmtree(item, ignore_errors=True)
            else:
                item.unlink(missing_ok=True)
            removed += 1
        except OSError:
            pass
    return removed


def sanitize_unicode_stem(stem: str, fallback: str = "voice_take") -> str:
    """Keep Unicode letters (including Bangla) while stripping OS-unsafe path chars."""
    cleaned = _UNSAFE_FILENAME_RE.sub("_", str(stem or "").strip())
    cleaned = re.sub(r"\s+", "_", cleaned)
    cleaned = re.sub(r"_+", "_", cleaned).strip("._- ")
    if not cleaned or cleaned in {".", ".."}:
        return fallback
    return cleaned[:96]


def unique_unicode_dest(directory: Path, stem: str, ext: str, fallback: str = "voice_take") -> Path:
    safe = sanitize_unicode_stem(stem, fallback=fallback)
    clean_ext = ext if ext.startswith(".") else f".{ext}"
    candidate = directory / f"{safe}{clean_ext}"
    counter = 1
    while candidate.exists():
        candidate = directory / f"{safe}_{counter}{clean_ext}"
        counter += 1
    return candidate


def _guess_upload_ext(filename: str, content_type: str) -> str:
    suffix = Path(filename or "").suffix.lower()
    if suffix in {".webm", ".ogg", ".opus", ".wav", ".m4a", ".mp4", ".mp3", ".flac"}:
        return suffix
    ct = (content_type or "").lower()
    if "ogg" in ct:
        return ".ogg"
    if "mp4" in ct or "m4a" in ct:
        return ".m4a"
    if "wav" in ct:
        return ".wav"
    return ".webm"


def _ensure_free_space(dest_dir: Path, required_bytes: int) -> None:
    try:
        free = shutil.disk_usage(dest_dir).free
        if free < required_bytes + 32 * 1024 * 1024:
            raise HTTPException(
                status_code=507,
                detail="Insufficient free disk space to save audio recording.",
            )
    except HTTPException:
        raise
    except OSError:
        pass


def get_recorder_capabilities() -> dict:
    return {
        "formats": [
            {"id": "wav", "label": "WAV PCM (Uncompressed)", "supports_bit_depth": True, "ext": ".wav"},
            {"id": "flac", "label": "FLAC (Lossless)", "supports_bit_depth": True, "ext": ".flac"},
            {"id": "mp3", "label": "MP3 (320 kbps)", "supports_bit_depth": False, "ext": ".mp3"},
            {"id": "aac", "label": "AAC / M4A (256 kbps)", "supports_bit_depth": False, "ext": ".m4a"},
            {"id": "raw_capture", "label": "Raw Browser Capture (Direct)", "supports_bit_depth": False, "ext": ".webm"},
        ],
        "bit_depths": [
            {"id": "16", "label": "16-bit (Standard / DaVinci)"},
            {"id": "24", "label": "24-bit (Studio Headroom)"},
            {"id": "32f", "label": "32-bit Float (WAV only)"},
        ],
        "sample_rates": [48000, 44100, 96000],
        "channels": ["mono", "stereo"],
    }


def save_recorded_take_service(
    audio_file: UploadFile,
    target_folder: str,
    create_subfolder: str,
    filename: str,
    fmt: AudioFormat,
    bit_depth: BitDepth,
    sample_rate: SampleRate,
    channels: ChannelMode,
    dsp: AudioDspOptions,
    keep_raw_backup: bool,
) -> dict:
    base_dir, target_dir = resolve_safe_dir(target_folder, create_subfolder)
    target_dir.mkdir(parents=True, exist_ok=True)

    raw_ext = _guess_upload_ext(audio_file.filename or "", audio_file.content_type or "")
    job_tmp = recorder_tmp_dir() / f"rec_{uuid.uuid4().hex[:12]}"
    job_tmp.mkdir(parents=True, exist_ok=True)
    src_tmp = job_tmp / f"capture{raw_ext}"

    try:
        total = 0
        with src_tmp.open("wb") as f:
            while True:
                chunk = audio_file.file.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Recording exceeds 512 MB limit.")
                f.write(chunk)

        if total == 0:
            raise HTTPException(status_code=400, detail="Recorded audio payload is empty.")

        _ensure_free_space(target_dir, total * 4)

        default_stem = f"voice_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
        stem = sanitize_unicode_stem(filename or default_stem, fallback=default_stem)

        spec = resolve_codec_spec(fmt, bit_depth, sample_rate, channels, src_ext=raw_ext)
        has_trim = dsp.trim_start_sec > 0.01 or (
            dsp.trim_end_sec is not None and dsp.trim_end_sec > dsp.trim_start_sec + 0.05
        )

        # Direct byte copy when user wants unmodified raw browser capture
        if fmt == "raw_capture" and dsp.polish_mode == "raw" and not has_trim:
            final_dest = unique_unicode_dest(target_dir, stem, raw_ext, fallback=default_stem)
            tmp_out = final_dest.with_name(f".{final_dest.name}.{uuid.uuid4().hex[:6]}.tmp")
            shutil.copy2(src_tmp, tmp_out)
            os.replace(tmp_out, final_dest)
            tags: list[str] = ["Raw Direct"]
        else:
            out_ext = raw_ext if fmt == "raw_capture" else FORMAT_EXT[fmt]
            final_dest = unique_unicode_dest(target_dir, stem, out_ext, fallback=default_stem)
            tmp_out = job_tmp / f"processed{out_ext}"
            try:
                spec, tags = transcode_audio_file(
                    src_file=src_tmp,
                    dest_file=tmp_out,
                    fmt=fmt,
                    bit_depth=bit_depth,
                    sample_rate=sample_rate,
                    channels=channels,
                    dsp=dsp,
                )
            except RuntimeError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            dest_stage = final_dest.with_name(f".{final_dest.name}.{uuid.uuid4().hex[:6]}.tmp")
            shutil.move(str(tmp_out), str(dest_stage))
            os.replace(dest_stage, final_dest)

        raw_backup_rel = ""
        if keep_raw_backup and fmt != "raw_capture":
            raw_dest = unique_unicode_dest(target_dir, f"{final_dest.stem}_raw", ".wav", fallback=f"{default_stem}_raw")
            raw_tmp = job_tmp / "raw_backup.wav"
            raw_dsp = AudioDspOptions(polish_mode="raw")
            try:
                transcode_audio_file(src_tmp, raw_tmp, "wav", bit_depth, sample_rate, channels, raw_dsp)
                raw_stage = raw_dest.with_name(f".{raw_dest.name}.{uuid.uuid4().hex[:6]}.tmp")
                shutil.move(str(raw_tmp), str(raw_stage))
                os.replace(raw_stage, raw_dest)
                raw_backup_rel = raw_dest.relative_to(base_dir).as_posix()
            except Exception:
                # Non-fatal if backup fails; primary take already succeeded
                pass

        duration = probe_duration_seconds(final_dest)
        return {
            "status": "ok",
            "path": final_dest.relative_to(base_dir).as_posix(),
            "name": final_dest.name,
            "size": final_dest.stat().st_size,
            "duration": duration,
            "format_label": spec.label,
            "dsp_applied": tags or ["Raw"],
            "raw_backup_path": raw_backup_rel,
        }
    finally:
        shutil.rmtree(job_tmp, ignore_errors=True)


def process_existing_audio_service(payload: ProcessExistingRequest) -> dict:
    """Apply DSP polish / trim / format conversion to an existing project audio file."""
    base_dir = get_projects_root()
    source = resolve_safe_path(payload.source_path, allow_root=False)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source audio file not found.")
    if source.suffix.lower() not in AUDIO_EXTS:
        raise HTTPException(status_code=400, detail="Selected file is not a supported audio format.")

    if payload.target_folder.strip():
        _, target_dir = resolve_safe_dir(payload.target_folder, "")
        target_dir.mkdir(parents=True, exist_ok=True)
    else:
        target_dir = source.parent

    fmt = "wav" if payload.format == "raw_capture" else payload.format
    out_ext = FORMAT_EXT[fmt]
    suffix = sanitize_unicode_stem(payload.overwrite_suffix or "_edited", fallback="_edited")
    base_stem = sanitize_unicode_stem(payload.filename or f"{source.stem}_{suffix}", fallback=f"{source.stem}_edited")
    final_dest = unique_unicode_dest(target_dir, base_stem, out_ext)

    _ensure_free_space(target_dir, max(source.stat().st_size * 2, 16 * 1024 * 1024))
    job_tmp = recorder_tmp_dir() / f"edit_{uuid.uuid4().hex[:12]}"
    job_tmp.mkdir(parents=True, exist_ok=True)
    try:
        tmp_out = job_tmp / f"edited{out_ext}"
        try:
            spec, tags = transcode_audio_file(
                src_file=source,
                dest_file=tmp_out,
                fmt=fmt,
                bit_depth=payload.bit_depth,
                sample_rate=payload.sample_rate,
                channels=payload.channels,
                dsp=payload.dsp,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        dest_stage = final_dest.with_name(f".{final_dest.name}.{uuid.uuid4().hex[:6]}.tmp")
        shutil.move(str(tmp_out), str(dest_stage))
        os.replace(dest_stage, final_dest)
        return {
            "status": "ok",
            "path": final_dest.relative_to(base_dir).as_posix(),
            "name": final_dest.name,
            "size": final_dest.stat().st_size,
            "duration": probe_duration_seconds(final_dest),
            "format_label": spec.label,
            "dsp_applied": tags or ["Raw"],
        }
    finally:
        shutil.rmtree(job_tmp, ignore_errors=True)
