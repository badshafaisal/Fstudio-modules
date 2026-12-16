from fastapi import APIRouter, HTTPException, Query, Request
from backend.app.core.path_guard import resolve_safe_path
from .prober import detect_capabilities, probe_video
from .schemas import VideoBatchRequest, VideoProcessRequest, VideoToAudioRequest
from .service import (
    cancel_video_job,
    clear_video_jobs,
    list_video_jobs,
    start_batch_jobs,
    start_video_job,
    video_to_audio_service,
)

router = APIRouter(prefix="/api/tools", tags=["tools"])
_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "::ffff:127.0.0.1", "localhost", "testclient"}


def _require_loopback_if_destructive(request: Request, source_action: str) -> None:
    if source_action not in {"trash", "delete"}:
        return
    host = request.client.host if request.client else ""
    if host not in _LOOPBACK_HOSTS:
        raise HTTPException(
            status_code=403,
            detail="Destructive file actions (trash/delete original) are restricted to local loopback requests.",
        )


@router.get("/encoders")
def get_video_encoders() -> dict:
    return detect_capabilities()


@router.get("/probe")
def probe_video_file(path: str = Query(..., min_length=1)) -> dict:
    target = resolve_safe_path(path)
    return probe_video(target)


@router.post("/video-to-audio")
def convert_video_to_audio(payload: VideoToAudioRequest, request: Request) -> dict:
    _require_loopback_if_destructive(request, payload.source_action)
    return video_to_audio_service(payload)


@router.post("/process")
def process_video(payload: VideoProcessRequest, request: Request) -> dict:
    _require_loopback_if_destructive(request, payload.source_action)
    return start_video_job(payload)


@router.post("/process-batch")
def process_video_batch(payload: VideoBatchRequest, request: Request) -> dict:
    _require_loopback_if_destructive(request, payload.source_action)
    return start_batch_jobs(payload)


@router.get("/jobs")
def get_video_jobs() -> dict:
    return {"jobs": list_video_jobs()}


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str) -> dict:
    return cancel_video_job(job_id)


@router.delete("/jobs/clear")
def clear_jobs() -> dict:
    return clear_video_jobs()
