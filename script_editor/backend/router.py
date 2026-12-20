from fastapi import APIRouter, Query
from .master_service import (
    copy_master_to_project_service,
    delete_master_script_service,
    list_master_scripts_service,
    list_project_scripts_service,
    promote_project_script_to_master_service,
    read_master_script_service,
    save_master_script_service,
)
from .schemas import (
    CopyMasterToProjectRequest,
    PromoteToMasterRequest,
    SaveMasterScriptRequest,
    SaveTextRequest,
)
from .service import read_text_service, save_text_service

router = APIRouter(prefix="/api/scripts", tags=["scripts"])


@router.get("/text")
def get_text_file(path: str = Query(...)) -> dict:
    return read_text_service(path)


@router.put("/text")
def put_text_file(req: SaveTextRequest) -> dict:
    return save_text_service(req.path, req.content)


@router.get("/list")
def list_project_scripts(
    project: str = Query(..., min_length=1),
    include_internal: bool = Query(default=False),
) -> dict:
    return list_project_scripts_service(project, include_internal=include_internal)


@router.get("/master")
def list_master_scripts() -> dict:
    return list_master_scripts_service()


@router.get("/master/text")
def get_master_script(name: str = Query(..., min_length=1)) -> dict:
    return read_master_script_service(name)


@router.post("/master")
def create_master_script(req: SaveMasterScriptRequest) -> dict:
    return save_master_script_service(req.name, req.content, create_only=True)


@router.put("/master")
def update_master_script(req: SaveMasterScriptRequest) -> dict:
    return save_master_script_service(req.name, req.content, create_only=False)


@router.delete("/master")
def delete_master_script(name: str = Query(..., min_length=1)) -> dict:
    return delete_master_script_service(name)


@router.post("/master/copy-to-project")
def copy_master_to_project(req: CopyMasterToProjectRequest) -> dict:
    return copy_master_to_project_service(req.name, req.project_path)


@router.post("/promote-to-master")
def promote_to_master(req: PromoteToMasterRequest) -> dict:
    return promote_project_script_to_master_service(req.path, req.master_name)
