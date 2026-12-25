from datetime import datetime, timezone
import json
import re
import sqlite3
from typing import Any
import uuid
from fastapi import HTTPException
from backend.app.core.database import get_app_setting, get_connection, set_app_setting
from .hooks import ensure_subtitles_db
from .preset_defaults import STARTER_PRESETS
from .schemas import (
    PRESET_SCHEMA_VERSION,
    SubtitlePresetUpsert,
    SubtitleStyleConfig,
    resolve_style_for_render,
    upgrade_legacy_flat_style,
)
from .style_codec import (
    compute_config_checksum,
    sanitize_raw_style_config,
    strip_internal_config_keys,
)

_V3_SEED_KEY = "seed.subtitle_presets_v3_2"
MAX_REVISIONS_PER_PRESET = 15


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").strip().lower()).strip("-")
    return slug or "custom-preset"


def _row_col(row: sqlite3.Row, key: str, default: Any = "") -> Any:
    try:
        return row[key]
    except (IndexError, KeyError):
        return default


def _parse_row_raw_config(row: sqlite3.Row) -> dict[str, Any]:
    """Return the exact stored authored config JSON without injecting defaults."""
    raw_json = str(_row_col(row, "config_json", "") or "").strip()
    if raw_json:
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict):
                return strip_internal_config_keys(parsed)
        except Exception:
            pass

    legacy = {
        "font_family": str(_row_col(row, "font_family", "DejaVu Sans")),
        "font_size": int(_row_col(row, "font_size", 58)),
        "primary_color": str(_row_col(row, "primary_color", "#FFFFFF")),
        "highlight_color": str(_row_col(row, "highlight_color", "#FACC15")),
        "outline_color": str(_row_col(row, "outline_color", "#000000")),
        "outline_width": float(_row_col(row, "outline_width", 3.0)),
        "alignment": int(_row_col(row, "alignment", 2)),
        "pos_x": float(_row_col(row, "pos_x", 0.5)),
        "pos_y": float(_row_col(row, "pos_y", 0.85)),
        "animation_type": str(_row_col(row, "animation_type", "popup")),
    }
    return strip_internal_config_keys(upgrade_legacy_flat_style(legacy))


def _row_to_preset_dict(row: sqlite3.Row, revision_count: int = 0) -> dict[str, Any]:
    raw_cfg = _parse_row_raw_config(row)
    try:
        tags = json.loads(str(_row_col(row, "tags_json", "[]") or "[]"))
        if not isinstance(tags, list):
            tags = []
    except Exception:
        tags = []

    raw_cat = _row_col(row, "category", "")
    raw_role = _row_col(row, "role", "")
    raw_desc = _row_col(row, "description", "")
    return {
        "id": int(row["id"]),
        "uuid": str(_row_col(row, "uuid", "") or ""),
        "schema_version": str(_row_col(row, "schema_version", "") or PRESET_SCHEMA_VERSION),
        "slug": str(_row_col(row, "slug", "") or _slugify(str(row["name"]))),
        "name": str(row["name"]),
        "category": "" if raw_cat is None else str(raw_cat),
        "role": "" if raw_role is None else str(raw_role),
        "tags": [str(t) for t in tags],
        "description": "" if raw_desc is None else str(raw_desc),
        "is_builtin": bool(_row_col(row, "is_builtin", 0)),
        "is_favorite": bool(_row_col(row, "is_favorite", 0)),
        "sort_order": int(_row_col(row, "sort_order", 0) or 0),
        "version": int(_row_col(row, "version", 1) or 1),
        "checksum": str(_row_col(row, "checksum", "") or compute_config_checksum(raw_cfg)),
        "created_at": str(_row_col(row, "created_at", "") or ""),
        "updated_at": str(_row_col(row, "updated_at", "") or ""),
        "revision_count": int(revision_count),
        # Exact authored config (preserves '' / False / [] / unknown keys verbatim)
        "config": raw_cfg,
    }


def _legacy_columns_from_raw(raw_cfg: dict[str, Any]) -> tuple:
    """Populate legacy NOT NULL SQLite columns via render-resolved fallback without altering config_json."""
    cfg: SubtitleStyleConfig = resolve_style_for_render(raw_cfg)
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


