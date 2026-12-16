from fastapi import APIRouter, Query
from fastapi.responses import FileResponse
from .schemas import DownloaderSettingsRequest, StartDownloadRequest
from .ytdlp_service import (
    cancel_job_service,
    clear_finished_jobs_service,
    get_job_status_service,
    get_settings_service,
    list_jobs_service,
    resolve_preview_proxy,
    save_settings_service,
    start_download_service,
)

router = APIRouter(prefix="/api/downloader", tags=["downloader"])


@router.get("/settings")
def get_downloader_settings() -> dict:
    return get_settings_service()


@router.post("/settings")
def save_downloader_settings(payload: DownloaderSettingsRequest) -> dict:
    return save_settings_service(payload)


@router.post("/start")
def start_download(payload: StartDownloadRequest) -> dict:
    return start_download_service(payload)


@router.get("/preview")
def get_video_preview_proxy(path: str = Query(...), auto_build: bool = Query(True)):
    return FileResponse(resolve_preview_proxy(path, auto_build=auto_build), media_type="video/mp4")


@router.get("/jobs")
def list_jobs() -> dict:
    return list_jobs_service()


@router.get("/status/{job_id}")
def get_job_status(job_id: str) -> dict:
    return get_job_status_service(job_id)


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str) -> dict:
    return cancel_job_service(job_id)


@router.delete("/jobs/clear")
def clear_finished_jobs() -> dict:
    return clear_finished_jobs_service()
