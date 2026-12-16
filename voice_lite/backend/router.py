from fastapi import APIRouter, Query
from .schemas import GenerateLiteVoiceRequest, LiteVoiceSettingsRequest
from .service import (
    cancel_lite_job_service,
    clear_lite_jobs_service,
    get_lite_status_service,
    list_lite_jobs_service,
    start_download_lite_model_service,
    start_enable_lite_gpu_service,
    start_generate_lite_voice_service,
    start_install_lite_runtime_service,
    uninstall_lite_runtime_service,
    update_lite_settings_service,
)

router = APIRouter(prefix="/api/voice-lite", tags=["voice-lite"])


@router.get("/status")
def get_lite_status() -> dict:
    return get_lite_status_service()


@router.post("/settings")
def update_lite_settings(payload: LiteVoiceSettingsRequest) -> dict:
    return update_lite_settings_service(payload)


@router.post("/install-runtime")
def install_lite_runtime(enable_gpu: bool | None = Query(None)) -> dict:
    return start_install_lite_runtime_service(enable_gpu=enable_gpu)


@router.post("/enable-gpu")
def enable_lite_gpu() -> dict:
    return start_enable_lite_gpu_service()


@router.delete("/uninstall-runtime")
def uninstall_lite_runtime() -> dict:
    return uninstall_lite_runtime_service()


@router.post("/download-model/{engine_id}")
def download_lite_model(engine_id: str) -> dict:
    return start_download_lite_model_service(engine_id)


@router.post("/generate")
def generate_lite_voice(payload: GenerateLiteVoiceRequest) -> dict:
    return start_generate_lite_voice_service(payload)


@router.get("/jobs")
def list_lite_jobs() -> dict:
    return list_lite_jobs_service()


@router.post("/cancel/{job_id}")
def cancel_lite_job(job_id: str) -> dict:
    return cancel_lite_job_service(job_id)


@router.delete("/jobs/clear")
def clear_lite_jobs() -> dict:
    return clear_lite_jobs_service()
