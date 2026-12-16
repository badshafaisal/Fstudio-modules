from functools import lru_cache
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any
from fastapi import HTTPException
from backend.app.core.config import settings

ALLOWED_FONT_EXTS = {".ttf", ".otf"}
MAX_FONT_BYTES = 20 * 1024 * 1024  # 20 MB

BUILTIN_FONT_FAMILIES = [
    "DejaVu Sans",
    "Liberation Sans",
    "Noto Sans",
    "Noto Sans Bengali",
    "Arial",
    "Impact",
    "Verdana",
    "DejaVu Serif",
    "Liberation Serif",
    "Liberation Mono",
]

_FONT_MAGIC_HEADERS = (
    b"\x00\x01\x00\x00",  # TrueType
    b"OTTO",              # OpenType CFF
    b"true",              # Apple TrueType
    b"ttcf",              # TrueType Collection
)


def get_fonts_dir() -> Path:
    d = settings.resolved_data_dir / "fonts"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _safe_font_filename(name: str) -> str:
    base = Path(name or "").name
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(base).stem).strip("._-") or "CustomFont"
    ext = Path(base).suffix.lower()
    if ext not in ALLOWED_FONT_EXTS:
        raise HTTPException(status_code=400, detail="Only .ttf and .otf font files are supported.")
    return f"{stem[:80]}{ext}"


def _family_label_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r"[-_]+", " ", stem).strip()
    return cleaned or stem


def list_available_fonts() -> list[dict[str, Any]]:
    """Return uploaded portable custom fonts (data/fonts/) followed by built-in safe fonts."""
    fonts_dir = get_fonts_dir()
    items: list[dict[str, Any]] = []
    seen_families: set[str] = set()

    for f in sorted(fonts_dir.iterdir(), key=lambda p: p.name.lower()):
        if not f.is_file() or f.suffix.lower() not in ALLOWED_FONT_EXTS:
            continue
        family = _family_label_from_filename(f.name)
        seen_families.add(family.lower())
        items.append(
            {
                "family": family,
                "filename": f.name,
                "source": "custom",
                "size": f.stat().st_size,
                "url": f"/api/subtitles/fonts/file/{f.name}",
            }
        )

    for fam in BUILTIN_FONT_FAMILIES:
        if fam.lower() in seen_families:
            continue
        items.append(
            {
                "family": fam,
                "filename": "",
                "source": "system",
                "size": 0,
                "url": "",
            }
        )
    return items


def save_uploaded_font(filename: str, content: bytes) -> dict[str, Any]:
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded font file is empty.")
    if len(content) > MAX_FONT_BYTES:
        raise HTTPException(status_code=400, detail="Font file exceeds 20 MB limit.")
    if len(content) < 4 or not any(content.startswith(m) for m in _FONT_MAGIC_HEADERS):
        raise HTTPException(status_code=400, detail="Invalid TrueType/OpenType font file header.")

    safe_name = _safe_font_filename(filename)
    dest = get_fonts_dir() / safe_name
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_bytes(content)
    tmp.replace(dest)
    resolve_font_file.cache_clear()
    return {
        "family": _family_label_from_filename(safe_name),
        "filename": safe_name,
        "source": "custom",
        "size": dest.stat().st_size,
        "url": f"/api/subtitles/fonts/file/{safe_name}",
    }


def resolve_custom_font_path(filename: str) -> Path:
    base = get_fonts_dir().resolve()
    clean = Path(filename or "").name
    if not clean or clean in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid font filename.")
    target = (base / clean).resolve()
    if target.parent != base or not target.is_file() or target.suffix.lower() not in ALLOWED_FONT_EXTS:
        raise HTTPException(status_code=404, detail="Custom font not found.")
    return target


def delete_custom_font(filename: str) -> dict[str, Any]:
    target = resolve_custom_font_path(filename)
    target.unlink()
    resolve_font_file.cache_clear()
    return {"deleted": True, "filename": target.name}


def stage_custom_fonts_into_dir(dest_fonts_dir: Path) -> bool:
    """Copy portable custom fonts into work_dir/fonts/ so FFmpeg fontsdir=fonts is OS/path-safe."""
    src_dir = get_fonts_dir()
    custom_files = [
        f for f in src_dir.iterdir()
        if f.is_file() and f.suffix.lower() in ALLOWED_FONT_EXTS
    ]
    if not custom_files:
        return False
    dest_fonts_dir.mkdir(parents=True, exist_ok=True)
    for f in custom_files:
        shutil.copy2(str(f), str(dest_fonts_dir / f.name))
    return True


def _os_font_search_dirs() -> list[Path]:
    dirs: list[Path] = []
    if os.name == "nt":
        win_dir = Path(os.environ.get("WINDIR", "C:\\Windows"))
        dirs.extend([win_dir / "Fonts", Path.home() / "AppData" / "Local" / "Microsoft" / "Windows" / "Fonts"])
    else:
        dirs.extend(
            [
                Path("/usr/share/fonts"),
                Path("/usr/local/share/fonts"),
                Path.home() / ".local" / "share" / "fonts",
                Path.home() / ".fonts",
            ]
        )
    return [d for d in dirs if d.is_dir()]


@lru_cache(maxsize=64)
def resolve_font_file(family_name: str, bold: bool = True, italic: bool = False) -> str | None:
    """Locate a concrete .ttf/.otf font file on disk for Pillow/RGBA rendering (custom -> fc-match -> OS scan)."""
    wanted = (family_name or "DejaVu Sans").strip()
    wanted_norm = re.sub(r"[^a-z0-9]+", "", wanted.lower())

    # 1. Check portable Fstudio data/fonts/ first
    fonts_dir = get_fonts_dir()
    custom_matches: list[Path] = []
    for f in sorted(fonts_dir.iterdir(), key=lambda p: p.name.lower()):
        if not f.is_file() or f.suffix.lower() not in ALLOWED_FONT_EXTS:
            continue
        f_norm = re.sub(r"[^a-z0-9]+", "", f.stem.lower())
        if wanted_norm and (wanted_norm in f_norm or f_norm in wanted_norm):
            custom_matches.append(f)
    if custom_matches:
        for f in custom_matches:
            low = f.stem.lower()
            if (not bold or "bold" in low or "black" in low) and (not italic or "italic" in low):
                return str(f)
        return str(custom_matches[0])

    # 2. Try Linux/macOS fc-match (fast & exact)
    fc_match = shutil.which("fc-match")
    if fc_match:
        style_bits = []
        if bold:
            style_bits.append("Bold")
        if italic:
            style_bits.append("Italic")
        pattern = f"{wanted}:style={' '.join(style_bits)}" if style_bits else wanted
        try:
            res = subprocess.run(
                [fc_match, "-f", "%{file}", pattern],
                capture_output=True,
                text=True,
                timeout=3,
            )
            candidate = Path(res.stdout.strip())
            if res.returncode == 0 and candidate.is_file() and candidate.suffix.lower() in ALLOWED_FONT_EXTS:
                return str(candidate)
        except Exception:
            pass

    # 3. Direct OS font directory fallback (Windows & minimal Linux)
    fallback_tokens = [wanted_norm, "dejavusansbold", "liberationsansbold", "arialbd", "notosansbold", "dejavusans"]
    for token in [t for t in fallback_tokens if t]:
        for root in _os_font_search_dirs():
            for ext in ("*.ttf", "*.otf"):
                for fp in root.rglob(ext):
                    stem_norm = re.sub(r"[^a-z0-9]+", "", fp.stem.lower())
                    if token in stem_norm:
                        return str(fp)
    return None
