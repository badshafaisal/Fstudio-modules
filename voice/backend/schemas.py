from typing import Literal
from pydantic import BaseModel, Field


class VoiceSettingsRequest(BaseModel):
    hf_token: str | None = None
    preferred_compute_device: Literal["auto", "cuda", "cpu"] | None = None


class GenerateVoiceRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=30000)
    target_folder: str = ""
    filename: str = ""
    ref_audio_path: str = ""
    output_format: Literal["wav", "mp3"] = "wav"
    exaggeration: float = Field(0.50, ge=0.20, le=1.00)
    cfg_weight: float = Field(0.45, ge=0.10, le=0.80)
    temperature: float = Field(0.80, ge=0.50, le=0.98)
    top_p: float = Field(1.00, ge=0.50, le=1.00)
    repetition_penalty: float = Field(1.20, ge=1.0, le=2.0)
    pause_ms: int = Field(450, ge=150, le=1200)
    speed: float = Field(0.95, ge=0.85, le=1.15)
    device: Literal["auto", "cuda", "cpu"] | None = None
    model_id: str = ""
