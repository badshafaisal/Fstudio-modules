from typing import Literal
from pydantic import BaseModel, Field


class LiteVoiceSettingsRequest(BaseModel):
    cpu_threads: int | None = Field(None, ge=0, le=256)
    low_priority_cpu: bool | None = None
    preferred_compute_device: Literal["auto", "cuda", "cpu"] | None = None


class GenerateLiteVoiceRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=30000)
    engine: str = "kokoro_v1"
    voice: str = "af_heart"
    target_folder: str = ""
    filename: str = ""
    output_format: Literal["wav", "mp3"] = "wav"
    pause_ms: int = Field(420, ge=150, le=1200)
    speed: float = Field(0.98, ge=0.75, le=1.30)
    cpu_threads: int | None = Field(None, ge=0, le=256)
    device: Literal["auto", "cuda", "cpu"] | None = None
