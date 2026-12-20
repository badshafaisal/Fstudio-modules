"""SQLite persistence + project-local hard backup (.fstudio_research/research_hub.json & .md)."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any
import uuid
from backend.app.core.database import get_connection
from backend.app.core.path_guard import get_projects_root, resolve_safe_path
from .hooks import ensure_research_tables

BACKUP_SUBDIR = ".fstudio_research"

CATEGORY_LABELS = {
    "youtube": "YouTube (Videos & Shorts)",
    "wikipedia": "Wikipedia & Wikimedia",
    "archives": "Archives & History",
    "social": "Social & Clips",
    "ai_chat": "AI Research Chats",
    "website": "Websites & Docs",
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _safe_json_list(raw: Any) -> list:
    if isinstance(raw, list):
        return raw
    try:
        parsed = json.loads(str(raw or "[]"))
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _row_to_dict(row: Any) -> dict[str, Any]:
    d = dict(row)
    d["pinned"] = bool(d.get("pinned"))
    d["start_sec"] = int(d.get("start_sec") or 0)
    d["tags"] = _safe_json_list(d.pop("tags_json", "[]"))
    d["timestamp_notes"] = _safe_json_list(d.pop("timestamp_notes_json", "[]"))
    return d


def list_project_items(project_path: str) -> list[dict[str, Any]]:
    ensure_research_tables()
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM research_items
            WHERE project_path = ?
            ORDER BY pinned DESC, updated_at DESC, created_at DESC
            """,
            (project_path,),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_item_by_id(item_id: str) -> dict[str, Any] | None:
    ensure_research_tables()
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM research_items WHERE id = ?", (item_id,)).fetchone()
    return _row_to_dict(row) if row else None


def find_by_canonical(project_path: str, canonical_key: str) -> dict[str, Any] | None:
    ensure_research_tables()
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM research_items WHERE project_path = ? AND canonical_key = ?",
            (project_path, canonical_key),
        ).fetchone()
    return _row_to_dict(row) if row else None


