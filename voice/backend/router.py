from fastapi import APIRouter, Body, Query
from fastapi.responses import FileResponse
from .schemas import (
    FinalizeVoiceRequest,
    GenerateVoiceRequest,
    MasterVoiceProfileRequest,
    RemasterDraftRequest,
    VoiceSettingsRequest,
)
from .service import (
    cancel_voice_job_service,
    clear_voice_jobs_service,
    delete_master_profile_service,
    discard_voice_draft_service,
    finalize_voice_job_service,
    get_voice_draft_file_service,
    get_voice_status_service,
    list_master_profiles_service,
    list_voice_jobs_service,
    probe_reference_audio_service,
    remaster_voice_draft_service,
    save_master_profile_service,
    start_generate_voice_service,
    start_install_engine_service,
    uninstall_voice_engine_service,
    update_master_profile_service,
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


@router.get("/drafts/{job_id}")
def stream_voice_draft(job_id: str) -> FileResponse:
    path, media_type = get_voice_draft_file_service(job_id)
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "no-store"})


@router.post("/jobs/{job_id}/remaster")
def remaster_voice_draft(job_id: str, payload: RemasterDraftRequest) -> dict:
    return remaster_voice_draft_service(job_id, payload)


@router.post("/jobs/{job_id}/finalize")
def finalize_voice_job(
    job_id: str,
    payload: FinalizeVoiceRequest = Body(default_factory=FinalizeVoiceRequest),
) -> dict:
    return finalize_voice_job_service(job_id, payload)


@router.delete("/jobs/{job_id}/draft")
def discard_voice_draft(job_id: str) -> dict:
    return discard_voice_draft_service(job_id)


@router.get("/jobs")
def list_voice_jobs() -> dict:
    return list_voice_jobs_service()


@router.post("/cancel/{job_id}")
def cancel_voice_job(job_id: str) -> dict:
    return cancel_voice_job_service(job_id)


@router.delete("/jobs/clear")
def clear_voice_jobs() -> dict:
    return clear_voice_jobs_service()


@router.get("/profiles")
def list_master_profiles() -> dict:
    return list_master_profiles_service()


@router.post("/profiles")
def save_master_profile(payload: MasterVoiceProfileRequest) -> dict:
    return save_master_profile_service(payload)


@router.put("/profiles/{profile_id}")
def update_master_profile(profile_id: str, payload: MasterVoiceProfileRequest) -> dict:
    return update_master_profile_service(profile_id, payload)


@router.delete("/profiles/{profile_id}")
def delete_master_profile(profile_id: str) -> dict:
    return delete_master_profile_service(profile_id)
