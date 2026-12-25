from fastapi import APIRouter, File, Form, Query, UploadFile
from .profiles_repo import list_profiles
from .schemas import (
    GenerateVoxCpmRequest,
    TranscribeRefRequest,
    VoiceProfileCreateRequest,
    VoxCpmSettingsRequest,
)
from .service import (
    cancel_voxcpm_job_service,
    clear_voxcpm_jobs_service,
    create_profile_service,
    delete_profile_service,
    get_voxcpm_status_service,
    list_voxcpm_jobs_service,
    probe_reference_audio_service,
    start_generate_voxcpm_service,
    start_install_voxcpm_service,
    transcribe_reference_audio_service,
    uninstall_voxcpm_service,
    update_voxcpm_settings_service,
    upload_reference_audio_service,
)

router = APIRouter(prefix="/api/voxcpm2", tags=["voxcpm2"])


@router.get("/status")
def get_status() -> dict:
    return get_voxcpm_status_service()


@router.post("/settings")
def update_settings(payload: VoxCpmSettingsRequest) -> dict:
    return update_voxcpm_settings_service(payload)


@router.post("/install")
def install_engine(model_id: str = Query("voxcpm2")) -> dict:
    return start_install_voxcpm_service(model_id=model_id)


@router.delete("/uninstall")
def uninstall_engine(remove_models: bool = Query(True)) -> dict:
    return uninstall_voxcpm_service(remove_models=remove_models)


@router.get("/probe-ref")
def probe_ref(path: str = Query(...)) -> dict:
    return probe_reference_audio_service(path)


@router.post("/upload-ref")
def upload_ref(project_path: str = Form(...), file: UploadFile = File(...)) -> dict:
    return upload_reference_audio_service(project_path, file)


@router.post("/transcribe-ref")
def transcribe_ref(payload: TranscribeRefRequest) -> dict:
    return transcribe_reference_audio_service(payload)


@router.get("/profiles")
def get_profiles() -> dict:
    return {"profiles": list_profiles()}


@router.post("/profiles")
def save_voice_profile(payload: VoiceProfileCreateRequest) -> dict:
    return create_profile_service(payload)


@router.delete("/profiles/{profile_id}")
def remove_voice_profile(profile_id: str) -> dict:
    return delete_profile_service(profile_id)


@router.post("/generate")
def generate_speech(payload: GenerateVoxCpmRequest) -> dict:
    return start_generate_voxcpm_service(payload)


@router.get("/jobs")
def list_jobs() -> dict:
    return list_voxcpm_jobs_service()


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str) -> dict:
    return cancel_voxcpm_job_service(job_id)


@router.delete("/jobs/clear")
def clear_jobs() -> dict:
    return clear_voxcpm_jobs_service()
