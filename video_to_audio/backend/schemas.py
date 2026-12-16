from typing import Literal
from pydantic import BaseModel


class VideoToAudioRequest(BaseModel):
    source_path: str
    target_folder: str = ""
    format: Literal["audio_wav", "audio_mp3"] = "audio_wav"
