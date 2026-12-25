"""Portable Global Master Sound Effects Library (data/sound_effects/) & Sound Packs.

Shared across ALL Fstudio projects (mirrors data/fonts/). Supports uploading .mp3/.wav/.ogg/.m4a/.flac
sound effects (e.g. from Pixabay/Freesound), auditioning them live, and grouping multiple sounds into
reusable Sound Packs that cycle naturally per word so typing never sounds repetitive.
"""

import json
import re
import time
from pathlib import Path
from typing import Any
from fastapi import HTTPException
from backend.app.core.config import settings

ALLOWED_SFX_EXTS = {".wav", ".mp3", ".ogg", ".m4a", ".flac", ".aac", ".webm"}
MAX_SFX_BYTES = 15 * 1024 * 1024  # 15 MB per sound effect file
PACKS_MANIFEST = "packs.json"

BUILTIN_SFX_PRESETS: list[dict[str, str]] = [
    {"id": "mech_thock", "label": "Mechanical Thock (Creamy)", "category": "builtin"},
    {"id": "mech_click", "label": "Mechanical Click (Crisp)", "category": "builtin"},
    {"id": "typewriter", "label": "Vintage Typewriter", "category": "builtin"},
    {"id": "soft_tap", "label": "Soft Laptop Key Tap", "category": "builtin"},
    {"id": "pop_tick", "label": "Minimal UI Pop / Tick", "category": "builtin"},
]

BUILTIN_SFX_IDS = {b["id"] for b in BUILTIN_SFX_PRESETS}


def get_sfx_dir() -> Path:
    d = settings.resolved_data_dir / "sound_effects"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _packs_path() -> Path:
    return get_sfx_dir() / PACKS_MANIFEST


def _safe_sfx_filename(name: str) -> str:
    base = Path(name or "").name
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(base).stem).strip("._-") or "sfx_clip"
    ext = Path(base).suffix.lower()
    if ext not in ALLOWED_SFX_EXTS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported audio format. Upload .wav, .mp3, .ogg, .m4a, or .flac sound effects.",
        )
    return f"{stem[:80]}{ext}"


def _label_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r"[-_]+", " ", stem).strip()
    return cleaned or stem


def _load_packs_raw() -> list[dict[str, Any]]:
    p = _packs_path()
    if not p.is_file():
        return []
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            return [x for x in raw if isinstance(x, dict) and x.get("id") and x.get("name")]
    except Exception:
        return []
    return []


