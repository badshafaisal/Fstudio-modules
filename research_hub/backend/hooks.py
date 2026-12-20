from backend.app.core.database import get_connection


def ensure_research_tables() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS research_items (
                id TEXT PRIMARY KEY,
                project_path TEXT NOT NULL,
                url TEXT NOT NULL,
                canonical_key TEXT NOT NULL,
                domain TEXT NOT NULL DEFAULT '',
                source_category TEXT NOT NULL DEFAULT 'website',
                media_subtype TEXT NOT NULL DEFAULT 'link',
                title TEXT NOT NULL DEFAULT '',
                author TEXT NOT NULL DEFAULT '',
                summary TEXT NOT NULL DEFAULT '',
                thumbnail_url TEXT NOT NULL DEFAULT '',
                embed_url TEXT NOT NULL DEFAULT '',
                embed_aspect TEXT NOT NULL DEFAULT '16:9',
                start_sec INTEGER NOT NULL DEFAULT 0,
                stage TEXT NOT NULL DEFAULT 'inbox',
                pinned INTEGER NOT NULL DEFAULT 0,
                tags_json TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '',
                timestamp_notes_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_research_proj_canonical
                ON research_items (project_path, canonical_key);

            CREATE INDEX IF NOT EXISTS idx_research_proj_cat
                ON research_items (project_path, source_category);
            """
        )


def on_install() -> None:
    ensure_research_tables()


def on_startup() -> None:
    ensure_research_tables()
