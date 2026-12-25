"""Saved reusable VoxCPM2 voice cloning profiles persisted in SQLite module_kv_items."""
from datetime import datetime, timezone
import json
from typing import Any
import uuid
from backend.app.core.database import get_connection

MODULE_ID = "voxcpm2"
KIND_PROFILE = "voice_profile"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def list_profiles() -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT id, title, payload_json, updated_at
            FROM module_kv_items
            WHERE module_id = ? AND kind = ?
            ORDER BY updated_at DESC
            """,
            (MODULE_ID, KIND_PROFILE),
        ).fetchall()
    out: list[dict[str, Any]] = []
    for r in rows:
        try:
            data = json.loads(r["payload_json"] or "{}")
            data["id"] = str(r["id"])
            if not data.get("name"):
                data["name"] = r["title"] or "Voice Profile"
            data["updated_at"] = r["updated_at"]
            out.append(data)
        except Exception:
            continue
    return out


def save_profile(profile: dict[str, Any]) -> dict[str, Any]:
    pid = str(profile.get("id") or uuid.uuid4().hex[:12])
    now = _utc_now()
    name = str(profile["name"]).strip()[:80]
    payload = {
        "id": pid,
        "name": name,
        "reference_audio_path": str(profile["reference_audio_path"]).strip().replace("\\", "/"),
        "prompt_text": str(profile.get("prompt_text") or "").strip(),
        "style_prompt": str(profile.get("style_prompt") or "").strip(),
        "ref_start_sec": profile.get("ref_start_sec"),
        "ref_end_sec": profile.get("ref_end_sec"),
        "cfg_value": float(profile.get("cfg_value", 2.0)),
        "inference_timesteps": int(profile.get("inference_timesteps", 10)),
        "mode": str(profile.get("mode") or "clone_controllable"),
        "updated_at": now,
    }
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO module_kv_items (id, module_id, kind, title, payload_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                payload_json = excluded.payload_json,
                updated_at = excluded.updated_at
            """,
            (pid, MODULE_ID, KIND_PROFILE, name, json.dumps(payload, ensure_ascii=False), now, now),
        )
    return payload


def delete_profile(profile_id: str) -> bool:
    with get_connection() as conn:
        cur = conn.execute(
            "DELETE FROM module_kv_items WHERE id = ? AND module_id = ? AND kind = ?",
            (profile_id, MODULE_ID, KIND_PROFILE),
        )
        return cur.rowcount > 0
