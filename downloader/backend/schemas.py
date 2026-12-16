from typing import Literal
from pydantic import BaseModel

MediaType = Literal["video", "audio", "image"]
DownloadMode = Literal["davinci_dnxhr", "davinci_h264", "audio_wav", "audio_mp3", "image_auto"]
QualityOption = Literal["best", "1080p", "720p", "480p"]


class DownloaderSettingsRequest(BaseModel):
    download_proxy: str = ""
    default_mode: DownloadMode = "davinci_dnxhr"
    keep_original_file: bool = False


class StartDownloadRequest(BaseModel):
    url: str
    media_type: MediaType = "video"
    target_folder: str = ""
    create_subfolder: str = ""
    mode: DownloadMode | None = None
    quality: QualityOption = "best"
    keep_original: bool = False
    proxy_override: str | None = None
