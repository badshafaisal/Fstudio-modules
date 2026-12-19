from typing import Literal
from pydantic import BaseModel, Field

LicenseStatus = Literal[
    "safe_pd",
    "attribution",
    "risky",
    "licensed",
    "ai_generated",
    "fair_use",
    "unverified",
]


class LicenseRowUpdate(BaseModel):
    video_time: str | None = None
    source_page_url: str | None = None
    original_source: str | None = None
    license_type: str | None = None
    license_status: LicenseStatus | None = None
    download_date: str | None = None
    author: str | None = None
    attribution_text: str | None = None
    changes_made: str | None = None
    wayback_url: str | None = None
    notes: str | None = None


class ResolveUrlRequest(BaseModel):
    url: str


class RenameAssetRequest(BaseModel):
    row_id: str
    new_name: str


class DownloadLicensedUrlRequest(BaseModel):
    project_path: str
    source_page_url: str
    image_download_url: str = ""
    file_name: str = ""
    video_time: str = ""
    original_source: str = ""
    license_type: str = ""
    license_status: LicenseStatus | None = None
    download_date: str = ""
    author: str = ""
    attribution_text: str = ""
    changes_made: str = ""
    wayback_url: str = ""
    notes: str = ""


class ExportPackageRequest(BaseModel):
    project_path: str
    include_images: bool = False
    save_to_exports: bool = True


class CleanupMissingRequest(BaseModel):
    project_path: str
    row_ids: list[str] = Field(default_factory=list)
    delete_proof_files: bool = True


class BulkRowPatch(BaseModel):
    id: str
    video_time: str | None = None
    source_page_url: str | None = None
    original_source: str | None = None
    license_type: str | None = None
    license_status: LicenseStatus | None = None
    download_date: str | None = None
    author: str | None = None
    attribution_text: str | None = None
    changes_made: str | None = None
    wayback_url: str | None = None
    notes: str | None = None


class BulkLicenseUpdateRequest(BaseModel):
    project_path: str
    updates: list[BulkRowPatch] = Field(default_factory=list)
