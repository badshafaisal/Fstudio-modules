from datetime import datetime, timezone
import json
import sqlite3
import uuid
from backend.app.core.database import get_db_path, init_db, run_module_migrations
from .style_codec import compute_config_checksum
from .style_registry import PRESET_SCHEMA_VERSION

_MIGRATED_DB_PATHS: set[str] = set()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _m001_base_subtitle_presets(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS subtitle_presets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            font_family TEXT NOT NULL DEFAULT 'Arial',
            font_size INTEGER NOT NULL DEFAULT 58,
            primary_color TEXT NOT NULL DEFAULT '#FFFFFF',
            highlight_color TEXT NOT NULL DEFAULT '#FACC15',
            outline_color TEXT NOT NULL DEFAULT '#000000',
            outline_width REAL NOT NULL DEFAULT 3.0,
            alignment INTEGER NOT NULL DEFAULT 2,
            pos_x REAL NOT NULL DEFAULT 0.5,
            pos_y REAL NOT NULL DEFAULT 0.85,
            animation_type TEXT NOT NULL DEFAULT 'popup',
            slug TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT '',
            tags_json TEXT NOT NULL DEFAULT '[]',
            description TEXT NOT NULL DEFAULT '',
            is_builtin INTEGER NOT NULL DEFAULT 0,
            config_json TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_subtitle_presets_role_cat
            ON subtitle_presets (role, category, id ASC);
        """
    )


def _m002_pro_presets_metadata_and_revisions(conn: sqlite3.Connection) -> None:
    """Add portable UUID, schema_version, favorites, ordering, versioning, checksums, and revision history."""
    existing_cols = {
        row["name"]
        for row in conn.execute("PRAGMA table_info(subtitle_presets)").fetchall()
    }
    additions = [
        ("slug", "TEXT NOT NULL DEFAULT ''"),
        ("category", "TEXT NOT NULL DEFAULT ''"),
        ("role", "TEXT NOT NULL DEFAULT ''"),
        ("tags_json", "TEXT NOT NULL DEFAULT '[]'"),
        ("description", "TEXT NOT NULL DEFAULT ''"),
        ("is_builtin", "INTEGER NOT NULL DEFAULT 0"),
        ("config_json", "TEXT NOT NULL DEFAULT ''"),
        ("updated_at", "TEXT NOT NULL DEFAULT ''"),
        ("uuid", "TEXT NOT NULL DEFAULT ''"),
        ("schema_version", f"TEXT NOT NULL DEFAULT '{PRESET_SCHEMA_VERSION}'"),
        ("is_favorite", "INTEGER NOT NULL DEFAULT 0"),
        ("sort_order", "INTEGER NOT NULL DEFAULT 0"),
        ("version", "INTEGER NOT NULL DEFAULT 1"),
        ("checksum", "TEXT NOT NULL DEFAULT ''"),
    ]
    for col_name, col_def in additions:
        if col_name not in existing_cols:
            conn.execute(f"ALTER TABLE subtitle_presets ADD COLUMN {col_name} {col_def}")

    # Deduplicate any legacy case-insensitive name collisions safely before creating unique index
    rows = conn.execute(
        "SELECT id, name, uuid, checksum, config_json, schema_version, created_at, updated_at "
        "FROM subtitle_presets ORDER BY id ASC"
    ).fetchall()
    seen_lower: set[str] = set()
    now_iso = _utc_now_iso()
    for row in rows:
        rid = int(row["id"])
        orig_name = str(row["name"] or "").strip() or f"Preset {rid}"
        new_name = orig_name
        if new_name.lower() in seen_lower:
            n = 2
            while f"{orig_name} ({n})".lower() in seen_lower:
                n += 1
            new_name = f"{orig_name} ({n})"
        seen_lower.add(new_name.lower())

        row_uuid = str(row["uuid"] or "").strip() or uuid.uuid4().hex
        raw_cfg_str = str(row["config_json"] or "").strip()
        try:
            parsed_cfg = json.loads(raw_cfg_str) if raw_cfg_str else {}
            if not isinstance(parsed_cfg, dict):
                parsed_cfg = {}
        except Exception:
            parsed_cfg = {}
        row_checksum = str(row["checksum"] or "").strip() or compute_config_checksum(parsed_cfg)
        row_sv = str(row["schema_version"] or "").strip() or PRESET_SCHEMA_VERSION
        row_updated = str(row["updated_at"] or "").strip() or str(row["created_at"] or "").strip() or now_iso

        conn.execute(
            """
            UPDATE subtitle_presets
            SET name = ?, uuid = ?, checksum = ?, schema_version = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_name, row_uuid, row_checksum, row_sv, row_updated, rid),
        )

    conn.executescript(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS idx_subtitle_presets_name_nocase
            ON subtitle_presets (LOWER(name));
        CREATE INDEX IF NOT EXISTS idx_subtitle_presets_slug
            ON subtitle_presets (slug);
        CREATE INDEX IF NOT EXISTS idx_subtitle_presets_uuid
            ON subtitle_presets (uuid);
        CREATE INDEX IF NOT EXISTS idx_subtitle_presets_sort
            ON subtitle_presets (is_favorite DESC, sort_order ASC, is_builtin DESC, id ASC);

        CREATE TABLE IF NOT EXISTS subtitle_preset_revisions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            preset_id INTEGER NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT '',
            tags_json TEXT NOT NULL DEFAULT '[]',
            description TEXT NOT NULL DEFAULT '',
            schema_version TEXT NOT NULL DEFAULT 'fstudio.subtitle_preset.v3',
            config_json TEXT NOT NULL DEFAULT '{}',
            checksum TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT '',
            FOREIGN KEY (preset_id) REFERENCES subtitle_presets(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_subtitle_preset_rev_lookup
            ON subtitle_preset_revisions (preset_id, id DESC);
        """
    )


SUBTITLE_MIGRATIONS = [
    (1, "base_subtitle_presets", _m001_base_subtitle_presets),
    (2, "pro_presets_metadata_and_revisions", _m002_pro_presets_metadata_and_revisions),
]


def ensure_subtitles_db(force: bool = False) -> None:
    db_path = str(get_db_path().resolve())
    if not force and db_path in _MIGRATED_DB_PATHS:
        return
    init_db()
    run_module_migrations("subtitles", SUBTITLE_MIGRATIONS)
    _MIGRATED_DB_PATHS.add(db_path)


def on_install() -> None:
    ensure_subtitles_db(force=True)


def on_startup() -> None:
    ensure_subtitles_db(force=True)
