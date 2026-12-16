from fastapi import APIRouter, Query
from .schemas import GenerateVoiceRequest, VoiceSettingsRequest
from .service import (
    cancel_voice_job_service,
    clear_voice_jobs_service,
    get_voice_status_service,
    list_voice_jobs_service,
    probe_reference_audio_service,
    start_generate_voice_service,
    start_install_engine_service,
    uninstall_voice_engine_service,
    update_voice_settings_service,
)

router = APIRouter(prefix="/api/voice", tags=["voice"])


@router.get("/status")
def get_voice_status() -> dict:
    return get_voice_status_service()


@router.get("/probe-ref")
def probe_reference_audio(path: str = Query(...)) -> dict:
    return probe_reference_audio_service(path)


@router.post("/settings")
def update_voice_settings(payload: VoiceSettingsRequest) -> dict:
    return update_voice_settings_service(payload)


@router.post("/install")
def install_voice_engine(model_id: str = Query("chatterbox-main")) -> dict:
    return start_install_engine_service(model_id=model_id)


@router.delete("/uninstall")
def uninstall_voice_engine() -> dict:
    return uninstall_voice_engine_service()


@router.post("/generate")
def generate_voice(payload: GenerateVoiceRequest) -> dict:
    return start_generate_voice_service(payload)


@router.get("/jobs")
def list_voice_jobs() -> dict:
    return list_voice_jobs_service()


@router.post("/cancel/{job_id}")
def cancel_voice_job(job_id: str) -> dict:
    return cancel_voice_job_service(job_id)


@router.delete("/jobs/clear")
def clear_voice_jobs() -> dict:
    return clear_voice_jobs_service()
