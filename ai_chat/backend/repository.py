import json
import time
import uuid
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import (
    delete_app_setting,
    get_app_setting,
    get_connection,
    set_app_setting,
)

GEMINI_KEY_SETTING = "ai.gemini_api_key"
DEFAULT_MODEL_SETTING = "ai.default_model"
IMAGE_MODEL_SETTING = "ai.image_model"

GEMINI_CHAT_MODELS: list[dict] = [
    {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash (Latest & Fast)"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash (Fast & Multimodal)"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro (Deep Reasoning)"},
]

GEMINI_IMAGE_MODELS: list[dict] = [
    {"id": "gemini-2.5-flash-image", "label": "Gemini 2.5 Flash Image"},
    {"id": "imagen-3.0-generate-002", "label": "Imagen 3.0"},
]

DEFAULT_CHAT_MODEL = "gemini-2.5-flash"
DEFAULT_IMAGE_MODEL = "gemini-2.5-flash-image"
RETIRED_MODEL_IDS = {"gemini-2.0-flash", "gemini-2.0-flash-exp", "gemini-2.0-flash-lite", "gemini-1.5-flash", "gemini-1.5-pro"}


def mask_api_key(key: str) -> str:
    cleaned = (key or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "••••"
    return f"{cleaned[:4]}••••{cleaned[-4:]}"


def get_gemini_api_key() -> tuple[str, str]:
    """Return (api_key, source) checking SQLite app_settings first, then .env GEMINI_API_KEY."""
    db_key = get_app_setting(GEMINI_KEY_SETTING, "").strip()
    if db_key:
        return db_key, "db"
    env_key = (settings.gemini_api_key or "").strip()
    if env_key:
        return env_key, "env"
    return "", "none"


def get_ai_settings_payload(
    *,
    live_models: list[dict] | None = None,
    live_image_models: list[dict] | None = None,
) -> dict:
    key, source = get_gemini_api_key()
    models = live_models if live_models else GEMINI_CHAT_MODELS
    image_models = live_image_models if live_image_models else GEMINI_IMAGE_MODELS

    default_model = get_app_setting(DEFAULT_MODEL_SETTING, DEFAULT_CHAT_MODEL).strip() or DEFAULT_CHAT_MODEL
    valid_ids = {m["id"] for m in models}
    if default_model in RETIRED_MODEL_IDS or (live_models and default_model not in valid_ids):
        default_model = models[0]["id"] if models else DEFAULT_CHAT_MODEL

    image_model = get_app_setting(IMAGE_MODEL_SETTING, DEFAULT_IMAGE_MODEL).strip() or DEFAULT_IMAGE_MODEL
    valid_img_ids = {m["id"] for m in image_models}
    if live_image_models and image_model not in valid_img_ids:
        image_model = image_models[0]["id"] if image_models else DEFAULT_IMAGE_MODEL

    return {
        "has_gemini_key": bool(key),
        "gemini_key_masked": mask_api_key(key),
        "key_source": source,
        "default_model": default_model,
        "image_model": image_model,
        "models": models,
        "image_models": image_models,
        "models_live": bool(live_models),
    }


def save_ai_settings(
    *,
    gemini_api_key: str | None = None,
    default_model: str | None = None,
    image_model: str | None = None,
) -> dict:
    if gemini_api_key is not None:
        cleaned = gemini_api_key.strip()
        if cleaned:
            set_app_setting(GEMINI_KEY_SETTING, cleaned)
        else:
            delete_app_setting(GEMINI_KEY_SETTING)

    if default_model is not None and default_model.strip():
        set_app_setting(DEFAULT_MODEL_SETTING, default_model.strip())

    if image_model is not None and image_model.strip():
        set_app_setting(IMAGE_MODEL_SETTING, image_model.strip())

    return get_ai_settings_payload()


def list_sessions(project_path: str) -> list[dict]:
    clean_proj = (project_path or "").strip().strip("/\\")
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT s.id, s.project_path, s.title, s.model, s.created_at, s.updated_at,
                   (SELECT COUNT(*) FROM ai_chat_messages m WHERE m.session_id = s.id) AS message_count
            FROM ai_chat_sessions s
            WHERE s.project_path = ?
            ORDER BY s.updated_at DESC
            LIMIT 50
            """,
            (clean_proj,),
        ).fetchall()
    return [
        {
            "id": str(r["id"]),
            "project_path": str(r["project_path"]),
            "title": str(r["title"]),
            "model": str(r["model"]),
            "message_count": int(r["message_count"] or 0),
            "created_at": float(r["created_at"]),
            "updated_at": float(r["updated_at"]),
        }
        for r in rows
    ]


def create_session(project_path: str, title: str = "New Chat", model: str = "") -> dict:
    clean_proj = (project_path or "").strip().strip("/\\")
    if not clean_proj:
        raise HTTPException(status_code=400, detail="Project path is required.")
    sid = uuid.uuid4().hex[:14]
    now = time.time()
    chosen_model = (
        (model or "").strip()
        or get_app_setting(DEFAULT_MODEL_SETTING, DEFAULT_CHAT_MODEL).strip()
        or DEFAULT_CHAT_MODEL
    )
    clean_title = (title or "New Chat").strip()[:80] or "New Chat"
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO ai_chat_sessions (id, project_path, title, model, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (sid, clean_proj, clean_title, chosen_model, now, now),
        )
    return {
        "id": sid,
        "project_path": clean_proj,
        "title": clean_title,
        "model": chosen_model,
        "message_count": 0,
        "created_at": now,
        "updated_at": now,
    }


def get_session(session_id: str) -> dict | None:
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, project_path, title, model, created_at, updated_at
            FROM ai_chat_sessions
            WHERE id = ?
            """,
            (session_id,),
        ).fetchone()
    if row is None:
        return None
    return {
        "id": str(row["id"]),
        "project_path": str(row["project_path"]),
        "title": str(row["title"]),
        "model": str(row["model"]),
        "created_at": float(row["created_at"]),
        "updated_at": float(row["updated_at"]),
    }


def get_session_messages(session_id: str) -> list[dict]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, session_id, role, content, tool_actions_json, attachments_json, created_at
            FROM ai_chat_messages
            WHERE session_id = ?
            ORDER BY id ASC
            """,
            (session_id,),
        ).fetchall()
    out: list[dict] = []
    for r in rows:
        try:
            tools = json.loads(r["tool_actions_json"] or "[]")
        except Exception:
            tools = []
        try:
            atts = json.loads(r["attachments_json"] or "[]")
        except Exception:
            atts = []
        out.append(
            {
                "id": int(r["id"]),
                "session_id": str(r["session_id"]),
                "role": str(r["role"]),
                "content": str(r["content"]),
                "tool_actions": tools if isinstance(tools, list) else [],
                "attachments": atts if isinstance(atts, list) else [],
                "created_at": float(r["created_at"]),
            }
        )
    return out


def append_message(
    session_id: str,
    role: str,
    content: str,
    *,
    tool_actions: list[dict] | None = None,
    attachments: list[str] | None = None,
    update_title: str | None = None,
    model: str | None = None,
) -> dict:
    now = time.time()
    tools_list = tool_actions or []
    atts_list = attachments or []
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO ai_chat_messages (session_id, role, content, tool_actions_json, attachments_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                role,
                content,
                json.dumps(tools_list, ensure_ascii=False),
                json.dumps(atts_list, ensure_ascii=False),
                now,
            ),
        )
        msg_id = int(cur.lastrowid)
        if update_title and model:
            conn.execute(
                "UPDATE ai_chat_sessions SET title = ?, model = ?, updated_at = ? WHERE id = ?",
                (update_title[:72], model, now, session_id),
            )
        elif update_title:
            conn.execute(
                "UPDATE ai_chat_sessions SET title = ?, updated_at = ? WHERE id = ?",
                (update_title[:72], now, session_id),
            )
        elif model:
            conn.execute(
                "UPDATE ai_chat_sessions SET model = ?, updated_at = ? WHERE id = ?",
                (model, now, session_id),
            )
        else:
            conn.execute(
                "UPDATE ai_chat_sessions SET updated_at = ? WHERE id = ?",
                (now, session_id),
            )

    return {
        "id": msg_id,
        "session_id": session_id,
        "role": role,
        "content": content,
        "tool_actions": tools_list,
        "attachments": atts_list,
        "created_at": now,
    }


def delete_session(session_id: str) -> dict:
    with get_connection() as conn:
        row = conn.execute("SELECT id FROM ai_chat_sessions WHERE id = ?", (session_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Chat session not found.")
        conn.execute("DELETE FROM ai_chat_sessions WHERE id = ?", (session_id,))
    return {"deleted": True, "id": session_id}
