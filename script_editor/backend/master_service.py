"""Global Master Scripts & Prompts Library + fast project script scanner with live snippets."""

import os
from pathlib import Path
import re
from typing import Any
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.database import get_app_setting, set_app_setting
from backend.app.core.path_guard import get_projects_root, resolve_safe_path
from backend.app.shared.file_helpers import SUBTITLE_EXTS, TEXT_EXTS, unique_dest_path

MAX_MASTER_BYTES = 5 * 1024 * 1024
ALLOWED_SCRIPT_EXTS = TEXT_EXTS | SUBTITLE_EXTS
_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._ -]+")

_STARTER_MASTERS: dict[str, str] = {
    "Master_YouTube_Script_Prompt.md": (
        "# Master YouTube Script Prompt\n\n"
        "You are an elite YouTube documentary scriptwriter. Write a high-retention voiceover script for:\n"
        "- **Topic:** [INSERT TOPIC]\n"
        "- **Target Length:** [e.g. 8 minutes / ~1,150 words]\n"
        "- **Tone:** Cinematic, clear, fast-paced, zero fluff.\n\n"
        "## Required Structure\n"
        "1. **Hook (0:00–0:25):** Open with a bold mystery or visual contrast.\n"
        "2. **Setup & Stakes:** Why this story matters.\n"
        "3. **3 Story Escalations:** Short spoken sentences (10–16 words max) built for AI voiceover.\n"
        "4. **Climax & Payoff:** Memorable ending + subtle CTA.\n"
    ),
    "Master_Visual_Prompts_Generator.md": (
        "# Master Scene & Image Prompt Generator\n\n"
        "Convert the voiceover script below into scene-by-scene cinematic visual prompts.\n\n"
        "## Rules\n"
        "- Break the script into 5–8 second visual beats.\n"
        "- For each scene output: **Scene #**, **Narration Line**, **Image/B-Roll Prompt** (lighting, lens, era accuracy, aspect ratio 16:9), and **Archive Search Keywords**.\n"
        "- Keep style consistent across all scenes.\n\n"
        "## Script:\n"
        "[PASTE SCRIPT HERE]\n"
    ),
}


def get_master_scripts_dir() -> Path:
    d = settings.resolved_data_dir / "master_scripts"
    d.mkdir(parents=True, exist_ok=True)
    _seed_starters_once(d)
    return d


def _seed_starters_once(master_dir: Path) -> None:
    try:
        if get_app_setting("seed.master_scripts_v1", "") == "1":
            return
        if not any(master_dir.iterdir()):
            for fname, body in _STARTER_MASTERS.items():
                (master_dir / fname).write_text(body, encoding="utf-8")
        set_app_setting("seed.master_scripts_v1", "1")
    except Exception:
        pass


def _sanitize_master_filename(raw_name: str) -> str:
    cleaned = _SAFE_NAME_RE.sub("_", (raw_name or "").strip()).strip(". ")
    if not cleaned or "/" in cleaned or "\\" in cleaned or cleaned in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid master script filename.")
    p = Path(cleaned)
    if not p.suffix:
        cleaned = f"{cleaned}.md"
    elif p.suffix.lower() not in {".md", ".txt", ".json", ".srt", ".vtt"}:
        raise HTTPException(status_code=400, detail="Use .md, .txt, .json, or .srt for master scripts.")
    return cleaned


def _resolve_master_file(name: str) -> Path:
    clean = _sanitize_master_filename(name)
    root = get_master_scripts_dir().resolve()
    target = (root / clean).resolve()
    if target == root or root not in target.parents:
        raise HTTPException(status_code=400, detail="Invalid master script path.")
    return target


def _classify_script(name: str, folder_label: str, is_master: bool = False) -> str:
    if is_master:
        return "master"
    low_name = name.lower()
    low_folder = folder_label.lower()
    ext = Path(name).suffix.lower()
    if ext in SUBTITLE_EXTS:
        return "subtitle"
    if "prompt" in low_name or "prompt" in low_folder and "script" not in low_name:
        return "prompt"
    return "script"


def _read_snippet_meta(path: Path) -> dict[str, Any]:
    try:
        with path.open("rb") as fh:
            head = fh.read(2400)
        full_size = path.stat().st_size
    except OSError:
        return {"lines": [], "snippet": "", "words": 0, "read_sec": 0}
    if b"\x00" in head:
        return {"lines": [], "snippet": "", "words": 0, "read_sec": 0}
    text = head.decode("utf-8-sig", errors="replace")
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()][:4]
    snippet = "\n".join(lines)[:240]
    # Accurate word count for files <= 256 KB; fast estimate for huge files
    if full_size <= 256 * 1024:
        try:
            full_txt = path.read_text(encoding="utf-8-sig", errors="replace")
            words = len(full_txt.split()) if full_txt.strip() else 0
        except OSError:
            words = len(text.split())
    else:
        words = int(len(text.split()) * (full_size / max(1, len(head))))
    read_sec = max(1, round((words / 140.0) * 60)) if words > 0 else 0
    return {"lines": lines, "snippet": snippet, "words": words, "read_sec": read_sec}


