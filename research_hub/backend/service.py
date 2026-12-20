"""Service layer for Research Hub (list, auto-categorized add, bulk add, update, refresh, export)."""
import json
from typing import Any
from fastapi import HTTPException
from backend.app.core.path_guard import get_projects_root, resolve_safe_path
from .metadata_enricher import enrich_url_metadata
from .repository import (
    build_research_markdown,
    delete_item_by_id,
    find_by_canonical,
    get_item_by_id,
    hydrate_research_from_backup_if_needed,
    list_project_items,
    sync_research_backup,
    upsert_item,
)
from .schemas import ResearchBulkCreateRequest, ResearchItemCreate, ResearchItemUpdate
from .url_classifier import classify_url


def _norm_project(project_path: str) -> str:
    base = get_projects_root()
    project_dir = resolve_safe_path(project_path, allow_root=False)
    if not project_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")
    return project_dir.relative_to(base).as_posix()


def _compute_stats(items: list[dict[str, Any]]) -> dict[str, Any]:
    by_cat: dict[str, int] = {
        "youtube": 0,
        "wikipedia": 0,
        "archives": 0,
        "social": 0,
        "ai_chat": 0,
        "website": 0,
    }
    by_stage: dict[str, int] = {"inbox": 0, "shortlisted": 0, "used": 0, "archived": 0}
    yt_shorts = 0
    yt_videos = 0
    for it in items:
        c = it.get("source_category") or "website"
        by_cat[c] = by_cat.get(c, 0) + 1
        s = it.get("stage") or "inbox"
        by_stage[s] = by_stage.get(s, 0) + 1
        if c == "youtube":
            if it.get("media_subtype") == "short":
                yt_shorts += 1
            else:
                yt_videos += 1
    return {
        "total": len(items),
        "pinned": sum(1 for it in items if it.get("pinned")),
        "yt_shorts": yt_shorts,
        "yt_videos": yt_videos,
        "by_category": by_cat,
        "by_stage": by_stage,
    }


def list_research_service(project_path: str, category: str | None = None) -> dict[str, Any]:
    norm_proj = _norm_project(project_path)
    restored = hydrate_research_from_backup_if_needed(norm_proj)
    all_items = list_project_items(norm_proj)
    filtered = (
        [it for it in all_items if it.get("source_category") == category]
        if category and category != "all"
        else all_items
    )
    return {
        "project_path": norm_proj,
        "items": filtered,
        "stats": _compute_stats(all_items),
        "restored_from_backup": restored,
    }