def _record_revision(conn: sqlite3.Connection, row: sqlite3.Row, note: str = "") -> None:
    preset_id = int(row["id"])
    conn.execute(
        """
        INSERT INTO subtitle_preset_revisions (
            preset_id, version, name, category, role, tags_json, description,
            schema_version, config_json, checksum, note, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            preset_id,
            int(_row_col(row, "version", 1) or 1),
            str(row["name"]),
            str(_row_col(row, "category", "") or ""),
            str(_row_col(row, "role", "") or ""),
            str(_row_col(row, "tags_json", "[]") or "[]"),
            str(_row_col(row, "description", "") or ""),
            str(_row_col(row, "schema_version", PRESET_SCHEMA_VERSION) or PRESET_SCHEMA_VERSION),
            str(_row_col(row, "config_json", "{}") or "{}"),
            str(_row_col(row, "checksum", "") or ""),
            note[:120],
            _utc_now_iso(),
        ),
    )
    conn.execute(
        """
        DELETE FROM subtitle_preset_revisions
        WHERE preset_id = ? AND id NOT IN (
            SELECT id FROM subtitle_preset_revisions
            WHERE preset_id = ?
            ORDER BY id DESC
            LIMIT ?
        )
        """,
        (preset_id, preset_id, MAX_REVISIONS_PER_PRESET),
    )


def _insert_starter_presets(conn: sqlite3.Connection) -> int:
    existing_names = {
        str(r["name"]).strip().lower()
        for r in conn.execute("SELECT name FROM subtitle_presets").fetchall()
    }
    now_iso = _utc_now_iso()
    inserted = 0
    for idx, starter in enumerate(STARTER_PRESETS):
        if starter["name"].strip().lower() in existing_names:
            continue
        clean_cfg = strip_internal_config_keys(starter["config"])
        cfg_json = json.dumps(clean_cfg, ensure_ascii=False)
        checksum = compute_config_checksum(clean_cfg)
        leg = _legacy_columns_from_raw(clean_cfg)
        conn.execute(
            """
            INSERT INTO subtitle_presets (
                uuid, schema_version, name, slug, category, role, tags_json, description,
                is_builtin, is_favorite, sort_order, version, checksum, config_json,
                created_at, updated_at,
                font_family, font_size, primary_color, highlight_color,
                outline_color, outline_width, alignment, pos_x, pos_y, animation_type
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                uuid.uuid4().hex,
                PRESET_SCHEMA_VERSION,
                starter["name"],
                starter["slug"],
                starter["category"],
                starter["role"],
                json.dumps(starter["tags"], ensure_ascii=False),
                starter["description"],
                idx,
                checksum,
                cfg_json,
                now_iso,
                now_iso,
                *leg,
            ),
        )
        existing_names.add(starter["name"].strip().lower())
        inserted += 1
    return inserted


