from fastapi import APIRouter, Query
from fastapi.responses import FileResponse
from .schemas import TransferToProjectRequest
from .service import (
    list_inbox_service,
    resolve_inbox_preview,
    resolve_inbox_raw,
    resolve_inbox_thumbnail,
    transfer_to_project_service,
)

router = APIRouter(prefix="/api/inbox", tags=["inbox"])


@router.get("/files")
def list_inbox_files(
    subpath: str = Query(""),
    kind: str = Query("all"),
    limit: int = Query(150, ge=1, le=500),
) -> dict:
    return list_inbox_service(subpath=subpath, kind=kind, limit=limit)


@router.get("/raw")
def stream_inbox_raw(path: str = Query(...)):
    return FileResponse(resolve_inbox_raw(path))


@router.get("/preview")
def stream_inbox_preview(path: str = Query(...)):
    return FileResponse(resolve_inbox_preview(path), media_type="video/mp4")


@router.get("/thumb")
def stream_inbox_thumbnail(path: str = Query(...)):
    thumb_path, mime = resolve_inbox_thumbnail(path)
    return FileResponse(
        thumb_path,
        media_type=mime,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.post("/transfer")
def transfer_inbox_item(payload: TransferToProjectRequest) -> dict:
    return transfer_to_project_service(payload)
