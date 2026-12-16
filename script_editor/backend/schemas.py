from pydantic import BaseModel, Field


class SaveTextRequest(BaseModel):
    path: str = Field(..., min_length=1)
    content: str = ""
