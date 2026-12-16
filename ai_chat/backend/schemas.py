from typing import Literal
from pydantic import BaseModel, Field


class AiSettingsUpdate(BaseModel):
    gemini_api_key: str | None = None
    default_model: str | None = None
    image_model: str | None = None


class CreateSessionRequest(BaseModel):
    project_path: str = Field(..., min_length=1)
    title: str = "New Chat"
    model: str = ""


class ToolActionItem(BaseModel):
    tool: str
    status: Literal["ok", "error"] = "ok"
    summary: str
    path: str = ""
    kind: str = ""
    mutated: bool = False


class ChatMessageOut(BaseModel):
    id: int
    session_id: str
    role: Literal["user", "assistant"]
    content: str
    tool_actions: list[ToolActionItem] = Field(default_factory=list)
    attachments: list[str] = Field(default_factory=list)
    created_at: float


class ChatRequest(BaseModel):
    project_path: str = Field(..., min_length=1)
    session_id: str = ""
    message: str = Field(..., min_length=1, max_length=20000)
    model: str = ""
    agent_mode: bool = True
    low_token_mode: bool = True
    attachments: list[str] = Field(default_factory=list)
