from typing import Literal
from pydantic import BaseModel, Field

SourceAction = Literal["keep", "trash", "delete"]
ContainerFormat = Literal["mp4", "mov", "mkv", "webm"]
OperationMode = Literal["compress", "convert"]
VideoCodecChoice = Literal[
    "h264",
    "h265",
    "vp9",
    "dnxhr_lb",
    "dnxhr_sq",
    "dnxhr_hq",
    "qtrle",
    "png",
    "prores_4444_compact",
]
EngineChoice = Literal["auto", "cpu_2pass", "gpu_nvenc"]
AudioModeChoice = Literal["auto", "192k", "128k", "96k", "64k", "pcm_48k", "copy", "none"]
AudioTracksChoice = Literal["all", "first", "none"]
ResolutionChoice = Literal["original", "1080p", "720p", "480p"]
ConvertPreset = Literal[
    "remux",
    "reencode",
    "davinci_free",
    "davinci_studio",
    "alpha_qtrle",
    "alpha_png",
    "alpha_prores_compact",
    "alpha_vp9_webm",
]


class VideoToAudioRequest(BaseModel):
    source_path: str = Field(..., min_length=1)
    target_folder: str = ""
    format: Literal["audio_wav", "audio_mp3"] = "audio_wav"
    source_action: SourceAction = "keep"
    confirm_permanent_delete: bool = False


class VideoProcessOptions(BaseModel):
    target_folder: str = ""
    mode: OperationMode = "compress"
    container: ContainerFormat = "mp4"
    convert_preset: ConvertPreset = "reencode"
    # Decimal MB (1 MB = 1,000,000 bytes), matching OS file managers
    target_mb: float | None = Field(default=None, gt=0.1, le=500_000.0)
    codec: VideoCodecChoice = "h264"
    engine: EngineChoice = "auto"
    audio_mode: AudioModeChoice = "auto"
    audio_tracks: AudioTracksChoice = "all"
    resolution: ResolutionChoice = "original"
    preserve_alpha: bool = True
    source_action: SourceAction = "keep"
    confirm_permanent_delete: bool = False
    replace_in_place: bool = False
    allow_larger: bool = False
    sample_10s: bool = False
    sample_start_sec: float | None = Field(default=None, ge=0.0)


class VideoProcessRequest(VideoProcessOptions):
    source_path: str = Field(..., min_length=1)
    output_stem: str = ""


class VideoBatchRequest(VideoProcessOptions):
    source_paths: list[str] = Field(default_factory=list, max_length=200)
    folder_path: str = ""
