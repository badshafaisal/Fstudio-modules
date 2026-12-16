import json
import re
import sqlite3
from typing import Any
from fastapi import HTTPException
from backend.app.core.database import get_app_setting, get_connection, set_app_setting
from .preset_defaults import STARTER_PRESETS
from .schemas import (
    PRESET_SCHEMA_VERSION,
    SubtitlePresetUpsert,
    SubtitleStyleConfig,
    upgrade_legacy_flat_style,
)

_V3_SEED_KEY = "seed.subtitle_presets_v3"


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").strip().lower()).strip("-")
    return slug or "custom-preset"


def _parse_row_config(row: sqlite3.Row) -> SubtitleStyleConfig:
    raw_json = str(row["config_json"] or "").strip()
    if raw_json:
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict):
                parsed.setdefault("preset_id", int(row["id"]))
                parsed.setdefault("preset_name", str(row["name"]))
                return SubtitleStyleConfig.model_validate(parsed)
        except Exception:
            pass

    legacy = {
        "preset_id": int(row["id"]),
        "preset_name": str(row["name"]),
        "font_family": str(row["font_family"]),
        "font_size": int(row["font_size"]),
        "primary_color": str(row["primary_color"]),
        "highlight_color": str(row["highlight_color"]),
        "outline_color": str(row["outline_color"]),
        "outline_width": float(row["outline_width"]),
        "alignment": int(row["alignment"]),
        "pos_x": float(row["pos_x"]),
        "pos_y": float(row["pos_y"]),
        "animation_type": str(row["animation_type"]),
    }
    return SubtitleStyleConfig.model_validate(upgrade_legacy_flat_style(legacy))


def _row_to_preset_dict(row: sqlite3.Row) -> dict[str, Any]:
    cfg = _parse_row_config(row)
    cfg.preset_id = int(row["id"])
    cfg.preset_name = str(row["name"])
    try:
        tags = json.loads(str(row["tags_json"] or "[]"))
        if not isinstance(tags, list):
            tags = []
    except Exception:
        tags = []

    cfg_dump = cfg.model_dump()
    return {
        "id": int(row["id"]),
        "schema_version": PRESET_SCHEMA_VERSION,
        "slug": str(row["slug"] or _slugify(str(row["name"]))),
        "name": str(row["name"]),
        "category": str(row["category"] or "Custom"),
        "role": str(row["role"] or "subtitle"),
        "tags": [str(t) for t in tags],
        "description": str(row["description"] or ""),
        "is_builtin": bool(row["is_builtin"]),
        "config": cfg_dump,
        # Lightweight top-level summary mirrors for quick UI cards / legacy callers
        "font_family": cfg.typography.font_family,
        "font_size": cfg.typography.font_size,
        "primary_color": cfg.typography.primary_color,
        "highlight_color": cfg.active_word.pill_bg_color
        if cfg.active_word.mode == "pill"
        else cfg.active_word.text_color,
        "outline_color": cfg.outline.color,
        "outline_width": cfg.outline.width,
        "alignment": cfg.layout.alignment,
        "pos_x": cfg.layout.pos_x,
        "pos_y": cfg.layout.pos_y,
        "animation_type": cfg.motion.enter_type,
    }


def _legacy_columns_from_config(cfg: SubtitleStyleConfig) -> tuple:
    hi = cfg.active_word.pill_bg_color if cfg.active_word.mode == "pill" else cfg.active_word.text_color
    return (
        cfg.typography.font_family.strip() or "DejaVu Sans",
        int(cfg.typography.font_size),
        cfg.typography.primary_color,
        hi,
        cfg.outline.color,
        float(cfg.outline.width if cfg.outline.enabled else 0.0),
        int(cfg.layout.alignment),
        float(cfg.layout.pos_x),
        float(cfg.layout.pos_y),
        cfg.motion.enter_type,
    )


