from pathlib import Path
import shutil
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import get_global_inbox_dir
from backend.app.core.path_guard import resolve_safe_dir
from backend.app.shared.ffmpeg_client import (
    ensure_preview_mp4,
    generate_minimal_preview_mp4,
    preview_cache_path,
    run_ffmpeg_convert,
)
from backend.app.shared.file_helpers import detect_media_kind, unique_dest_path
from backend.app.shared.thumb_service import ensure_media_thumbnail
from .schemas import TransferToProjectRequest

AUTO_SUBFOLDER_BY_KIND: dict[str, str] = {
    "video": "02_Videos/Downloads",
    "audio": "03_Audio/Music",
    "image": "04_Images_and_Thumbnails/Assets",
    "subtitle": "05_Subtitles",
    "text": "01_Scripts_and_Prompts",
    "other": "01_Scripts_and_Prompts",
}


def _get_inbox_root() -> Path:
    return get_global_inbox_dir().resolve()


def _resolve_inbox_path(rel_path: str, allow_root: bool = False) -> tuple[Path, Path]:
    base = _get_inbox_root()
    if not base.is_dir():
        raise HTTPException(
            status_code=404,
            detail=f"Global Downloads folder does not exist: {base}",
        )

    cleaned = (rel_path or "").strip().strip("/\\")
    if not cleaned:
        if allow_root:
            return base, base
        raise HTTPException(status_code=400, detail="Source path cannot be empty.")

    target = (base / cleaned).resolve()
    if target == base:
        if allow_root:
            return base, base
        raise HTTPException(status_code=400, detail="Operation on Global Downloads root is not allowed.")

    if base not in target.parents:
        raise HTTPException(status_code=400, detail="Access outside Global Downloads folder is blocked.")

    return base, target


def list_inbox_service(subpath: str = "", kind: str = "all", limit: int = 150) -> dict:
    base = _get_inbox_root()
    if not base.is_dir():
        return {
            "root": str(base),
            "root_name": base.name or str(base),
            "current_subpath": "",
            "exists": False,
            "folders": [],
            "files": [],
        }

    _, current = _resolve_inbox_path(subpath, allow_root=True)
    if not current.is_dir():
        raise HTTPException(status_code=404, detail="Subfolder inside Global Downloads not found.")

    folders: list[dict] = []
    files: list[dict] = []

    try:
        entries = list(current.iterdir())
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=f"Permission denied reading '{current}'.") from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"Cannot read '{current}': {exc}") from exc

    for entry in entries:
        if entry.name.startswith("."):
            continue
        try:
            rel_posix = entry.relative_to(base).as_posix()
            if entry.is_dir():
                stat = entry.stat()
                folders.append(
                    {
                        "name": entry.name,
                        "path": rel_posix,
                        "type": "folder",
                        "modified": int(stat.st_mtime),
                    }
                )
            elif entry.is_file():
                stat = entry.stat()
                detected = detect_media_kind(entry)
                if kind != "all":
                    if kind == "text":
                        if detected not in {"text", "subtitle"}:
                            continue
                    elif detected != kind:
                        continue
                files.append(
                    {
                        "name": entry.name,
                        "path": rel_posix,
                        "type": "file",
                        "kind": detected,
                        "size": stat.st_size,
                        "modified": int(stat.st_mtime),
                        "default_target_sub": AUTO_SUBFOLDER_BY_KIND.get(detected, "01_Scripts_and_Prompts"),
                    }
                )
        except OSError:
            continue

    folders.sort(key=lambda item: item["name"].lower())
    files.sort(key=lambda item: item["modified"], reverse=True)

    current_sub = "" if current == base else current.relative_to(base).as_posix()
    return {
        "root": str(base),
        "root_name": base.name or str(base),
        "current_subpath": current_sub,
        "exists": True,
        "folders": folders[:limit],
        "files": files[:limit],
    }


def resolve_inbox_raw(path: str) -> Path:
    _, target = _resolve_inbox_path(path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="File not found in Global Downloads.")
    return target


