import mimetypes
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import unquote, urlsplit
from fastapi import HTTPException
import requests
from backend.app.core.config import settings
from backend.app.core.database import get_app_setting, set_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.core.path_guard import (
    get_projects_root,
    mask_proxy_url,
    resolve_safe_dir,
    resolve_safe_path,
    validate_proxy_url,
)
from backend.app.shared.ffmpeg_client import ensure_preview_mp4, get_portable_env
from backend.app.shared.file_helpers import IMAGE_EXTS, unique_dest_path
from backend.app.shared.gpu_detect import active_compute_device
from .mov_converter import convert_and_finalize
from .schemas import (
    DownloadMode,
    DownloaderSettingsRequest,
    MediaType,
    QualityOption,
    StartDownloadRequest,
    VIDEO_DOWNLOAD_MODES,
)

JOB_NAMESPACE = "downloader"
PROGRESS_RE = re.compile(
    r"\[download\]\s+(\d+(?:\.\d+)?)%.*?(?:at\s+([^\s]+))?.*?(?:ETA\s+([^\s]+))?"
)


def _build_format_selector(mode: DownloadMode, quality: QualityOption) -> str:
    if mode in {"audio_mp3", "audio_wav"}:
        return "bestaudio/best"
    if quality == "1080p":
        return "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b"
    if quality == "720p":
        return "bv*[height<=720]+ba/b[height<=720]/bv*+ba/b"
    if quality == "480p":
        return "bv*[height<=480]+ba/b[height<=480]/bv*+ba/b"
    return "bv*+ba/b"


def _download_image(
    job_id: str,
    url: str,
    tmp_job_dir: Path,
    target_dir: Path,
    proxy: str,
    env: dict[str, str],
) -> Path:
    proxies = {"http": proxy, "https": proxy} if proxy else None
    headers = {"User-Agent": "Mozilla/5.0 (Fstudio Media Downloader)"}

    try:
        with requests.get(url, headers=headers, proxies=proxies, stream=True, timeout=30) as resp:
            content_type = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            if resp.ok and content_type.startswith("image/"):
                url_name = Path(unquote(urlsplit(url).path)).name
                stem = Path(url_name).stem if url_name else "image"
                ext = Path(url_name).suffix.lower()
                if ext not in IMAGE_EXTS:
                    guessed = mimetypes.guess_extension(content_type) or ".jpg"
                    ext = ".jpg" if guessed == ".jpe" else guessed
                job_queue.update(job_id, title=stem, percent=20.0)

                tmp_img = tmp_job_dir / f"{stem}{ext}"
                total = int(resp.headers.get("content-length") or 0)
                downloaded = 0
                with tmp_img.open("wb") as f:
                    for chunk in resp.iter_content(chunk_size=65536):
                        if job_queue.is_cancelled(job_id):
                            raise RuntimeError("Download cancelled by user.")
                        if chunk:
                            f.write(chunk)
                            downloaded += len(chunk)
                            if total > 0:
                                job_queue.update(
                                    job_id,
                                    percent=round(min(99.0, downloaded / total * 100.0), 1),
                                )

                final_dest = unique_dest_path(target_dir, stem, ext)
                shutil.move(str(tmp_img), str(final_dest))
                return final_dest
    except RuntimeError:
        raise
    except Exception:
        pass

    python_exe = str(settings.venv_python_bin) if settings.venv_python_bin.is_file() else sys.executable
    ffmpeg_dir = settings.resolved_runtime_dir / "ffmpeg"
    cmd = [
        python_exe,
        "-m",
        "yt_dlp",
        "--no-playlist",
        "--restrict-filenames",
        "--skip-download",
        "--write-thumbnail",
        "--convert-thumbnails",
        "png",
        "-o",
        str(tmp_job_dir / "%(title).120s.%(ext)s"),
    ]
    if ffmpeg_dir.is_dir():
        cmd.extend(["--ffmpeg-location", str(ffmpeg_dir)])
    if proxy:
        cmd.extend(["--proxy", proxy])
    cmd.append(url)

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    job_queue.set_proc(job_id, proc)
    try:
        out = proc.stdout.read() if proc.stdout else ""
        rc = proc.wait()
    finally:
        job_queue.set_proc(job_id, None)

    if job_queue.is_cancelled(job_id):
        raise RuntimeError("Download cancelled by user.")
    if rc != 0:
        raise RuntimeError(f"Could not download image or thumbnail: {out.strip() or f'exit {rc}'}")

    img_files = [p for p in tmp_job_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS]
    if not img_files:
        raise RuntimeError("No image or thumbnail found at the provided URL.")

    chosen = max(img_files, key=lambda p: p.stat().st_size)
    job_queue.update(job_id, title=chosen.stem)
    final_dest = unique_dest_path(target_dir, chosen.stem, chosen.suffix.lower())
    shutil.move(str(chosen), str(final_dest))
    return final_dest


