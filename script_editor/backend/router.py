from fastapi import APIRouter, Query
from .schemas import SaveTextRequest
from .service import read_text_service, save_text_service

router = APIRouter(prefix="/api/scripts", tags=["scripts"])


@router.get("/text")
def get_text_file(path: str = Query(...)) -> dict:
    return read_text_service(path)


@router.put("/text")
def put_text_file(req: SaveTextRequest) -> dict:
    return save_text_service(req.path, req.content)