def create_research_item_service(payload: ResearchItemCreate) -> dict[str, Any]:
    norm_proj = _norm_project(payload.project_path)
    hydrate_research_from_backup_if_needed(norm_proj)
    try:
        classified = classify_url(
            payload.url,
            override_category=payload.source_category,
            override_start_sec=payload.start_sec,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = find_by_canonical(norm_proj, classified["canonical_key"])
    if existing:
        # Merge any newly supplied note/tags/timestamp cleanly instead of duplicating!
        merged_tags = list(dict.fromkeys([*(existing.get("tags") or []), *payload.tags]))
        merged_notes = existing.get("notes") or ""
        if payload.notes.strip() and payload.notes.strip() not in merged_notes:
            merged_notes = f"{merged_notes}\n{payload.notes.strip()}".strip() if merged_notes else payload.notes.strip()
        start_sec = classified["start_sec"] or existing.get("start_sec", 0)
        embed_url = classified["embed_url"] or existing.get("embed_url", "")
        saved = upsert_item({
            **existing,
            "tags": merged_tags,
            "notes": merged_notes,
            "start_sec": start_sec,
            "embed_url": embed_url,
            "pinned": existing.get("pinned") or payload.pinned,
        })
        sync_research_backup(norm_proj)
        return {"status": "ok", "duplicate": True, "item": saved}

    enriched = enrich_url_metadata(classified) if payload.fetch_metadata else {}
    title = payload.title.strip() or enriched.get("title") or classified["domain"] or classified["url"]
    author = payload.author.strip() or enriched.get("author") or ""
    summary = payload.summary.strip() or enriched.get("summary") or ""
    thumb = payload.thumbnail_url.strip() or enriched.get("thumbnail_url") or classified["thumbnail_url"]

    saved = upsert_item({
        "project_path": norm_proj,
        **classified,
        "title": title,
        "author": author,
        "summary": summary,
        "thumbnail_url": thumb,
        "stage": payload.stage,
        "pinned": payload.pinned,
        "tags": payload.tags,
        "notes": payload.notes.strip(),
        "timestamp_notes": [],
    })
    sync_research_backup(norm_proj)
    return {"status": "ok", "duplicate": False, "item": saved}


def bulk_create_research_service(payload: ResearchBulkCreateRequest) -> dict[str, Any]:
    norm_proj = _norm_project(payload.project_path)
    hydrate_research_from_backup_if_needed(norm_proj)

    added: list[dict[str, Any]] = []
    duplicates = 0
    errors: list[str] = []

    for raw in payload.urls:
        clean = str(raw or "").strip()
        if not clean:
            continue
        try:
            res = create_research_item_service(
                ResearchItemCreate(
                    project_path=norm_proj,
                    url=clean,
                    stage=payload.stage,
                    tags=payload.tags,
                    fetch_metadata=payload.fetch_metadata,
                )
            )
            if res.get("duplicate"):
                duplicates += 1
            else:
                added.append(res["item"])
        except HTTPException as exc:
            errors.append(f"{clean[:60]}: {exc.detail}")

    return {
        "status": "ok",
        "added_count": len(added),
        "duplicate_count": duplicates,
        "errors": errors,
        "items": added,
    }


def update_research_item_service(item_id: str, payload: ResearchItemUpdate) -> dict[str, Any]:
    existing = get_item_by_id(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Research item not found.")

    updates = payload.model_dump(exclude_unset=True)
    merged = dict(existing)

    if "url" in updates and updates["url"]:
        try:
            reclass = classify_url(
                updates["url"],
                override_category=updates.get("source_category") or existing.get("source_category"),
                override_start_sec=updates.get("start_sec"),
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        merged.update(reclass)

    for k, v in updates.items():
        if k == "url":
            continue
        if k == "timestamp_notes" and v is not None:
            merged["timestamp_notes"] = [
                n.model_dump() if hasattr(n, "model_dump") else dict(n) for n in v
            ]
        elif v is not None:
            merged[k] = v

    if "start_sec" in updates and merged.get("source_category") == "youtube":
        reclass = classify_url(merged["url"], override_category="youtube", override_start_sec=merged["start_sec"])
        merged["embed_url"] = reclass["embed_url"]

    saved = upsert_item(merged)
    sync_research_backup(saved["project_path"])
    return {"status": "ok", "item": saved}


def refresh_research_item_service(item_id: str) -> dict[str, Any]:
    existing = get_item_by_id(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Research item not found.")
    try:
        classified = classify_url(
            existing["url"],
            override_category=existing.get("source_category"),
            override_start_sec=existing.get("start_sec"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    enriched = enrich_url_metadata(classified)
    saved = upsert_item({
        **existing,
        **classified,
        "title": enriched.get("title") or existing.get("title") or classified["domain"],
        "author": enriched.get("author") or existing.get("author") or "",
        "summary": enriched.get("summary") or existing.get("summary") or "",
        "thumbnail_url": enriched.get("thumbnail_url") or existing.get("thumbnail_url") or classified["thumbnail_url"],
    })
    sync_research_backup(saved["project_path"])
    return {"status": "ok", "item": saved}


def delete_research_item_service(item_id: str) -> dict[str, Any]:
    existing = get_item_by_id(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Research item not found.")
    delete_item_by_id(item_id)
    sync_research_backup(existing["project_path"])
    return {"status": "ok", "deleted": item_id}


def export_research_service(project_path: str, fmt: str = "md") -> tuple[bytes, str, str]:
    norm_proj = _norm_project(project_path)
    hydrate_research_from_backup_if_needed(norm_proj)
    items = list_project_items(norm_proj)
    slug = norm_proj.replace("/", "_").replace(" ", "_")
    if fmt == "json":
        body = json.dumps({"schema": "fstudio.research_hub.v1", "project_path": norm_proj, "items": items}, indent=2, ensure_ascii=False).encode("utf-8")
        return body, "application/json", f"research_{slug}.json"
    body = build_research_markdown(norm_proj, items).encode("utf-8")
    return body, "text/markdown; charset=utf-8", f"research_{slug}.md"
