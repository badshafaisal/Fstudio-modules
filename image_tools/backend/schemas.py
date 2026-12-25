from typing import Literal
from pydantic import BaseModel, Field

OutputFormat = Literal["png", "jpg", "webp", "bmp", "tiff", "gif", "ico"]
SourceAction = Literal["keep", "trash", "delete"]
ResizeMode = Literal["none", "max_width", "max_height", "fit_box"]


class ImageOptions(BaseModel):
    output_format: OutputFormat = "png"
    quality: int = Field(default=92, ge=10, le=100)
    lossless_webp: bool = False
    target_kb: int | None = Field(default=None, ge=10, le=50000)
    resize_mode: ResizeMode = "none"
    max_width: int | None = Field(default=None, ge=16, le=16000)
    max_height: int | None = Field(default=None, ge=16, le=16000)
    bg_color: str = "#ffffff"
    strip_metadata: bool = True
    target_folder: str = ""
    source_action: SourceAction = "keep"
    confirm_permanent_delete: bool = False


class ImageProcessRequest(ImageOptions):
    source_path: str = Field(..., min_length=1)
    output_name: str = ""


class ImageBatchRequest(ImageOptions):
    source_paths: list[str] = Field(default_factory=list)
    source_folder: str = ""
    only_extensions: list[str] = Field(default_factory=list)
    recursive: bool = True
