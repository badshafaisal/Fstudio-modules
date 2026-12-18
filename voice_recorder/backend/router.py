import json
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import ValidationError
from .schemas import AudioDspOptions, AudioFormat, BitDepth, ChannelMode, ProcessExistingRequest
from .service import get_recorder_capabilities, process_existing_audio_service, save_recorded_take_service

router = APIRouter(prefix="/api/recorder", tags=["voice_recorder"])


@router.get("/status")
def recorder_status() -> dict:
    return {"status": "ready", **get_recorder_capabilities()}


@router.post("/save")
def save_recorded_take(
    audio_file: UploadFile = File(...),
    target_folder: str = Form(""),
    create_subfolder: str = Form(""),
    filename: str = Form(""),
    format: AudioFormat = Form("wav"),
    bit_depth: BitDepth = Form("24"),
    sample_rate: int = Form(48000),
    channels: ChannelMode = Form("mono"),
    dsp_json: str = Form("{}"),
    keep_raw_backup: bool = Form(False),
) -> dict:
    if sample_rate not in (44100, 48000, 96000):
        raise HTTPException(status_code=400, detail="Sample rate must be 44100, 48000, or 96000.")
    try:
        raw_dsp = json.loads(dsp_json or "{}")
        if not isinstance(raw_dsp, dict):
            raw_dsp = {}
        dsp = AudioDspOptions(**raw_dsp)
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid audio DSP options: {exc}") from exc

    return save_recorded_take_service(
        audio_file=audio_file,
        target_folder=target_folder,
        create_subfolder=create_subfolder,
        filename=filename,
        fmt=format,
        bit_depth=bit_depth,
        sample_rate=sample_rate,  # type: ignore[arg-type]
        channels=channels,
        dsp=dsp,
        keep_raw_backup=keep_raw_backup,
    )


@router.post("/process-existing")
def process_existing_audio(payload: ProcessExistingRequest) -> dict:
    return process_existing_audio_service(payload)
