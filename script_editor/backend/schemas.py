from pydantic import BaseModel, Field


class SaveTextRequest(BaseModel):
    path: str = Field(..., min_length=1)
    content: str = ""


class SaveMasterScriptRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    content: str = ""


class CopyMasterToProjectRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    project_path: str = Field(..., min_length=1, max_length=260)


class PromoteToMasterRequest(BaseModel):
    path: str = Field(..., min_length=1, max_length=500)
    master_name: str = Field(default="", max_length=120)