def _save_packs_raw(packs: list[dict[str, Any]]) -> None:
    p = _packs_path()
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(packs, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(p)


def list_sfx_files() -> list[dict[str, Any]]:
    sfx_dir = get_sfx_dir()
    items: list[dict[str, Any]] = []
    for f in sorted(sfx_dir.iterdir(), key=lambda x: x.name.lower()):
        if not f.is_file() or f.suffix.lower() not in ALLOWED_SFX_EXTS:
            continue
        st = f.stat()
        items.append(
            {
                "id": f"custom:{f.name}",
                "filename": f.name,
                "label": _label_from_filename(f.name),
                "ext": f.suffix.lower().lstrip("."),
                "size": st.st_size,
                "url": f"/api/subtitles/sfx/file/{f.name}",
            }
        )
    return items


def list_sfx_packs() -> list[dict[str, Any]]:
    valid_files = {f"custom:{f['filename']}" for f in list_sfx_files()}
    packs = _load_packs_raw()
    cleaned: list[dict[str, Any]] = []
    for pk in packs:
        raw_items = pk.get("items") if isinstance(pk.get("items"), list) else []
        valid_items = [
            str(it)
            for it in raw_items
            if isinstance(it, str) and (it in BUILTIN_SFX_IDS or it in valid_files)
        ]
        cleaned.append(
            {
                "id": str(pk["id"]),
                "preset_id": f"pack:{pk['id']}",
                "name": str(pk["name"]).strip() or "Untitled Pack",
                "items": valid_items,
                "created_at": pk.get("created_at") or "",
            }
        )
    return cleaned


def get_sfx_pack_items(pack_id: str) -> list[str]:
    clean_id = str(pack_id or "").removeprefix("pack:").strip()
    if not clean_id:
        return []
    for pk in list_sfx_packs():
        if pk["id"] == clean_id:
            return list(pk["items"])
    return []


def list_sfx_library() -> dict[str, Any]:
    """Return all built-ins, global master sound files (data/sound_effects/), and saved packs."""
    return {
        "folder": "data/sound_effects",
        "builtins": BUILTIN_SFX_PRESETS,
        "files": list_sfx_files(),
        "packs": list_sfx_packs(),
    }


def save_uploaded_sfx(filename: str, content: bytes) -> dict[str, Any]:
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded sound file is empty.")
    if len(content) > MAX_SFX_BYTES:
        raise HTTPException(status_code=400, detail="Sound effect exceeds 15 MB limit.")

    safe_name = _safe_sfx_filename(filename)
    sfx_dir = get_sfx_dir()
    dest = sfx_dir / safe_name
    # Avoid silent overwrite if a different file shares the exact name — add numeric suffix
    if dest.exists():
        stem = dest.stem
        ext = dest.suffix
        n = 2
        while (sfx_dir / f"{stem}_{n}{ext}").exists() and n < 500:
            n += 1
        dest = sfx_dir / f"{stem}_{n}{ext}"
        safe_name = dest.name

    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_bytes(content)
    tmp.replace(dest)
    return {
        "id": f"custom:{safe_name}",
        "filename": safe_name,
        "label": _label_from_filename(safe_name),
        "ext": dest.suffix.lower().lstrip("."),
        "size": dest.stat().st_size,
        "url": f"/api/subtitles/sfx/file/{safe_name}",
    }


def resolve_sfx_file_path(filename: str) -> Path:
    base = get_sfx_dir().resolve()
    clean = Path(str(filename or "").removeprefix("custom:").removeprefix("master:")).name
    if not clean or clean in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid sound filename.")
    target = (base / clean).resolve()
    if target.parent != base or not target.is_file() or target.suffix.lower() not in ALLOWED_SFX_EXTS:
        raise HTTPException(status_code=404, detail="Sound effect file not found.")
    return target


def delete_sfx_file(filename: str) -> dict[str, Any]:
    target = resolve_sfx_file_path(filename)
    target.unlink()
    ref_id = f"custom:{target.name}"
    packs = _load_packs_raw()
    changed = False
    for pk in packs:
        items = pk.get("items") or []
        if ref_id in items:
            pk["items"] = [x for x in items if x != ref_id]
            changed = True
    if changed:
        _save_packs_raw(packs)
    return {"deleted": True, "filename": target.name}


def save_sfx_pack(name: str, items: list[str], pack_id: str | None = None) -> dict[str, Any]:
    clean_name = str(name or "").strip()[:64]
    if not clean_name:
        raise HTTPException(status_code=400, detail="Pack name is required.")

    valid_files = {f"custom:{f['filename']}" for f in list_sfx_files()}
    clean_items: list[str] = []
    seen: set[str] = set()
    for it in items or []:
        s = str(it or "").strip()
        if not s or s in seen:
            continue
        if s in BUILTIN_SFX_IDS or s in valid_files:
            clean_items.append(s)
            seen.add(s)
    if not clean_items:
        raise HTTPException(status_code=400, detail="Select at least 1 sound effect for the pack.")

    packs = _load_packs_raw()
    slug = re.sub(r"[^a-z0-9]+", "_", clean_name.lower()).strip("_")[:36] or "sfx_pack"
    target_id = str(pack_id or "").removeprefix("pack:").strip()

    if target_id:
        updated = False
        for pk in packs:
            if pk.get("id") == target_id:
                pk["name"] = clean_name
                pk["items"] = clean_items
                updated = True
                break
        if not updated:
            packs.append(
                {
                    "id": target_id,
                    "name": clean_name,
                    "items": clean_items,
                    "created_at": time.strftime("%Y-%m-%d %H:%M"),
                }
            )
    else:
        existing_ids = {str(pk.get("id")) for pk in packs}
        target_id = slug
        n = 2
        while target_id in existing_ids:
            target_id = f"{slug}_{n}"
            n += 1
        packs.append(
            {
                "id": target_id,
                "name": clean_name,
                "items": clean_items,
                "created_at": time.strftime("%Y-%m-%d %H:%M"),
            }
        )

    _save_packs_raw(packs)
    return {
        "id": target_id,
        "preset_id": f"pack:{target_id}",
        "name": clean_name,
        "items": clean_items,
    }


def delete_sfx_pack(pack_id: str) -> dict[str, Any]:
    clean_id = str(pack_id or "").removeprefix("pack:").strip()
    packs = _load_packs_raw()
    kept = [pk for pk in packs if str(pk.get("id")) != clean_id]
    if len(kept) == len(packs):
        raise HTTPException(status_code=404, detail="Sound pack not found.")
    _save_packs_raw(kept)
    return {"deleted": True, "id": clean_id}
