import os
from pathlib import Path
from fastapi import HTTPException
from backend.app.core.path_guard import resolve_safe_path
from backend.app.shared.file_helpers import AUDIO_EXTS, IMAGE_EXTS, VIDEO_EXTS

MAX_TEXT_BYTES = 5 * 1024 * 1024  # 5 MB safety limit
BLOCKED_BINARY_EXTS = VIDEO_EXTS | AUDIO_EXTS | IMAGE_EXTS | {".zip", ".tar", ".gz", ".7z", ".exe", ".dll", ".so", ".pdf"}


def _text_metrics(content: str) -> dict:
    lines = content.count("\n") + 1 if content else 0
    words = len(content.split()) if content.strip() else 0
    chars = len(content)
    return {"lines": lines, "words": words, "chars": chars}


def _ensure_editable_ext(target: Path) -> None:
    if target.suffix.lower() in BLOCKED_BINARY_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot open binary media file '{target.name}' in the text editor.",
        )


def read_text_service(rel_path: str) -> dict:
    target = resolve_safe_path(rel_path, allow_root=False)
    if not target.exists():
        raise HTTPException(status_code=404, detail="Text file not found.")
    if not target.is_file():
        raise HTTPException(status_code=400, detail="Target path is a folder, not a file.")

    _ensure_editable_ext(target)
    stat = target.stat()
    if stat.st_size > MAX_TEXT_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File is too large for the inline text editor (limit: 5 MB).",
        )

    raw_bytes = target.read_bytes()
    if b"\x00" in raw_bytes[:8192]:
        raise HTTPException(status_code=400, detail="File appears to be binary, not UTF-8 text.")

    try:
        content = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            content = raw_bytes.decode("latin-1")
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Could not decode file as text.") from exc

    metrics = _text_metrics(content)
    return {
        "path": rel_path.strip().strip("/\\").replace("\\", "/"),
        "name": target.name,
        "extension": target.suffix.lower(),
        "content": content,
        "size": stat.st_size,
        "modified": stat.st_mtime,
        **metrics,
    }


def save_text_service(rel_path: str, content: str) -> dict:
    target = resolve_safe_path(rel_path, allow_root=False)
    if target.exists() and target.is_dir():
        raise HTTPException(status_code=400, detail="Cannot overwrite a folder with text content.")

    _ensure_editable_ext(target)

    encoded = (content or "").encode("utf-8")
    if len(encoded) > MAX_TEXT_BYTES:
        raise HTTPException(status_code=413, detail="Text content exceeds 5 MB limit.")

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.fstudio.tmp")
    try:
        tmp_path.write_bytes(encoded)
        os.replace(tmp_path, target)
    except OSError as exc:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise HTTPException(status_code=500, detail=f"Failed to save file: {exc}") from exc

    stat = target.stat()
    metrics = _text_metrics(content or "")
    return {
        "saved": True,
        "path": rel_path.strip().strip("/\\").replace("\\", "/"),
        "name": target.name,
        "extension": target.suffix.lower(),
        "size": stat.st_size,
        "modified": stat.st_mtime,
        **metrics,
    }
