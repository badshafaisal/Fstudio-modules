from fastapi import HTTPException
from backend.app.core.path_guard import resolve_safe_dir, resolve_safe_path
from backend.app.shared.ffmpeg_client import run_ffmpeg_convert
from backend.app.shared.file_helpers import unique_dest_path
from .schemas import VideoToAudioRequest


def video_to_audio_service(payload: VideoToAudioRequest) -> dict:
    source = resolve_safe_path(payload.source_path)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source media file not found.")

    base, dest_dir = resolve_safe_dir(payload.target_folder)
    dest_dir.mkdir(parents=True, exist_ok=True)

    ext = ".wav" if payload.format == "audio_wav" else ".mp3"
    dest_file = unique_dest_path(dest_dir, source.stem, ext, fallback="audio")

    try:
        run_ffmpeg_convert(src_file=source, dest_file=dest_file, mode=payload.format)
    except Exception as exc:
        dest_file.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    rel_path = dest_file.relative_to(base).as_posix()
    return {
        "status": "ok",
        "output_file": rel_path,
        "name": dest_file.name,
        "size": dest_file.stat().st_size,
    }
