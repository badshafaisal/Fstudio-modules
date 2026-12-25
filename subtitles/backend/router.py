from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from backend.app.core.path_guard import resolve_safe_path
from .fonts_service import (
    delete_custom_font,
    list_available_fonts,
    resolve_custom_font_path,
    save_uploaded_font,
)
from .sfx_library import (
    delete_sfx_file,
    delete_sfx_pack,
    list_sfx_library,
    resolve_sfx_file_path,
    save_sfx_pack,
    save_uploaded_sfx,
)
from .preset_defaults import build_ai_preset_prompt_guide
from .style_registry import get_empty_preset_template, get_style_schema_payload
from .presets_repo import (
    delete_preset,
    duplicate_preset,
    list_presets,
    list_revisions,
    restore_builtin_presets,
    restore_revision,
    save_preset,
    toggle_favorite,
)
from .presets_transfer import (
    export_presets_json,
    import_presets_json,
    validate_presets_json,
)
from .schemas import (
    ExportSubtitlesRequest,
    PresetImportRequest,
    PresetValidateRequest,
    SaveDraftRequest,
    SfxPackUpsertRequest,
    SubtitlePresetUpsert,
    TranscribeRequest,
)
from .service import (
    cancel_subtitle_job,
    clear_finished_subtitle_jobs,
    get_media_meta_service,
    get_subtitles_status,
    list_subtitle_jobs,
    load_draft_service,
    save_draft_service,
    start_export_service,
    start_transcribe_service,
)

router = APIRouter(prefix="/api/subtitles", tags=["subtitles"])


@router.get("/status")
def subtitle_status() -> dict:
    return get_subtitles_status()


@router.get("/style-schema")
def subtitle_style_schema() -> dict:
    """Single source of truth metadata driving dynamic Style Editor UI & AI schema."""
    return get_style_schema_payload()


@router.get("/media-meta")
def media_meta(path: str = Query(...)) -> dict:
    return get_media_meta_service(path)


@router.post("/transcribe")
def start_transcribe(payload: TranscribeRequest) -> dict:
    return start_transcribe_service(payload)


@router.post("/export")
def start_export(payload: ExportSubtitlesRequest) -> dict:
    return start_export_service(payload)


@router.get("/draft")
def get_draft(path: str = Query(...)) -> dict:
    return load_draft_service(path)


@router.put("/draft")
def put_draft(payload: SaveDraftRequest) -> dict:
    return save_draft_service(payload)


# ---- Unlimited DB JSON Presets ----
@router.get("/presets")
def get_presets(
    role: str | None = Query(default=None),
    category: str | None = Query(default=None),
    q: str | None = Query(default=None),
    favorite_only: bool = Query(default=False),
) -> dict:
    return {"presets": list_presets(role=role, category=category, q=q, favorite_only=favorite_only)}


@router.get("/presets/empty-template")
def get_empty_template() -> dict:
    """Return a completely blank v3 preset JSON template for Create New."""
    return get_empty_preset_template()


@router.get("/presets/schema")
def get_preset_schema_guide(mode: str = Query(default="standard")) -> dict:
    return build_ai_preset_prompt_guide(mode=mode)


@router.get("/presets/export")
def export_presets(ids: str = Query(default="")) -> dict:
    parsed_ids = [int(x) for x in ids.split(",") if x.strip().isdigit()] if ids else None
    return export_presets_json(parsed_ids)


@router.post("/presets/validate")
def validate_presets(payload: PresetValidateRequest) -> dict:
    return validate_presets_json(payload.payload)


@router.post("/presets/import")
def import_presets(payload: PresetImportRequest) -> dict:
    return import_presets_json(payload.payload, replace_existing=payload.replace_existing)


@router.post("/presets/restore-builtins")
def restore_builtins() -> dict:
    return restore_builtin_presets()


@router.post("/presets")
def create_or_update_preset(payload: SubtitlePresetUpsert) -> dict:
    return save_preset(payload)


@router.put("/presets/{preset_id}")
def update_preset(preset_id: int, payload: SubtitlePresetUpsert) -> dict:
    return save_preset(payload, preset_id=preset_id)


