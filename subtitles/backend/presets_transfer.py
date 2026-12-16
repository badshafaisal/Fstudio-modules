import json
from typing import Any
from fastapi import HTTPException
from backend.app.core.database import get_connection
from .presets_repo import _save_preset_in_conn, ensure_v3_presets_seeded, list_presets
from .schemas import PRESET_SCHEMA_VERSION, SubtitlePresetUpsert
from .style_codec import strip_internal_config_keys


def export_presets_json(preset_ids: list[int] | None = None) -> dict[str, Any]:
    all_items = list_presets()
    if preset_ids:
        wanted = set(preset_ids)
        all_items = [p for p in all_items if p["id"] in wanted]
    clean_items = [
        {
            "schema_version": p["schema_version"],
            "name": p["name"],
            "category": p["category"],
            "role": p["role"],
            "tags": p["tags"],
            "description": p["description"],
            "config": strip_internal_config_keys(p["config"]),
        }
        for p in all_items
    ]
    return {"schema_version": PRESET_SCHEMA_VERSION, "count": len(clean_items), "presets": clean_items}


def _extract_import_models(raw_payload: Any) -> list[SubtitlePresetUpsert]:
    if isinstance(raw_payload, str):
        try:
            raw_payload = json.loads(raw_payload)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid JSON syntax at line {exc.lineno}, col {exc.colno}: {exc.msg}",
            ) from exc

    if isinstance(raw_payload, dict) and isinstance(raw_payload.get("presets"), list):
        items = raw_payload["presets"]
    elif isinstance(raw_payload, list):
        items = raw_payload
    elif isinstance(raw_payload, dict):
        items = [raw_payload]
    else:
        raise HTTPException(status_code=400, detail="Provide a preset JSON object or an array of presets.")

    if not items:
        raise HTTPException(status_code=400, detail="No presets found in JSON payload.")

    models: list[SubtitlePresetUpsert] = []
    for idx, entry in enumerate(items[:50]):
        if not isinstance(entry, dict):
            raise HTTPException(status_code=400, detail=f"Preset item #{idx + 1} must be a JSON object.")
        try:
            models.append(SubtitlePresetUpsert.model_validate(entry))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Preset #{idx + 1} validation failed: {exc}") from exc
    return models


def validate_presets_json(raw_payload: Any) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    try:
        models = _extract_import_models(raw_payload)
    except HTTPException as exc:
        return {"valid": False, "error": str(exc.detail), "count": 0, "names": [], "conflicts": []}
    existing_names = {p["name"].lower() for p in list_presets()}
    conflicts = [m.name.strip() for m in models if m.name.strip().lower() in existing_names]
    return {
        "valid": True,
        "error": "",
        "count": len(models),
        "names": [m.name.strip() for m in models],
        "conflicts": conflicts,
    }


def import_presets_json(raw_payload: Any, replace_existing: bool = False) -> dict[str, Any]:
    """Atomically validate and import 1..50 presets inside a single SQLite transaction."""
    ensure_v3_presets_seeded()
    models = _extract_import_models(raw_payload)

    with get_connection() as conn:
        existing_names = {
            str(r["name"]).strip().lower()
            for r in conn.execute("SELECT name FROM subtitle_presets").fetchall()
        }
        imported: list[dict[str, Any]] = []
        for model in models:
            model.id = None
            base = model.name.strip()
            if not replace_existing and base.lower() in existing_names:
                n = 2
                while f"{base} ({n})".lower() in existing_names:
                    n += 1
                model.name = f"{base} ({n})"
            saved = _save_preset_in_conn(
                conn,
                model,
                preset_id=None,
                replace_existing=replace_existing,
                note="Imported JSON",
            )
            existing_names.add(saved["name"].lower())
            imported.append(saved)

    return {"imported_count": len(imported), "presets": imported}