def resolve_inbox_preview(path: str) -> Path:
    base, target = _resolve_inbox_path(path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found in Global Downloads.")
    cache_key = f"inbox::{base}::{target.relative_to(base).as_posix()}"
    preview_file = ensure_preview_mp4(target, cache_key, auto_build=True)
    if preview_file is None:
        raise HTTPException(status_code=404, detail="No preview available for this file.")
    return preview_file


def resolve_inbox_thumbnail(path: str) -> tuple[Path, str]:
    base, target = _resolve_inbox_path(path, allow_root=False)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found in Global Downloads.")
    cache_key = f"inbox::{base}::{target.relative_to(base).as_posix()}"
    result = ensure_media_thumbnail(target, cache_key=cache_key, preview_key=cache_key)
    if result is None:
        raise HTTPException(status_code=404, detail="Thumbnail not available for this file.")
    return result


def _unique_folder_dest(dest_dir: Path, name: str) -> Path:
    candidate = dest_dir / name
    counter = 1
    while candidate.exists():
        candidate = dest_dir / f"{name}_{counter}"
        counter += 1
    return candidate


def transfer_to_project_service(payload: TransferToProjectRequest) -> dict:
    _, source = _resolve_inbox_path(payload.source_rel_path, allow_root=False)
    if not source.exists():
        raise HTTPException(status_code=404, detail="Source item not found in Global Downloads.")

    project_clean = (payload.project_path or "").strip().strip("/\\")
    if not project_clean:
        raise HTTPException(status_code=400, detail="A target project must be selected.")

    is_dir = source.is_dir()
    kind = "folder" if is_dir else detect_media_kind(source)

    custom_sub = (payload.target_subfolder or "").strip().strip("/\\")
    if custom_sub:
        dest_sub = custom_sub
    elif is_dir:
        dest_sub = ""
    else:
        dest_sub = AUTO_SUBFOLDER_BY_KIND.get(kind, "01_Scripts_and_Prompts")

    projects_base, dest_dir = resolve_safe_dir(project_clean, dest_sub)
    dest_dir.mkdir(parents=True, exist_ok=True)

    # Guard against transferring into the exact same folder if user pointed both settings at same dir
    if source.parent == dest_dir:
        rel_same = source.relative_to(projects_base).as_posix()
        return {
            "status": "ok",
            "mode": payload.mode,
            "kind": kind,
            "converted_to_mov": False,
            "output_path": rel_same,
            "destination_folder": dest_sub or project_clean,
            "name": source.name,
        }

    # Handle folder Copy / Move
    if is_dir:
        dest_folder = _unique_folder_dest(dest_dir, source.name)
        if payload.mode == "move":
            shutil.move(str(source), str(dest_folder))
        else:
            shutil.copytree(str(source), str(dest_folder))
        rel_out = dest_folder.relative_to(projects_base).as_posix()
        return {
            "status": "ok",
            "mode": payload.mode,
            "kind": "folder",
            "converted_to_mov": False,
            "output_path": rel_out,
            "destination_folder": dest_dir.relative_to(projects_base).as_posix(),
            "name": dest_folder.name,
        }

    # Optional DaVinci .mov conversion for videos imported from PC Downloads
    if kind == "video" and payload.convert_to_mov and source.suffix.lower() != ".mov":
        tmp_dir = settings.resolved_cache_dir / "tmp" / "inbox_convert"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        dest_mov = unique_dest_path(dest_dir, source.stem, ".mov")
        tmp_mov = tmp_dir / f"{dest_mov.stem}.mov"
        try:
            run_ffmpeg_convert(src_file=source, dest_file=tmp_mov, mode=payload.mov_profile)
            shutil.move(str(tmp_mov), str(dest_mov))
            rel_out = dest_mov.relative_to(projects_base).as_posix()
            generate_minimal_preview_mp4(source, preview_cache_path(rel_out))
            if payload.mode == "move":
                source.unlink(missing_ok=True)
        except Exception as exc:
            tmp_mov.unlink(missing_ok=True)
            raise HTTPException(status_code=500, detail=f"Video conversion failed: {exc}") from exc

        return {
            "status": "ok",
            "mode": payload.mode,
            "kind": kind,
            "converted_to_mov": True,
            "output_path": rel_out,
            "destination_folder": dest_dir.relative_to(projects_base).as_posix(),
            "name": dest_mov.name,
        }

    # Standard Copy / Move (shutil.move handles cross-partition / cross-drive moves on Linux & Windows)
    dest_file = unique_dest_path(dest_dir, source.stem, source.suffix)
    if payload.mode == "move":
        shutil.move(str(source), str(dest_file))
    else:
        shutil.copy2(str(source), str(dest_file))

    rel_out = dest_file.relative_to(projects_base).as_posix()
    # If a .mov file was imported directly, generate a tiny browser preview proxy in cache/previews/
    if kind == "video" and dest_file.suffix.lower() == ".mov":
        generate_minimal_preview_mp4(dest_file, preview_cache_path(rel_out))

    return {
        "status": "ok",
        "mode": payload.mode,
        "kind": kind,
        "converted_to_mov": False,
        "output_path": rel_out,
        "destination_folder": dest_dir.relative_to(projects_base).as_posix(),
        "name": dest_file.name,
    }