@router.post("/presets/{preset_id}/favorite")
def favorite_preset(preset_id: int, value: bool | None = Query(default=None)) -> dict:
    return toggle_favorite(preset_id, value=value)


@router.get("/presets/{preset_id}/revisions")
def get_preset_revisions(preset_id: int) -> dict:
    return {"revisions": list_revisions(preset_id)}


@router.post("/presets/{preset_id}/revisions/{revision_id}/restore")
def restore_preset_revision(preset_id: int, revision_id: int) -> dict:
    return restore_revision(preset_id, revision_id)


@router.post("/presets/{preset_id}/duplicate")
def clone_preset(preset_id: int, name: str = Query(default="")) -> dict:
    return duplicate_preset(preset_id, new_name=name)


@router.delete("/presets/{preset_id}")
def remove_preset(preset_id: int) -> dict:
    return delete_preset(preset_id)


# ---- Portable Custom Fonts (data/fonts/) ----
@router.get("/fonts")
def get_fonts() -> dict:
    return {"fonts": list_available_fonts()}


@router.post("/fonts/upload")
async def upload_font(file: UploadFile = File(...)) -> dict:
    data = await file.read()
    return save_uploaded_font(file.filename or "CustomFont.ttf", data)


@router.get("/fonts/file/{filename}")
def serve_custom_font(filename: str) -> FileResponse:
    path = resolve_custom_font_path(filename)
    media_type = "font/otf" if path.suffix.lower() == ".otf" else "font/ttf"
    return FileResponse(path, media_type=media_type)


@router.delete("/fonts/{filename}")
def remove_custom_font(filename: str) -> dict:
    return delete_custom_font(filename)


# ---- Portable Master Sound Effects Library (data/sound_effects/) & Packs ----
@router.get("/sfx/library")
def get_sfx_library() -> dict:
    return list_sfx_library()


@router.post("/sfx/upload")
async def upload_sfx_files(files: list[UploadFile] = File(...)) -> dict:
    uploaded = []
    for f in files[:20]:
        data = await f.read()
        uploaded.append(save_uploaded_sfx(f.filename or "sound_fx.mp3", data))
    return {"uploaded": uploaded, "library": list_sfx_library()}


@router.get("/sfx/file/{filename}")
def serve_sfx_file(filename: str) -> FileResponse:
    path = resolve_sfx_file_path(filename)
    ext = path.suffix.lower()
    mime = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".flac": "audio/flac",
        ".aac": "audio/aac",
        ".webm": "audio/webm",
    }.get(ext, "application/octet-stream")
    return FileResponse(path, media_type=mime)


@router.delete("/sfx/file/{filename}")
def remove_sfx_file(filename: str) -> dict:
    res = delete_sfx_file(filename)
    return {**res, "library": list_sfx_library()}


@router.post("/sfx/packs")
def upsert_sfx_pack(payload: SfxPackUpsertRequest) -> dict:
    pack = save_sfx_pack(name=payload.name, items=payload.items, pack_id=payload.id)
    return {"pack": pack, "library": list_sfx_library()}


@router.delete("/sfx/packs/{pack_id}")
def remove_sfx_pack(pack_id: str) -> dict:
    res = delete_sfx_pack(pack_id)
    return {**res, "library": list_sfx_library()}


@router.get("/download")
def download_exported_file(path: str = Query(...)) -> FileResponse:
    """Direct attachment download for exported .srt, .mov, .mp4, or standalone _sfx.wav."""
    target = resolve_safe_path(path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Exported subtitle file not found.")
    return FileResponse(target, filename=target.name, media_type="application/octet-stream")


# ---- Background Queue ----
@router.get("/jobs")
def get_jobs() -> dict:
    return {"jobs": list_subtitle_jobs()}


@router.post("/cancel/{job_id}")
def cancel_job(job_id: str) -> dict:
    return cancel_subtitle_job(job_id)


@router.delete("/jobs/clear")
def clear_jobs() -> dict:
    return clear_finished_subtitle_jobs()