def list_master_scripts_service() -> dict[str, Any]:
    root = get_master_scripts_dir()
    items: list[dict[str, Any]] = []
    for entry in sorted(root.iterdir(), key=lambda p: p.stat().st_mtime if p.is_file() else 0, reverse=True):
        if not entry.is_file() or entry.name.startswith("."):
            continue
        st = entry.stat()
        meta = _read_snippet_meta(entry)
        items.append({
            "name": entry.name,
            "path": entry.name,
            "source": "master",
            "category": "master",
            "folder_label": "Master Library",
            "extension": entry.suffix.lower(),
            "size": int(st.st_size),
            "modified": int(st.st_mtime),
            **meta,
        })
    return {"root": str(root), "items": items}


def read_master_script_service(name: str) -> dict[str, Any]:
    target = _resolve_master_file(name)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Master script not found.")
    content = target.read_text(encoding="utf-8-sig", errors="replace")
    st = target.stat()
    lines = content.count("\n") + 1 if content else 0
    words = len(content.split()) if content.strip() else 0
    return {
        "name": target.name,
        "path": target.name,
        "source": "master",
        "extension": target.suffix.lower(),
        "content": content,
        "size": int(st.st_size),
        "modified": st.st_mtime,
        "lines": lines,
        "words": words,
        "chars": len(content),
    }


def save_master_script_service(name: str, content: str, create_only: bool = False) -> dict[str, Any]:
    target = _resolve_master_file(name)
    if create_only and target.exists():
        raise HTTPException(status_code=409, detail=f"Master script '{target.name}' already exists.")
    encoded = (content or "").encode("utf-8")
    if len(encoded) > MAX_MASTER_BYTES:
        raise HTTPException(status_code=413, detail="Master script exceeds 5 MB limit.")
    tmp = target.with_name(f".{target.name}.fstudio.tmp")
    tmp.write_bytes(encoded)
    os.replace(tmp, target)
    return {**read_master_script_service(target.name), "saved": True}


def delete_master_script_service(name: str) -> dict[str, Any]:
    target = _resolve_master_file(name)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Master script not found.")
    target.unlink()
    return {"status": "ok", "deleted": target.name}


def list_project_scripts_service(project_path: str, include_internal: bool = False) -> dict[str, Any]:
    base = get_projects_root()
    proj_dir = resolve_safe_path(project_path)
    if not proj_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")

    items: list[dict[str, Any]] = []
    skip_dirs = {"license_proof", "Licensed_Assets"}
    stack = [proj_dir]
    while stack:
        cur = stack.pop()
        try:
            with os.scandir(cur) as it:
                for entry in it:
                    if entry.name.startswith(".") or entry.is_symlink():
                        continue
                    ep = Path(entry.path)
                    if entry.is_dir(follow_symlinks=False):
                        if entry.name not in skip_dirs:
                            stack.append(ep)
                    elif entry.is_file(follow_symlinks=False):
                        low = entry.name.lower()
                        if not include_internal and (low.endswith(".subdraft.json") or low == "copyright_log.csv" or low == "copyright_log.json"):
                            continue
                        if ep.suffix.lower() not in ALLOWED_SCRIPT_EXTS:
                            continue
                        rel_posix = ep.relative_to(base).as_posix()
                        rel_parent = ep.parent.relative_to(proj_dir).as_posix()
                        folder_label = "Root" if rel_parent == "." else rel_parent
                        st = entry.stat(follow_symlinks=False)
                        meta = _read_snippet_meta(ep)
                        items.append({
                            "name": entry.name,
                            "path": rel_posix,
                            "source": "project",
                            "kind": "subtitle" if ep.suffix.lower() in SUBTITLE_EXTS else "text",
                            "category": _classify_script(entry.name, folder_label, is_master=False),
                            "folder_label": folder_label,
                            "extension": ep.suffix.lower(),
                            "size": int(st.st_size),
                            "modified": int(st.st_mtime),
                            **meta,
                        })
        except OSError:
            continue

    items.sort(key=lambda x: x["modified"], reverse=True)
    return {"project_path": proj_dir.relative_to(base).as_posix(), "items": items}


def copy_master_to_project_service(name: str, project_path: str) -> dict[str, Any]:
    src = _resolve_master_file(name)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Master script not found.")
    base = get_projects_root()
    proj_dir = resolve_safe_path(project_path)
    if not proj_dir.is_dir():
        raise HTTPException(status_code=404, detail="Project folder not found.")
    dest_dir = proj_dir / "01_Scripts_and_Prompts"
    if not dest_dir.is_dir():
        dest_dir = proj_dir
    dest = unique_dest_path(dest_dir, src.stem, src.suffix, fallback="script")
    dest.write_bytes(src.read_bytes())
    return {
        "status": "ok",
        "name": dest.name,
        "path": dest.relative_to(base).as_posix(),
    }


def promote_project_script_to_master_service(rel_path: str, master_name: str = "") -> dict[str, Any]:
    src = resolve_safe_path(rel_path)
    if not src.is_file():
        raise HTTPException(status_code=404, detail="Project script not found.")
    target_name = _sanitize_master_filename(master_name or src.name)
    content = src.read_text(encoding="utf-8-sig", errors="replace")
    return save_master_script_service(target_name, content, create_only=False)
