from fastapi import HTTPException
from .file_tools import ProjectAgentSandbox
from .providers.gemini import GeminiProvider, discover_gemini_models
from .repository import (
    DEFAULT_CHAT_MODEL,
    DEFAULT_IMAGE_MODEL,
    RETIRED_MODEL_IDS,
    append_message,
    create_session,
    delete_session,
    get_ai_settings_payload,
    get_gemini_api_key,
    get_session,
    get_session_messages,
    list_sessions,
    save_ai_settings,
)
from .schemas import AiSettingsUpdate, ChatRequest, CreateSessionRequest

_gemini_provider = GeminiProvider()


def get_settings_service(refresh_models: bool = False) -> dict:
    api_key, _ = get_gemini_api_key()
    live_chat, live_img = discover_gemini_models(api_key, force_refresh=refresh_models) if api_key else ([], [])
    return get_ai_settings_payload(live_models=live_chat, live_image_models=live_img)


def update_settings_service(payload: AiSettingsUpdate) -> dict:
    save_ai_settings(
        gemini_api_key=payload.gemini_api_key,
        default_model=payload.default_model,
        image_model=payload.image_model,
    )
    return get_settings_service(refresh_models=bool(payload.gemini_api_key is not None))


def list_sessions_service(project_path: str) -> dict:
    return {"sessions": list_sessions(project_path)}


def create_session_service(payload: CreateSessionRequest) -> dict:
    return create_session(payload.project_path, title=payload.title, model=payload.model)


def get_session_detail_service(session_id: str) -> dict:
    sess = get_session(session_id)
    if sess is None:
        raise HTTPException(status_code=404, detail="Chat session not found.")
    return {
        "session": sess,
        "messages": get_session_messages(session_id),
    }


def delete_session_service(session_id: str) -> dict:
    return delete_session(session_id)


def run_chat_service(payload: ChatRequest) -> dict:
    api_key, _ = get_gemini_api_key()
    if not api_key:
        raise HTTPException(
            status_code=400,
            detail="Gemini API key is not configured. Add your key in the AI Chat panel or Preferences.",
        )

    ai_cfg = get_settings_service(refresh_models=False)
    req_model = (payload.model or "").strip()
    if not req_model or req_model in RETIRED_MODEL_IDS:
        chosen_model = ai_cfg["default_model"] or DEFAULT_CHAT_MODEL
    else:
        chosen_model = req_model
    image_model = ai_cfg["image_model"] or DEFAULT_IMAGE_MODEL

    sandbox = ProjectAgentSandbox(payload.project_path)

    # Load or create persistent SQLite chat session for this project
    session_id = (payload.session_id or "").strip()
    session = get_session(session_id) if session_id else None
    if session is None or session["project_path"] != sandbox.project_rel:
        auto_title = payload.message.strip().splitlines()[0][:56] or "New Chat"
        session = create_session(sandbox.project_rel, title=auto_title, model=chosen_model)
        session_id = session["id"]

    prior_messages = get_session_messages(session_id)
    should_title = len(prior_messages) == 0 and session["title"] == "New Chat"
    next_title = payload.message.strip().splitlines()[0][:56] if should_title else None

    # Persist user message immediately so history stays durable
    user_msg = append_message(
        session_id,
        "user",
        payload.message.strip(),
        attachments=payload.attachments,
        update_title=next_title,
        model=chosen_model,
    )

    result = _gemini_provider.run_chat(
        api_key=api_key,
        model=chosen_model,
        image_model=image_model,
        history=prior_messages,
        user_message=payload.message.strip(),
        attachments=payload.attachments,
        agent_mode=payload.agent_mode,
        low_token_mode=payload.low_token_mode,
        sandbox=sandbox,
    )

    used_model = result.get("model") or chosen_model
    if used_model != chosen_model:
        # Persist working fallback model as the new default so future chats succeed on first try
        save_ai_settings(default_model=used_model)
    assistant_msg = append_message(
        session_id,
        "assistant",
        result["reply"],
        tool_actions=result["tool_actions"],
        model=used_model,
    )

    updated_session = get_session(session_id) or session
    return {
        "session": updated_session,
        "user_message": user_msg,
        "assistant_message": assistant_msg,
        "project_mutated": bool(result.get("project_mutated")),
        "usage": result.get("usage") or {},
    }