def ensure_v3_presets_seeded() -> None:
    """Ensure DB migrations are applied and seed starter presets once without overwriting user edits."""
    ensure_subtitles_db()
    if get_app_setting(_V3_SEED_KEY, "") == "1":
        return

    now_iso = _utc_now_iso()
    with get_connection() as conn:
        rows = conn.execute("SELECT * FROM subtitle_presets ORDER BY id ASC").fetchall()
        for row in rows:
            if not str(row["config_json"] or "").strip():
                raw_cfg = _parse_row_raw_config(row)
                conn.execute(
                    """
                    UPDATE subtitle_presets
                    SET slug = ?, category = ?, role = ?, config_json = ?, checksum = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        _slugify(str(row["name"])),
                        "Classic",
                        "subtitle",
                        json.dumps(raw_cfg, ensure_ascii=False),
                        compute_config_checksum(raw_cfg),
                        now_iso,
                        int(row["id"]),
                    ),
                )
        _insert_starter_presets(conn)

    set_app_setting(_V3_SEED_KEY, "1")


def restore_builtin_presets() -> dict[str, Any]:
    """Re-insert any deleted starter presets without overwriting existing ones."""
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        restored = _insert_starter_presets(conn)
    return {"restored_count": restored}


def list_presets(
    role: str | None = None,
    category: str | None = None,
    q: str | None = None,
    favorite_only: bool = False,
) -> list[dict[str, Any]]:
    ensure_v3_presets_seeded()
    clauses: list[str] = []
    params: list[Any] = []
    if role is not None and role.strip() and role.strip().lower() != "all":
        clauses.append("LOWER(p.role) = LOWER(?)")
        params.append(role.strip())
    if category is not None and category.strip() and category.strip().lower() != "all":
        clauses.append("LOWER(p.category) = LOWER(?)")
        params.append(category.strip())
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        clauses.append(
            "(LOWER(p.name) LIKE ? OR LOWER(p.category) LIKE ? OR LOWER(p.tags_json) LIKE ? OR LOWER(p.description) LIKE ?)"
        )
        params.extend([like, like, like, like])
    if favorite_only:
        clauses.append("p.is_favorite = 1")
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_connection() as conn:
        rows = conn.execute(
            f"""
            SELECT p.*, COUNT(r.id) AS _rev_count
            FROM subtitle_presets p
            LEFT JOIN subtitle_preset_revisions r ON r.preset_id = p.id
            {where_sql}
            GROUP BY p.id
            ORDER BY p.is_favorite DESC, p.sort_order ASC, p.is_builtin DESC, p.id ASC
            """,
            params,
        ).fetchall()
    return [_row_to_preset_dict(r, revision_count=int(_row_col(r, "_rev_count", 0) or 0)) for r in rows]


def get_preset(preset_id: int) -> dict[str, Any] | None:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM subtitle_presets WHERE id = ?",
            (int(preset_id),),
        ).fetchone()
        if row is None:
            return None
        rev_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM subtitle_preset_revisions WHERE preset_id = ?",
            (int(preset_id),),
        ).fetchone()
    return _row_to_preset_dict(row, revision_count=int(rev_row["cnt"]) if rev_row else 0)


def _save_preset_in_conn(
    conn: sqlite3.Connection,
    payload: SubtitlePresetUpsert,
    preset_id: int | None = None,
    replace_existing: bool = False,
    note: str = "",
) -> dict[str, Any]:
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Preset name cannot be empty.")

    raw_cfg = strip_internal_config_keys(
        sanitize_raw_style_config(payload.config, legacy_upgrader=upgrade_legacy_flat_style)
    )
    cfg_json = json.dumps(raw_cfg, ensure_ascii=False)
    checksum = compute_config_checksum(raw_cfg)
    tags_json = json.dumps([str(t).strip() for t in payload.tags if str(t).strip()][:16], ensure_ascii=False)
    slug = _slugify(clean_name)
    category = (payload.category or "").strip()
    role = (payload.role or "").strip()
    description = (payload.description or "").strip()
    schema_version = (payload.schema_version or "").strip() or PRESET_SCHEMA_VERSION
    leg = _legacy_columns_from_raw(raw_cfg)
    now_iso = _utc_now_iso()

    target_id = preset_id or payload.id
    if target_id is not None:
        existing = conn.execute("SELECT * FROM subtitle_presets WHERE id = ?", (int(target_id),)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Subtitle preset not found.")
        conflict = conn.execute(
            "SELECT id FROM subtitle_presets WHERE LOWER(name) = LOWER(?) AND id != ?",
            (clean_name, int(target_id)),
        ).fetchone()
        if conflict is not None:
            raise HTTPException(status_code=409, detail=f'A preset named "{clean_name}" already exists.')
        _record_revision(conn, existing, note=note or "Updated")
        next_ver = int(_row_col(existing, "version", 1) or 1) + 1
        fav = int(payload.is_favorite) if payload.is_favorite is not None else int(_row_col(existing, "is_favorite", 0) or 0)
        sord = int(payload.sort_order) if payload.sort_order is not None else int(_row_col(existing, "sort_order", 0) or 0)
        conn.execute(
            """
            UPDATE subtitle_presets
            SET name = ?, slug = ?, category = ?, role = ?, tags_json = ?, description = ?,
                schema_version = ?, is_favorite = ?, sort_order = ?, version = ?, checksum = ?,
                config_json = ?, updated_at = ?,
                font_family = ?, font_size = ?, primary_color = ?, highlight_color = ?,
                outline_color = ?, outline_width = ?, alignment = ?, pos_x = ?, pos_y = ?, animation_type = ?
            WHERE id = ?
            """,
            (
                clean_name, slug, category, role, tags_json, description,
                schema_version, fav, sord, next_ver, checksum,
                cfg_json, now_iso, *leg, int(target_id),
            ),
        )
        saved_id = int(target_id)
    else:
        existing_by_name = conn.execute(
            "SELECT * FROM subtitle_presets WHERE LOWER(name) = LOWER(?)",
            (clean_name,),
        ).fetchone()
        if existing_by_name is not None:
            if not (replace_existing or payload.replace_existing):
                raise HTTPException(
                    status_code=409,
                    detail=f'A preset named "{clean_name}" already exists. Choose a different name or update it.',
                )
            _record_revision(conn, existing_by_name, note=note or "Overwritten")
            saved_id = int(existing_by_name["id"])
            next_ver = int(_row_col(existing_by_name, "version", 1) or 1) + 1
            fav = int(payload.is_favorite) if payload.is_favorite is not None else int(_row_col(existing_by_name, "is_favorite", 0) or 0)
            sord = int(payload.sort_order) if payload.sort_order is not None else int(_row_col(existing_by_name, "sort_order", 0) or 0)
            conn.execute(
                """
                UPDATE subtitle_presets
                SET slug = ?, category = ?, role = ?, tags_json = ?, description = ?,
                    schema_version = ?, is_favorite = ?, sort_order = ?, version = ?, checksum = ?,
                    config_json = ?, updated_at = ?,
                    font_family = ?, font_size = ?, primary_color = ?, highlight_color = ?,
                    outline_color = ?, outline_width = ?, alignment = ?, pos_x = ?, pos_y = ?, animation_type = ?
                WHERE id = ?
                """,
                (
                    slug, category, role, tags_json, description,
                    schema_version, fav, sord, next_ver, checksum,
                    cfg_json, now_iso, *leg, saved_id,
                ),
            )
        else:
            row_uuid = (payload.uuid or "").strip() or uuid.uuid4().hex
            fav = int(bool(payload.is_favorite)) if payload.is_favorite is not None else 0
            sord = int(payload.sort_order) if payload.sort_order is not None else 100
            cur = conn.execute(
                """
                INSERT INTO subtitle_presets (
                    uuid, schema_version, name, slug, category, role, tags_json, description,
                    is_builtin, is_favorite, sort_order, version, checksum, config_json,
                    created_at, updated_at,
                    font_family, font_size, primary_color, highlight_color,
                    outline_color, outline_width, alignment, pos_x, pos_y, animation_type
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row_uuid, schema_version, clean_name, slug, category, role, tags_json, description,
                    fav, sord, checksum, cfg_json, now_iso, now_iso, *leg,
                ),
            )
            saved_id = int(cur.lastrowid)

    row = conn.execute("SELECT * FROM subtitle_presets WHERE id = ?", (saved_id,)).fetchone()
    rev_row = conn.execute(
        "SELECT COUNT(*) AS cnt FROM subtitle_preset_revisions WHERE preset_id = ?",
        (saved_id,),
    ).fetchone()
    assert row is not None
    return _row_to_preset_dict(row, revision_count=int(rev_row["cnt"]) if rev_row else 0)


