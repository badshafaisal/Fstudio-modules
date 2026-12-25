from typing import Literal
from pydantic import BaseModel, Field

SynthesisMode = Literal["tts", "voice_design", "clone_controllable", "clone_ultimate"]
ComputeMode = Literal["auto", "cuda", "cpu"]
OutputAudioFormat = Literal["wav", "mp3", "flac"]
OutputBatchMode = Literal["stitch", "batch_files"]


class VoxCpmSettingsRequest(BaseModel):
    hf_token: str | None = None
    preferred_compute_device: ComputeMode | None = None
    cpu_threads: int | None = Field(default=None, ge=0, le=64)


class VoiceProfileCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    reference_audio_path: str = Field(..., min_length=1)
    prompt_text: str = Field(default="", max_length=2000)
    style_prompt: str = Field(default="", max_length=400)
    ref_start_sec: float | None = Field(default=None, ge=0.0)
    ref_end_sec: float | None = Field(default=None, ge=0.0)
    cfg_value: float = Field(default=2.0, ge=0.5, le=4.0)
    inference_timesteps: int = Field(default=10, ge=4, le=30)
    mode: SynthesisMode = "clone_controllable"


class TranscribeRefRequest(BaseModel):
    path: str = Field(..., min_length=1)
    language: str = "auto"
    ref_start_sec: float | None = Field(default=None, ge=0.0)
    ref_end_sec: float | None = Field(default=None, ge=0.0)


class GenerateVoxCpmRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=60000)
    target_folder: str = Field(..., min_length=1)
    filename: str = ""
    model_id: str = "voxcpm2"
    mode: SynthesisMode = "tts"

    # Voice Design & Voice Cloning controls
    style_prompt: str = Field(default="", max_length=500)
    reference_audio_path: str | None = None
    prompt_text: str = Field(default="", max_length=2000)
    ref_start_sec: float | None = Field(default=None, ge=0.0)
    ref_end_sec: float | None = Field(default=None, ge=0.0)
    preclean_reference: bool = False

    # Core VoxCPM2 diffusion & quality controls
    cfg_value: float = Field(default=2.0, ge=0.5, le=4.0)
    inference_timesteps: int = Field(default=10, ge=4, le=30)
    normalize: bool = True
    denoise: bool = False
    retry_badcase: bool = True
    retry_badcase_max_times: int = Field(default=3, ge=0, le=6)
    retry_badcase_ratio_threshold: float = Field(default=6.0, ge=2.0, le=12.0)
    max_len: int = Field(default=2048, ge=256, le=4096)
    seed: int = Field(default=-1, ge=-1, le=2147483647)

    # Script pacing, batching & audio post-processing
    pause_ms: int = Field(default=450, ge=0, le=2500)
    speed: float = Field(default=1.0, ge=0.65, le=1.5)
    output_format: OutputAudioFormat = "wav"
    output_mode: OutputBatchMode = "stitch"
    chunk_chars: int = Field(default=160, ge=80, le=400)

    # 6GB VRAM & compute controls
    compute_device: ComputeMode = "auto"
    cpu_threads: int = Field(default=0, ge=0, le=64)
    low_vram_mode: bool = True
    optimize: bool = False
