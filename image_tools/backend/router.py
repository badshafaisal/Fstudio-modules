from fastapi import APIRouter, HTTPException, Query, Request
from backend.app.core.path_guard import resolve_safe_path
from .converter import detect_image_capabilities, probe_image
from .schemas import ImageBatchRequest, ImageProcessRequest
from .service import (
    cancel_image_job,
    clear_image_jobs,
    list_image_jobs,
    start_image_batch_job,
    start_image_job,
)

router = APIRouter(prefix="/api/image-tools", tags=["image_tools"])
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


@router.get("/formats")
def get_image_formats() -> dict:
    return detect_image_capabilities()


@router.get("/probe")
def probe_image_file(path: str = Query(..., min_length=1)) -> dict:
    target = resolve_safe_path(path, allow_root=False)
    return probe_image(target)


@router.post("/process")
def process_single_image(payload: ImageProcessRequest, request: Request) -> dict:
    _require_loopback_if_destructive(request, payload.source_action)
    return start_image_job(payload)


@router.post("/process-batch")
def process_batch_images(payload: ImageBatchRequest, request: Request) -> dict:
    _require_loopback_if_destructive(request, payload.source_action)
    return start_image_batch_job(payload)


@router.get("/jobs")
def get_image_jobs() -> dict:
    return {"jobs": list_image_jobs()}


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str) -> dict:
    return cancel_image_job(job_id)


@router.delete("/jobs/clear")
def clear_jobs() -> dict:
    return clear_image_jobs()