def save_preset(payload: SubtitlePresetUpsert, preset_id: int | None = None) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        return _save_preset_in_conn(conn, payload, preset_id=preset_id, replace_existing=payload.replace_existing)


def toggle_favorite(preset_id: int, value: bool | None = None) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM subtitle_presets WHERE id = ?", (int(preset_id),)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Subtitle preset not found.")
        next_val = (0 if int(_row_col(row, "is_favorite", 0) or 0) else 1) if value is None else (1 if value else 0)
        conn.execute(
            "UPDATE subtitle_presets SET is_favorite = ?, updated_at = ? WHERE id = ?",
            (next_val, _utc_now_iso(), int(preset_id)),
        )
        updated = conn.execute("SELECT * FROM subtitle_presets WHERE id = ?", (int(preset_id),)).fetchone()
        rev_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM subtitle_preset_revisions WHERE preset_id = ?",
            (int(preset_id),),
        ).fetchone()
    assert updated is not None
    return _row_to_preset_dict(updated, revision_count=int(rev_row["cnt"]) if rev_row else 0)


def list_revisions(preset_id: int) -> list[dict[str, Any]]:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        exists = conn.execute("SELECT id FROM subtitle_presets WHERE id = ?", (int(preset_id),)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Subtitle preset not found.")
        rows = conn.execute(
            """
            SELECT id, preset_id, version, name, category, role, checksum, note, created_at
            FROM subtitle_preset_revisions
            WHERE preset_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (int(preset_id), MAX_REVISIONS_PER_PRESET),
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "preset_id": int(r["preset_id"]),
            "version": int(r["version"]),
            "name": str(r["name"]),
            "category": str(r["category"] or ""),
            "role": str(r["role"] or ""),
            "checksum": str(r["checksum"] or ""),
            "note": str(r["note"] or ""),
            "created_at": str(r["created_at"] or ""),
        }
        for r in rows
    ]


def restore_revision(preset_id: int, revision_id: int) -> dict[str, Any]:
    ensure_v3_presets_seeded()
    with get_connection() as conn:
        rev = conn.execute(
            "SELECT * FROM subtitle_preset_revisions WHERE id = ? AND preset_id = ?",
            (int(revision_id), int(preset_id)),
        ).fetchone()
        if rev is None:
            raise HTTPException(status_code=404, detail="Preset revision not found.")
        try:
            cfg = json.loads(str(rev["config_json"] or "{}"))
            tags = json.loads(str(rev["tags_json"] or "[]"))
        except Exception as exc:
            raise HTTPException(status_code=500, detail="Stored revision JSON is corrupted.") from exc
        payload = SubtitlePresetUpsert(
            schema_version=str(rev["schema_version"] or PRESET_SCHEMA_VERSION),
            name=str(rev["name"]),
            category=str(rev["category"] or ""),
            role=str(rev["role"] or ""),
            tags=tags if isinstance(tags, list) else [],
            description=str(rev["description"] or ""),
            config=cfg if isinstance(cfg, dict) else {},
        )
        return _save_preset_in_conn(conn, payload, preset_id=int(preset_id), note=f"Before restoring v{rev['version']}")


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
        schema_version=src["schema_version"],
        name=candidate,
        category=src["category"],
        role=src["role"],
        tags=src["tags"],
        description=src["description"],
        config=src["config"],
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