def upsert_item(record: dict[str, Any]) -> dict[str, Any]:
    ensure_research_tables()
    now = utc_now_iso()
    item_id = str(record.get("id") or uuid.uuid4().hex[:16])
    tags = [str(t).strip()[:40] for t in (record.get("tags") or []) if str(t).strip()]
    ts_notes = record.get("timestamp_notes") or []

    payload = {
        "id": item_id,
        "project_path": str(record["project_path"]),
        "url": str(record["url"]).strip(),
        "canonical_key": str(record["canonical_key"]).strip(),
        "domain": str(record.get("domain") or "").strip(),
        "source_category": str(record.get("source_category") or "website"),
        "media_subtype": str(record.get("media_subtype") or "link"),
        "title": str(record.get("title") or "").strip(),
        "author": str(record.get("author") or "").strip(),
        "summary": str(record.get("summary") or "").strip(),
        "thumbnail_url": str(record.get("thumbnail_url") or "").strip(),
        "embed_url": str(record.get("embed_url") or "").strip(),
        "embed_aspect": str(record.get("embed_aspect") or "16:9"),
        "start_sec": max(0, int(record.get("start_sec") or 0)),
        "stage": str(record.get("stage") or "inbox"),
        "pinned": 1 if record.get("pinned") else 0,
        "tags_json": json.dumps(list(dict.fromkeys(tags)), ensure_ascii=False),
        "notes": str(record.get("notes") or "").strip(),
        "timestamp_notes_json": json.dumps(ts_notes, ensure_ascii=False),
        "created_at": str(record.get("created_at") or now),
        "updated_at": now,
    }

    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO research_items (
                id, project_path, url, canonical_key, domain, source_category, media_subtype,
                title, author, summary, thumbnail_url, embed_url, embed_aspect, start_sec,
                stage, pinned, tags_json, notes, timestamp_notes_json, created_at, updated_at
            ) VALUES (
                :id, :project_path, :url, :canonical_key, :domain, :source_category, :media_subtype,
                :title, :author, :summary, :thumbnail_url, :embed_url, :embed_aspect, :start_sec,
                :stage, :pinned, :tags_json, :notes, :timestamp_notes_json, :created_at, :updated_at
            )
            ON CONFLICT(id) DO UPDATE SET
                url = excluded.url,
                canonical_key = excluded.canonical_key,
                domain = excluded.domain,
                source_category = excluded.source_category,
                media_subtype = excluded.media_subtype,
                title = excluded.title,
                author = excluded.author,
                summary = excluded.summary,
                thumbnail_url = excluded.thumbnail_url,
                embed_url = excluded.embed_url,
                embed_aspect = excluded.embed_aspect,
                start_sec = excluded.start_sec,
                stage = excluded.stage,
                pinned = excluded.pinned,
                tags_json = excluded.tags_json,
                notes = excluded.notes,
                timestamp_notes_json = excluded.timestamp_notes_json,
                updated_at = excluded.updated_at
            """,
            payload,
        )
    return get_item_by_id(item_id) or _row_to_dict(payload)


def delete_item_by_id(item_id: str) -> None:
    ensure_research_tables()
    with get_connection() as conn:
        conn.execute("DELETE FROM research_items WHERE id = ?", (item_id,))


def _atomic_write_text(target: Path, text: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.name}.{uuid.uuid4().hex[:6]}.tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            tmp.unlink(missing_ok=True)


def build_research_markdown(project_path: str, items: list[dict[str, Any]]) -> str:
    lines = [f"# Research Hub — {project_path}", ""]
    grouped: dict[str, list[dict[str, Any]]] = {}
    for item in items:
        grouped.setdefault(item.get("source_category") or "website", []).append(item)

    for cat in ("youtube", "wikipedia", "archives", "social", "ai_chat", "website"):
        cat_items = grouped.get(cat) or []
        if not cat_items:
            continue
        lines.append(f"## {CATEGORY_LABELS.get(cat, cat.title())} ({len(cat_items)})")
        lines.append("")
        for it in cat_items:
            star = "★ " if it.get("pinned") else ""
            sub = " [SHORT]" if it.get("media_subtype") == "short" else ""
            stage = f" `[{it.get('stage', 'inbox')}]`"
            title = it.get("title") or it.get("domain") or it.get("url")
            lines.append(f"- {star}[{title}]({it['url']}){sub}{stage}")
            if it.get("author"):
                lines.append(f"  - By: {it['author']}")
            if it.get("notes"):
                lines.append(f"  - Note: {it['notes']}")
            for tn in it.get("timestamp_notes") or []:
                t_lbl = tn.get("time") or ""
                t_txt = tn.get("text") or ""
                if t_txt:
                    lines.append(f"  - Clip `{t_lbl}`: {t_txt}")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def sync_research_backup(project_path: str) -> dict[str, Any]:
    """Atomically write project-local JSON & Markdown backup inside <project>/.fstudio_research/."""
    base = get_projects_root()
    project_dir = resolve_safe_path(project_path, allow_root=False)
    backup_dir = (project_dir / BACKUP_SUBDIR).resolve()
    if base not in backup_dir.parents:
        return {"ok": False}

    items = list_project_items(project_path)
    json_path = backup_dir / "research_hub.json"
    md_path = backup_dir / "research_sources.md"

    payload = {
        "schema": "fstudio.research_hub.v1",
        "project_path": project_path,
        "updated_at": utc_now_iso(),
        "items": items,
    }
    _atomic_write_text(json_path, json.dumps(payload, indent=2, ensure_ascii=False))
    _atomic_write_text(md_path, build_research_markdown(project_path, items))
    return {
        "ok": True,
        "json_path": json_path.relative_to(base).as_posix(),
        "md_path": md_path.relative_to(base).as_posix(),
    }


def hydrate_research_from_backup_if_needed(project_path: str) -> int:
    """Restore SQLite items automatically from .fstudio_research/research_hub.json if DB was reset."""
    if list_project_items(project_path):
        return 0
    project_dir = resolve_safe_path(project_path, allow_root=False)
    json_path = (project_dir / BACKUP_SUBDIR / "research_hub.json").resolve()
    if not json_path.is_file():
        return 0
    try:
        data = json.loads(json_path.read_text(encoding="utf-8"))
        items = data.get("items") or []
    except Exception:
        return 0

    restored = 0
    for it in items:
        if not isinstance(it, dict) or not it.get("url") or not it.get("canonical_key"):
            continue
        upsert_item({**it, "project_path": project_path})
        restored += 1
    return restored