def ensure_v3_presets_seeded() -> None:
    """Idempotently migrate legacy flat rows to v3 config_json and seed starter presets once."""
    if get_app_setting(_V3_SEED_KEY, "") == "1":
        return

    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM subtitle_presets ORDER BY id ASC").fetchall()
        for row in rows:
            if not str(row["config_json"] or "").strip():
                cfg = _parse_row_config(row)
                conn.execute(
                    """
                    UPDATE subtitle_presets
                    SET slug = ?, category = ?, role = ?, config_json = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                    """,
                    (
                        _slugify(str(row["name"])),
                        "Classic",
                        "subtitle",
                        json.dumps(cfg.model_dump(), ensure_ascii=False),
                        int(row["id"]),
                    ),
                )

        existing_names = {
            str(r["name"]).strip().lower()
            for r in conn.execute("SELECT name FROM subtitle_presets").fetchall()
        }
        for starter in STARTER_PRESETS:
            if starter["name"].strip().lower() in existing_names:
                continue
            cfg = SubtitleStyleConfig.model_validate(
                {**starter["config"], "preset_name": starter["name"]}
            )
            leg = _legacy_columns_from_config(cfg)
            conn.execute(
                """
                INSERT INTO subtitle_presets (
                    name, slug, category, role, tags_json, description, is_builtin, config_json,
                    font_family, font_size, primary_color, highlight_color,
                    outline_color, outline_width, alignment, pos_x, pos_y, animation_type
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    starter["name"],
                    starter["slug"],
                    starter["category"],
                    starter["role"],
                    json.dumps(starter["tags"], ensure_ascii=False),
                    starter["description"],
                    1,
                    json.dumps(cfg.model_dump(), ensure_ascii=False),
                    *leg,
                ),
            )

    set_app_setting(_V3_SEED_KEY, "1")


def list_presets(role: str | None = None, category: str | None = None) -> list[dict[str, Any]]:
    ensure_v3_presets_seeded()
    clauses: list[str] = []
    params: list[Any] = []
    if role and role.strip() and role.strip().lower() != "all":
        clauses.append("LOWER(role) = LOWER(?)")
        params.append(role.strip())
    if category and category.strip() and category.strip().lower() != "all":
        clauses.append("LOWER(category) = LOWER(?)")
        params.append(category.strip())
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_connection() as conn:
        rows = conn.execute(
            f"SELECT * FROM subtitle_presets {where_sql} ORDER BY is_builtin DESC, id ASC",
            params,
        ).fetchall()
    return [_row_to_preset_dict(r) for r in rows]


def get_preset(preset_id: int) -> dict[str, Any] | None:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM subtitle_presets WHERE id = ?",
            (int(preset_id),),
        ).fetchone()
    return _row_to_preset_dict(row) if row is not None else None


def save_preset(payload: SubtitlePresetUpsert, preset_id: int | None = None) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Preset name cannot be empty.")

    cfg = payload.config.model_copy(deep=True)
    cfg.preset_name = clean_name
    # Persist full model_dump() including extra/future keys in config_json (single source of truth)
    cfg_json = json.dumps(cfg.model_dump(), ensure_ascii=False)
    tags_json = json.dumps([str(t).strip() for t in payload.tags if str(t).strip()][:12], ensure_ascii=False)
    slug = _slugify(clean_name)
    category = (payload.category or "Custom").strip() or "Custom"
    role = payload.role
    description = (payload.description or "").strip()
    leg = _legacy_columns_from_config(cfg)

    target_id = preset_id or payload.id
    with get_connection() as conn:
        if target_id is not None:
            existing = conn.execute("SELECT id FROM subtitle_presets WHERE id = ?", (int(target_id),)).fetchone()
            if existing is None:
                raise HTTPException(status_code=404, detail="Subtitle preset not found.")
            conflict = conn.execute(
                "SELECT id FROM subtitle_presets WHERE LOWER(name) = LOWER(?) AND id != ?",
                (clean_name, int(target_id)),
            ).fetchone()
            if conflict is not None:
                raise HTTPException(status_code=409, detail=f'A preset named "{clean_name}" already exists.')
            conn.execute(
                """
                UPDATE subtitle_presets
                SET name = ?, slug = ?, category = ?, role = ?, tags_json = ?, description = ?,
                    config_json = ?, updated_at = CURRENT_TIMESTAMP,
                    font_family = ?, font_size = ?, primary_color = ?, highlight_color = ?,
                    outline_color = ?, outline_width = ?, alignment = ?, pos_x = ?, pos_y = ?, animation_type = ?
                WHERE id = ?
                """,
                (clean_name, slug, category, role, tags_json, description, cfg_json, *leg, int(target_id)),
            )
            saved_id = int(target_id)
        else:
            existing_by_name = conn.execute(
                "SELECT id FROM subtitle_presets WHERE LOWER(name) = LOWER(?)",
                (clean_name,),
            ).fetchone()
            if existing_by_name is not None:
                saved_id = int(existing_by_name["id"])
                conn.execute(
                    """
                    UPDATE subtitle_presets
                    SET slug = ?, category = ?, role = ?, tags_json = ?, description = ?,
                        config_json = ?, updated_at = CURRENT_TIMESTAMP,
                        font_family = ?, font_size = ?, primary_color = ?, highlight_color = ?,
                        outline_color = ?, outline_width = ?, alignment = ?, pos_x = ?, pos_y = ?, animation_type = ?
                    WHERE id = ?
                    """,
                    (slug, category, role, tags_json, description, cfg_json, *leg, saved_id),
                )
            else:
                cur = conn.execute(
                    """
                    INSERT INTO subtitle_presets (
                        name, slug, category, role, tags_json, description, is_builtin, config_json,
                        font_family, font_size, primary_color, highlight_color,
                        outline_color, outline_width, alignment, pos_x, pos_y, animation_type
                    )
                    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (clean_name, slug, category, role, tags_json, description, cfg_json, *leg),
                )
                saved_id = int(cur.lastrowid)

        row = conn.execute("SELECT * FROM subtitle_presets WHERE id = ?", (saved_id,)).fetchone()
    assert row is not None
    return _row_to_preset_dict(row)


