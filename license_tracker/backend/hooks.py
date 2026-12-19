from backend.app.core.database import get_connection


def _ensure_column(conn, table: str, column: str, ddl: str) -> None:
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")


def ensure_license_tables() -> None:
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS media_licenses (
                id TEXT PRIMARY KEY,
                project_path TEXT NOT NULL,
                rel_path TEXT NOT NULL,
                file_name TEXT NOT NULL,
                file_sha256 TEXT NOT NULL DEFAULT '',
                media_kind TEXT NOT NULL DEFAULT 'image',
                video_time TEXT NOT NULL DEFAULT '',
                start_sec REAL,
                end_sec REAL,
                source_page_url TEXT NOT NULL DEFAULT '',
                original_source TEXT NOT NULL DEFAULT '',
                license_type TEXT NOT NULL DEFAULT '',
                license_status TEXT NOT NULL DEFAULT 'unverified',
                download_date TEXT NOT NULL DEFAULT '',
                proof_file TEXT NOT NULL DEFAULT '',
                author TEXT NOT NULL DEFAULT '',
                attribution_text TEXT NOT NULL DEFAULT '',
                changes_made TEXT NOT NULL DEFAULT '',
                wayback_url TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                file_missing INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_media_licenses_proj_rel
                ON media_licenses (project_path, rel_path);

            CREATE INDEX IF NOT EXISTS idx_media_licenses_proj_sha
                ON media_licenses (project_path, file_sha256);
            """
        )
        # Safe online migration for existing v1 databases (zero data loss)
        _ensure_column(conn, "media_licenses", "changes_made", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(conn, "media_licenses", "wayback_url", "TEXT NOT NULL DEFAULT ''")


def on_install() -> None:
    ensure_license_tables()


def on_startup() -> None:
    ensure_license_tables()
