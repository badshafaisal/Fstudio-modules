from fastapi import APIRouter, Query
from .schemas import AiSettingsUpdate, ChatRequest, CreateSessionRequest
from .service import (
    create_session_service,
    delete_session_service,
    get_session_detail_service,
    get_settings_service,
    list_sessions_service,
    run_chat_service,
    update_settings_service,
)

router = APIRouter(prefix="/api/ai", tags=["ai_chat"])


@router.get("/settings")
def get_ai_settings(refresh_models: bool = Query(False)) -> dict:
    return get_settings_service(refresh_models=refresh_models)


@router.post("/settings")
def save_ai_settings_route(payload: AiSettingsUpdate) -> dict:
    return update_settings_service(payload)


@router.get("/sessions")
def get_chat_sessions(project_path: str = Query(...)) -> dict:
    return list_sessions_service(project_path)


@router.post("/sessions")
def create_chat_session(payload: CreateSessionRequest) -> dict:
    return create_session_service(payload)


@router.get("/sessions/{session_id}")
def get_chat_session_detail(session_id: str) -> dict:
    return get_session_detail_service(session_id)


@router.delete("/sessions/{session_id}")
def delete_chat_session(session_id: str) -> dict:
    return delete_session_service(session_id)


@router.post("/chat")
def post_ai_chat(payload: ChatRequest) -> dict:
    return run_chat_service(payload)
