from backend.app.core.database import get_connection


def _ensure_tables() -> None:
    with get_connection() as conn:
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
                category TEXT NOT NULL DEFAULT 'Custom',
                role TEXT NOT NULL DEFAULT 'subtitle',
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


def on_install() -> None:
    _ensure_tables()


def on_startup() -> None:
    _ensure_tables()
