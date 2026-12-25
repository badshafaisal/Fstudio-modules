"""Global Master Voice Profiles repository for Voice Studio Pro.

Stored in SQLite (`app_settings`) AND mirrored to `data/voice_master_profiles.json`
so profiles work across every project, remain portable across PCs, and survive DB resets.
"""

import json
from pathlib import Path
import time
from typing import Any
import uuid
from backend.app.core.config import ROOT_DIR
from backend.app.core.database import get_app_setting, set_app_setting
from backend.app.core.path_guard import safe_write_text

PROFILES_SETTING_KEY = "voice_pro.master_profiles"
PROFILE_SCHEMA_VERSION = "fstudio.voice_profile.v1"
VALID_VOICE_BODIES = {"deep", "warm", "natural", "light", "crisp"}


def _backup_json_path() -> Path:
    data_dir = ROOT_DIR / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir / "voice_master_profiles.json"


def _clamp(val: Any, lo: float, hi: float, default: float) -> float:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, num))


def _normalize_profile(raw: dict[str, Any], existing_id: str = "") -> dict[str, Any]:
    now = int(time.time())
    pid = (existing_id or str(raw.get("id") or "")).strip() or uuid.uuid4().hex[:10]
    name = str(raw.get("name") or "").strip()[:80] or "Untitled Voice Profile"
    desc = str(raw.get("description") or "").strip()[:240]
    body = str(raw.get("voice_body") or "natural").strip().lower()
    if body not in VALID_VOICE_BODIES:
        body = "natural"
    out_fmt = str(raw.get("output_format") or "wav").strip().lower()
    if out_fmt not in {"wav", "mp3"}:
        out_fmt = "wav"
    return {
        "schema": PROFILE_SCHEMA_VERSION,
        "id": pid,
        "name": name,
        "description": desc,
        "model_id": str(raw.get("model_id") or "").strip()[:80],
        "exaggeration": round(_clamp(raw.get("exaggeration"), 0.20, 1.00, 0.50), 2),
        "cfg_weight": round(_clamp(raw.get("cfg_weight"), 0.10, 0.80, 0.45), 2),
        "temperature": round(_clamp(raw.get("temperature"), 0.50, 0.98, 0.80), 2),
        "top_p": round(_clamp(raw.get("top_p"), 0.50, 1.00, 1.00), 2),
        "repetition_penalty": round(_clamp(raw.get("repetition_penalty"), 1.0, 2.0, 1.20), 2),
        "pause_ms": int(round(_clamp(raw.get("pause_ms"), 150, 1200, 450))),
        "speed": round(_clamp(raw.get("speed"), 0.85, 1.15, 0.95), 2),
        "pitch_semitones": round(_clamp(raw.get("pitch_semitones"), -4.0, 4.0, 0.0), 2),
        "voice_body": body,
        "output_format": out_fmt,
        "created_at": int(raw.get("created_at") or now),
        "updated_at": now,
    }


def _read_raw_list() -> list[dict[str, Any]]:
    raw = get_app_setting(PROFILES_SETTING_KEY)
    if raw:
        try:
            data = json.loads(raw)
            if isinstance(data, list):
                return [item for item in data if isinstance(item, dict) and item.get("id")]
        except json.JSONDecodeError:
            pass

    # Fallback recovery from portable backup JSON
    backup = _backup_json_path()
    if backup.is_file():
        try:
            data = json.loads(backup.read_text(encoding="utf-8"))
            if isinstance(data, list):
                cleaned = [item for item in data if isinstance(item, dict) and item.get("id")]
                set_app_setting(PROFILES_SETTING_KEY, json.dumps(cleaned, ensure_ascii=False))
                return cleaned
        except Exception:
            pass
    return []


def _persist_list(items: list[dict[str, Any]]) -> None:
    payload = json.dumps(items, ensure_ascii=False, indent=2)
    set_app_setting(PROFILES_SETTING_KEY, payload)
    try:
        safe_write_text(_backup_json_path(), payload)
    except Exception:
        pass


def list_master_profiles() -> list[dict[str, Any]]:
    items = _read_raw_list()
    items.sort(key=lambda p: int(p.get("updated_at") or p.get("created_at") or 0), reverse=True)
    return items


def upsert_master_profile(data: dict[str, Any], target_id: str = "") -> dict[str, Any]:
    items = _read_raw_list()
    lookup_id = (target_id or str(data.get("id") or "")).strip()
    existing = next((p for p in items if p.get("id") == lookup_id), None) if lookup_id else None
    merged = {**(existing or {}), **data}
    if existing:
        merged["created_at"] = existing.get("created_at")
    entry = _normalize_profile(merged, existing_id=existing["id"] if existing else lookup_id)
    items = [p for p in items if p.get("id") != entry["id"]]
    items.insert(0, entry)
    _persist_list(items)
    return entry


def delete_master_profile(profile_id: str) -> bool:
    items = _read_raw_list()
    next_items = [p for p in items if p.get("id") != profile_id]
    if len(next_items) == len(items):
        return False
    _persist_list(next_items)
    return True
