from fastapi import APIRouter, Query
from fastapi.responses import Response
from .schemas import ResearchBulkCreateRequest, ResearchItemCreate, ResearchItemUpdate
from .service import (
    bulk_create_research_service,
    create_research_item_service,
    delete_research_item_service,
    export_research_service,
    list_research_service,
    refresh_research_item_service,
    update_research_item_service,
)

router = APIRouter(prefix="/api/research", tags=["research_hub"])


@router.get("/list")
def list_research_items(project: str = Query(...), category: str = Query("all")) -> dict:
    return list_research_service(project_path=project, category=category)


@router.post("/items")
def create_research_item(payload: ResearchItemCreate) -> dict:
    return create_research_item_service(payload)


@router.post("/items/bulk")
def bulk_create_research_items(payload: ResearchBulkCreateRequest) -> dict:
    return bulk_create_research_service(payload)


@router.patch("/items/{item_id}")
def update_research_item(item_id: str, payload: ResearchItemUpdate) -> dict:
    return update_research_item_service(item_id, payload)


@router.post("/items/{item_id}/refresh")
def refresh_research_item(item_id: str) -> dict:
    return refresh_research_item_service(item_id)


@router.delete("/items/{item_id}")
def delete_research_item(item_id: str) -> dict:
    return delete_research_item_service(item_id)


@router.get("/export")
def export_research(project: str = Query(...), format: str = Query("md")) -> Response:
    data, mime, filename = export_research_service(project_path=project, fmt=format)
    return Response(
        content=data,
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
