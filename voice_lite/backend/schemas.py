from typing import Literal
from pydantic import BaseModel, Field


EngineId = Literal["kokoro_v1", "kokoro_v1_int8", "piper_en_lessac"]


class LiteVoiceSettingsRequest(BaseModel):
    cpu_threads: int | None = Field(None, ge=0, le=256)
    low_priority_cpu: bool | None = None


class GenerateLiteVoiceRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=30000)
    engine: EngineId = "kokoro_v1"
    voice: str = "af_heart"
    target_folder: str = ""
    filename: str = ""
    output_format: Literal["wav", "mp3"] = "wav"
    pause_ms: int = Field(420, ge=150, le=1200)
    speed: float = Field(0.98, ge=0.75, le=1.30)
    cpu_threads: int | None = Field(None, ge=0, le=256)
