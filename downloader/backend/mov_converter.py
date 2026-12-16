from pathlib import Path
import shutil
from backend.app.core.job_queue import job_queue
from backend.app.shared.ffmpeg_client import (
    generate_minimal_preview_mp4,
    preview_cache_path,
    run_ffmpeg_convert,
)
from backend.app.shared.file_helpers import unique_dest_path
from .schemas import DownloadMode, MediaType

EXT_MAP: dict[str, str] = {
    "davinci_dnxhr_lb": ".mov",
    "davinci_dnxhr": ".mov",
    "davinci_dnxhr_hq": ".mov",
    "davinci_h264": ".mov",
    "original_mp4": ".mp4",
    "audio_wav": ".wav",
    "audio_mp3": ".mp3",
}


def convert_and_finalize(
    job_id: str,
    downloaded_path: Path,
    tmp_job_dir: Path,
    base_projects_dir: Path,
    target_dir: Path,
    media_type: MediaType,
    mode: DownloadMode,
    keep_original: bool,
    env: dict[str, str],
) -> tuple[str, bool]:
    """Convert downloaded media to DaVinci .mov or audio (or keep original .mp4), move to target folder, and build preview proxy."""
    stem = downloaded_path.stem
    if mode == "original_mp4":
        src_ext = downloaded_path.suffix.lower() or ".mp4"
        final_dest = unique_dest_path(target_dir, stem, src_ext)
        shutil.move(str(downloaded_path), str(final_dest))
        rel_output = final_dest.relative_to(base_projects_dir).as_posix()
        preview_ready = False
        if media_type == "video" and src_ext in {".mkv", ".webm", ".mov", ".avi"}:
            job_queue.update(job_id, status="proxying", percent=95.0, speed="Building web preview", eta="")
            preview_dest = preview_cache_path(rel_output)
            preview_ready = generate_minimal_preview_mp4(
                src_file=final_dest,
                preview_dest=preview_dest,
                env=env,
                on_proc=lambda pr: job_queue.set_proc(job_id, pr),
                is_cancelled=lambda: job_queue.is_cancelled(job_id),
            )
        return rel_output, preview_ready

    target_ext = EXT_MAP[mode]
    job_queue.update(job_id, status="converting", percent=0.0, speed="", eta="")

    temp_converted = tmp_job_dir / f"{stem}_converted{target_ext}"
    run_ffmpeg_convert(
        src_file=downloaded_path,
        dest_file=temp_converted,
        mode=mode,
        env=env,
        on_progress=lambda p: job_queue.update(job_id, percent=p),
        on_proc=lambda pr: job_queue.set_proc(job_id, pr),
        is_cancelled=lambda: job_queue.is_cancelled(job_id),
        on_fallback=lambda: job_queue.update(job_id, percent=0.0, speed="CPU fallback"),
    )

    final_dest = unique_dest_path(target_dir, stem, target_ext)
    shutil.move(str(temp_converted), str(final_dest))
    rel_output = final_dest.relative_to(base_projects_dir).as_posix()

    preview_ready = False
    if media_type == "video":
        job_queue.update(job_id, status="proxying", percent=95.0, speed="Building web preview", eta="")
        preview_dest = preview_cache_path(rel_output)
        preview_ready = generate_minimal_preview_mp4(
            src_file=downloaded_path,
            preview_dest=preview_dest,
            env=env,
            on_proc=lambda pr: job_queue.set_proc(job_id, pr),
            is_cancelled=lambda: job_queue.is_cancelled(job_id),
        )

    if keep_original and downloaded_path.is_file():
        orig_dest = unique_dest_path(
            target_dir,
            f"{stem}_original",
            downloaded_path.suffix or ".mp4",
        )
        shutil.move(str(downloaded_path), str(orig_dest))

    return rel_output, preview_ready
