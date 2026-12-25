from typing import Literal
from pydantic import BaseModel, Field

VoiceBodyType = Literal["deep", "warm", "natural", "light", "crisp"]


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
    pitch_semitones: float = Field(0.0, ge=-4.0, le=4.0)
    voice_body: VoiceBodyType = "natural"
    device: Literal["auto", "cuda", "cpu"] | None = None
    model_id: str = ""


class FinalizeVoiceRequest(BaseModel):
    target_folder: str = ""
    filename: str = ""


class RemasterDraftRequest(BaseModel):
    speed: float = Field(0.95, ge=0.85, le=1.15)
    pitch_semitones: float = Field(0.0, ge=-4.0, le=4.0)
    voice_body: VoiceBodyType = "natural"
    output_format: Literal["wav", "mp3"] | None = None


class MasterVoiceProfileRequest(BaseModel):
    id: str = ""
    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field("", max_length=240)
    model_id: str = Field("", max_length=80)
    exaggeration: float = Field(0.50, ge=0.20, le=1.00)
    cfg_weight: float = Field(0.45, ge=0.10, le=0.80)
    temperature: float = Field(0.80, ge=0.50, le=0.98)
    top_p: float = Field(1.00, ge=0.50, le=1.00)
    repetition_penalty: float = Field(1.20, ge=1.0, le=2.0)
    pause_ms: int = Field(450, ge=150, le=1200)
    speed: float = Field(0.95, ge=0.85, le=1.15)
    pitch_semitones: float = Field(0.0, ge=-4.0, le=4.0)
    voice_body: VoiceBodyType = "natural"
    output_format: Literal["wav", "mp3"] = "wav"