def _run_download_job(
    job_id: str,
    url: str,
    media_type: MediaType,
    base_projects_dir: Path,
    target_dir: Path,
    mode: DownloadMode,
    quality: QualityOption,
    keep_original: bool,
    proxy: str,
) -> None:
    tmp_job_dir = settings.resolved_cache_dir / "tmp" / "downloads" / job_id
    tmp_job_dir.mkdir(parents=True, exist_ok=True)
    env = get_portable_env()

    try:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", speed="", eta="")
            return

        target_dir.mkdir(parents=True, exist_ok=True)
        job_queue.update(job_id, status="downloading", percent=0.0, speed="", eta="")

        if media_type == "image":
            final_dest = _download_image(job_id, url, tmp_job_dir, target_dir, proxy, env)
            rel_output = final_dest.relative_to(base_projects_dir).as_posix()
            job_queue.update(
                job_id,
                status="completed",
                percent=100.0,
                speed="",
                eta="",
                output_file=rel_output,
                preview_ready=False,
                error="",
            )
            return

        python_exe = str(settings.venv_python_bin) if settings.venv_python_bin.is_file() else sys.executable
        ffmpeg_dir = settings.resolved_runtime_dir / "ffmpeg"
        out_template = str(tmp_job_dir / "%(title).120s.%(ext)s")

        cmd = [
            python_exe,
            "-m",
            "yt_dlp",
            "--no-playlist",
            "--restrict-filenames",
            "--newline",
            "--progress",
            "-f",
            _build_format_selector(mode, quality),
            "-o",
            out_template,
            "--print",
            "after_move:FSTUDIO_FILE:%(filepath)s",
        ]
        if media_type == "video":
            cmd.extend(["--merge-output-format", "mp4"])
        if ffmpeg_dir.is_dir():
            cmd.extend(["--ffmpeg-location", str(ffmpeg_dir)])
        if proxy:
            cmd.extend(["--proxy", proxy])
        cmd.append(url)

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env=env,
        )
        job_queue.set_proc(job_id, proc)

        downloaded_path: Path | None = None
        last_error_line = ""

        try:
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                if job_queue.is_cancelled(job_id):
                    terminate_subprocess(proc)
                    break
                line = raw_line.strip()
                if not line:
                    continue
                if line.startswith("FSTUDIO_FILE:"):
                    candidate = Path(line.split("FSTUDIO_FILE:", 1)[1].strip())
                    if candidate.is_file():
                        downloaded_path = candidate
                        job_queue.update(job_id, title=candidate.stem)
                    continue
                if line.startswith("[download] Destination:"):
                    dest_name = Path(line.split("Destination:", 1)[1].strip()).stem
                    if dest_name:
                        job_queue.update(job_id, title=dest_name)
                if "ERROR:" in line:
                    last_error_line = line
                match = PROGRESS_RE.search(line)
                if match:
                    job_queue.update(
                        job_id,
                        percent=round(float(match.group(1)), 1),
                        speed=match.group(2) or "",
                        eta=match.group(3) or "",
                    )

            rc = proc.wait()
        finally:
            job_queue.set_proc(job_id, None)

        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", speed="", eta="")
            return

        if rc != 0:
            raise RuntimeError(last_error_line or f"yt-dlp exited with code {rc}")

        if downloaded_path is None or not downloaded_path.is_file():
            candidates = [
                p
                for p in tmp_job_dir.iterdir()
                if p.is_file() and not p.name.endswith((".part", ".ytdl", ".temp"))
            ]
            if not candidates:
                raise RuntimeError("Download finished but no output media file was found.")
            downloaded_path = max(candidates, key=lambda p: p.stat().st_size)

        job_queue.update(job_id, title=downloaded_path.stem)
        # Check free disk space BEFORE heavy DNxHR / FFmpeg conversion to fail fast cleanly
        min_bytes = 1_200_000_000 if str(mode).startswith("davinci_dnxhr") else 250_000_000
        for check_dir in (tmp_job_dir, target_dir):
            try:
                free_b = shutil.disk_usage(check_dir).free
            except OSError:
                continue
            if free_b < min_bytes:
                free_gb = free_b / (1024 ** 3)
                hint = (
                    "Switch format to 'Original .mp4' or 'DNxHR LB (Proxy)', or free up disk space."
                    if str(mode).startswith("davinci_dnxhr")
                    else "Free up disk space on your projects drive and retry."
                )
                raise RuntimeError(f"Not enough free disk space ({free_gb:.2f} GB left). {hint}")

        # Serialize heavy FFmpeg conversion so multiple DNxHR jobs never fill disk or choke CPU simultaneously
        with job_queue.heavy_slot(job_id, waiting_detail="Waiting for another conversion/render to finish..."):
            rel_output, preview_ready = convert_and_finalize(
                job_id=job_id,
                downloaded_path=downloaded_path,
                tmp_job_dir=tmp_job_dir,
                base_projects_dir=base_projects_dir,
                target_dir=target_dir,
                media_type=media_type,
                mode=mode,
                keep_original=keep_original,
                env=env,
            )

        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            speed="",
            eta="",
            output_file=rel_output,
            preview_ready=preview_ready,
            error="",
        )
    except Exception as exc:
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", speed="", eta="")
        else:
            err_msg = str(exc)
            if "No space left on device" in err_msg:
                try:
                    free_gb = shutil.disk_usage(target_dir).free / (1024 ** 3)
                except OSError:
                    free_gb = 0.0
                err_msg = (
                    f"Disk full ({free_gb:.2f} GB free) while converting to {mode}. "
                    "Switch URL Downloader format to 'Original .mp4' or 'DNxHR LB', or free up space on your drive."
                )
            job_queue.update(job_id, status="error", speed="", eta="", error=err_msg)
    finally:
        job_queue.finish_cleanup(job_id)
        shutil.rmtree(tmp_job_dir, ignore_errors=True)


