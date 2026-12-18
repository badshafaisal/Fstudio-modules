from typing import Literal
from pydantic import BaseModel, Field

AudioFormat = Literal["wav", "flac", "mp3", "aac", "raw_capture"]
BitDepth = Literal["16", "24", "32f"]
SampleRate = Literal[44100, 48000, 96000]
ChannelMode = Literal["mono", "stereo"]
PolishMode = Literal["raw", "polish"]
DenoiseLevel = Literal["gentle", "medium", "strong"]


class AudioDspOptions(BaseModel):
    """Modular DSP chain options — extensible for future voice editing tools."""

    polish_mode: PolishMode = "polish"
    highpass_hz: int = Field(default=80, ge=0, le=300)
    denoise: bool = True
    denoise_level: DenoiseLevel = "medium"
    compressor: bool = True
    normalize_lufs: float | None = Field(default=-16.0, ge=-24.0, le=-9.0)
    trim_silence: bool = True
    silence_threshold_db: int = Field(default=-45, ge=-65, le=-20)
    trim_start_sec: float = Field(default=0.0, ge=0.0)
    trim_end_sec: float | None = Field(default=None, ge=0.0)


class ProcessExistingRequest(BaseModel):
    source_path: str
    target_folder: str = ""
    filename: str = ""
    format: AudioFormat = "wav"
    bit_depth: BitDepth = "24"
    sample_rate: SampleRate = 48000
    channels: ChannelMode = "mono"
    dsp: AudioDspOptions = Field(default_factory=AudioDspOptions)
    overwrite_suffix: str = "_edited"
