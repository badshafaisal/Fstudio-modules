from typing import Literal
from pydantic import BaseModel, Field

ResearchCategory = Literal[
    "youtube",
    "wikipedia",
    "archives",
    "social",
    "ai_chat",
    "website",
]

ResearchStage = Literal[
    "inbox",
    "shortlisted",
    "used",
    "archived",
]


class TimestampNote(BaseModel):
    time: str = Field(default="", max_length=24)
    sec: int = Field(default=0, ge=0)
    text: str = Field(default="", max_length=500)


class ResearchItemCreate(BaseModel):
    project_path: str = Field(..., min_length=1)
    url: str = Field(..., min_length=4, max_length=2048)
    title: str = Field(default="", max_length=300)
    source_category: ResearchCategory | None = None
    stage: ResearchStage = "inbox"
    pinned: bool = False
    tags: list[str] = Field(default_factory=list)
    notes: str = Field(default="", max_length=4000)
    start_sec: int | None = Field(default=None, ge=0)
    thumbnail_url: str = Field(default="", max_length=2048)
    author: str = Field(default="", max_length=200)
    summary: str = Field(default="", max_length=2000)
    fetch_metadata: bool = True


class ResearchBulkCreateRequest(BaseModel):
    project_path: str = Field(..., min_length=1)
    urls: list[str] = Field(..., min_length=1, max_length=50)
    stage: ResearchStage = "inbox"
    tags: list[str] = Field(default_factory=list)
    fetch_metadata: bool = True


class ResearchItemUpdate(BaseModel):
    url: str | None = Field(default=None, max_length=2048)
    title: str | None = Field(default=None, max_length=300)
    author: str | None = Field(default=None, max_length=200)
    summary: str | None = Field(default=None, max_length=2000)
    source_category: ResearchCategory | None = None
    stage: ResearchStage | None = None
    pinned: bool | None = None
    tags: list[str] | None = None
    notes: str | None = Field(default=None, max_length=4000)
    timestamp_notes: list[TimestampNote] | None = None
    start_sec: int | None = Field(default=None, ge=0)