def duplicate_preset(preset_id: int, new_name: str = "") -> dict[str, Any]:
    src = get_preset(preset_id)
    if src is None:
        raise HTTPException(status_code=404, detail="Subtitle preset not found.")
    existing_names = {p["name"].lower() for p in list_presets()}
    candidate = new_name.strip() or f"{src['name']} Copy"
    suffix = 2
    while candidate.lower() in existing_names:
        candidate = f"{src['name']} Copy {suffix}"
        suffix += 1
    payload = SubtitlePresetUpsert(
        name=candidate,
        category=src["category"],
        role=src["role"],
        tags=src["tags"],
        description=src["description"],
        config=SubtitleStyleConfig.model_validate(src["config"]),
    )
    return save_preset(payload)


def delete_preset(preset_id: int) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        row = conn.execute("SELECT id, name FROM subtitle_presets WHERE id = ?", (int(preset_id),)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Subtitle preset not found.")
        conn.execute("DELETE FROM subtitle_presets WHERE id = ?", (int(preset_id),))
    return {"deleted": True, "id": int(preset_id), "name": str(row["name"])}


def export_presets_json(preset_ids: list[int] | None = None) -> dict[str, Any]:
    all_items = list_presets()
    if preset_ids:
        wanted = set(preset_ids)
        all_items = [p for p in all_items if p["id"] in wanted]
    clean_items = [
        {
            "schema_version": PRESET_SCHEMA_VERSION,
            "name": p["name"],
            "category": p["category"],
            "role": p["role"],
            "tags": p["tags"],
            "description": p["description"],
            "config": {k: v for k, v in p["config"].items() if k != "preset_id"},
        }
        for p in all_items
    ]
    return {"schema_version": PRESET_SCHEMA_VERSION, "count": len(clean_items), "presets": clean_items}


def import_presets_json(raw_payload: Any, replace_existing: bool = True) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    if isinstance(raw_payload, str):
        try:
            raw_payload = json.loads(raw_payload)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON syntax: {exc}") from exc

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

    existing_names = {p["name"].lower() for p in list_presets()}
    imported: list[dict[str, Any]] = []
    for idx, entry in enumerate(items[:50]):
        if not isinstance(entry, dict):
            raise HTTPException(status_code=400, detail=f"Preset item #{idx + 1} must be a JSON object.")
        try:
            model = SubtitlePresetUpsert.model_validate(entry)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Preset #{idx + 1} validation failed: {exc}") from exc
        if not replace_existing and model.name.strip().lower() in existing_names:
            base = model.name.strip()
            n = 2
            while f"{base} ({n})".lower() in existing_names:
                n += 1
            model.name = f"{base} ({n})"
        saved = save_preset(model)
        existing_names.add(saved["name"].lower())
        imported.append(saved)

    return {"imported_count": len(imported), "presets": imported}
