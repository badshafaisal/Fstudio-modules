from typing import Literal
from pydantic import BaseModel


class TransferToProjectRequest(BaseModel):
    source_rel_path: str
    project_path: str
    target_subfolder: str = ""
    mode: Literal["copy", "move"] = "copy"
    convert_to_mov: bool = False
    mov_profile: Literal["davinci_dnxhr", "davinci_h264"] = "davinci_dnxhr"