def get_settings_service() -> dict:
    saved_proxy = get_app_setting("downloader.proxy", "").strip()
    effective_proxy = saved_proxy if saved_proxy else (settings.download_proxy or "").strip()
    default_mode = get_app_setting("downloader.default_mode", "davinci_dnxhr").strip() or "davinci_dnxhr"
    if default_mode not in VIDEO_DOWNLOAD_MODES:
        default_mode = "davinci_dnxhr"
    keep_original = get_app_setting("downloader.keep_original", "false").strip().lower() == "true"

    return {
        "download_proxy": effective_proxy,
        "proxy_from_env": bool(not saved_proxy and settings.download_proxy),
        "default_mode": default_mode,
        "keep_original_file": keep_original,
        "compute_device": active_compute_device(),
    }


def save_settings_service(payload: DownloaderSettingsRequest) -> dict:
    validated_proxy = validate_proxy_url(payload.download_proxy)
    set_app_setting("downloader.proxy", validated_proxy)
    set_app_setting("downloader.default_mode", payload.default_mode)
    set_app_setting("downloader.keep_original", "true" if payload.keep_original_file else "false")
    return get_settings_service()


def start_download_service(payload: StartDownloadRequest) -> dict:
    url = (payload.url or "").strip()
    if not url or not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Please enter a valid http:// or https:// media URL.")

    if payload.media_type == "video":
        if payload.mode in VIDEO_DOWNLOAD_MODES:
            mode: DownloadMode = payload.mode
            set_app_setting("downloader.default_mode", mode)
        else:
            saved_default = get_app_setting("downloader.default_mode", "davinci_dnxhr").strip()
            mode = saved_default if saved_default in VIDEO_DOWNLOAD_MODES else "davinci_dnxhr"  # type: ignore[assignment]
    elif payload.media_type == "audio":
        mode = payload.mode if payload.mode in {"audio_wav", "audio_mp3"} else "audio_wav"
    else:
        mode = "image_auto"

    base_dir, target_dir = resolve_safe_dir(payload.target_folder, payload.create_subfolder)

    if payload.proxy_override is None:
        saved_proxy = get_app_setting("downloader.proxy", "").strip()
        effective_proxy = saved_proxy if saved_proxy else (settings.download_proxy or "").strip()
    else:
        effective_proxy = validate_proxy_url(payload.proxy_override)

    rel_target = "" if target_dir == base_dir else target_dir.relative_to(base_dir).as_posix()
    job_record = job_queue.create(
        JOB_NAMESPACE,
        {
            "url": url,
            "title": url,
            "media_type": payload.media_type,
            "mode": mode,
            "quality": payload.quality,
            "target_folder": rel_target,
            "output_file": "",
            "preview_ready": False,
            "speed": "",
            "eta": "",
            "proxy_used": mask_proxy_url(effective_proxy),
        },
    )

    job_queue.submit(
        _run_download_job,
        job_record["job_id"],
        url,
        payload.media_type,
        base_dir,
        target_dir,
        mode,
        payload.quality,
        False if mode == "original_mp4" else payload.keep_original,
        effective_proxy,
    )

    return {"status": "ok", "job": job_record}


def resolve_preview_proxy(path: str, auto_build: bool = True) -> Path:
    base = get_projects_root()
    target = resolve_safe_path(path)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")

    rel_posix = target.relative_to(base).as_posix()
    preview_file = ensure_preview_mp4(target, rel_posix, auto_build=auto_build)
    if preview_file is None:
        raise HTTPException(status_code=404, detail="No web preview proxy available for this file.")
    return preview_file


def list_jobs_service() -> dict:
    return {"jobs": job_queue.list(JOB_NAMESPACE)}


def get_job_status_service(job_id: str) -> dict:
    job = job_queue.get(job_id, namespace=JOB_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Download job not found.")
    return {"job": job}


def cancel_job_service(job_id: str) -> dict:
    job = job_queue.cancel(job_id, namespace=JOB_NAMESPACE)
    if job is None:
        raise HTTPException(status_code=404, detail="Download job not found.")
    return {"status": "ok", "job_id": job_id, "job": job}


def clear_finished_jobs_service() -> dict:
    return {"status": "ok", "cleared": job_queue.clear_finished(JOB_NAMESPACE)}
