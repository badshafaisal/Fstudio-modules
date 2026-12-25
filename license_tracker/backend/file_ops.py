"""Safe filesystem, hashing, upload, and media-scan helpers for License Tracker."""
import hashlib
from pathlib import Path
import re
from urllib.parse import unquote, urlparse
from fastapi import HTTPException, UploadFile
import requests
from backend.app.core.path_guard import safe_write_bytes, to_project_rel
from backend.app.shared.file_helpers import IMAGE_EXTS, VIDEO_EXTS
from .metadata_fetcher import USER_AGENT, WIKIMEDIA_USER_AGENT, validate_public_http_url
from .repository import ASSETS_SUBDIR, LICENSED_SUBDIR

MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB per image/proof upload
_UNSAFE_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')
MIME_TO_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/avif": ".avif",
    "image/svg+xml": ".svg",
}


def bytes_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(262144)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def sanitize_filename(raw_name: str, fallback_stem: str = "asset", fallback_ext: str = ".jpg") -> tuple[str, str]:
    cleaned = _UNSAFE_RE.sub("_", str(raw_name or "").strip())
    p = Path(cleaned)
    ext = p.suffix.lower() if p.suffix else fallback_ext
    stem = re.sub(r"\s+", "_", p.stem).strip("._- ") if p.stem else fallback_stem
    if not stem or stem in {".", ".."}:
        stem = fallback_stem
    return stem[:90], (ext if ext.startswith(".") else f".{ext}")


def unique_path(directory: Path, stem: str, ext: str) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    cand = directory / f"{stem}{ext}"
    idx = 1
    while cand.exists():
        cand = directory / f"{stem}_{idx}{ext}"
        idx += 1
    return cand


def next_proof_path(proof_dir: Path, ext: str = ".png") -> Path:
    proof_dir.mkdir(parents=True, exist_ok=True)
    idx = 1
    while True:
        cand = proof_dir / f"proof_{idx:02d}{ext}"
        if not cand.exists():
            return cand
        idx += 1


def read_upload_bytes(upload: UploadFile) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = upload.file.read(262144)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Uploaded file exceeds 50 MB limit.")
        chunks.append(chunk)
    if total == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    return b"".join(chunks)


def write_upload_atomic(upload: UploadFile, dest: Path) -> int:
    raw = read_upload_bytes(upload)
    safe_write_bytes(dest, raw)
    return len(raw)


def write_upload_with_hash(upload: UploadFile, dest: Path) -> tuple[bytes, str]:
    """Read uploaded file once into RAM, hash in memory, and write FUSE/rclone-safely to disk."""
    raw = read_upload_bytes(upload)
    safe_write_bytes(dest, raw)
    return raw, bytes_sha256(raw)


def scan_project_media_files(project_dir: Path, scope: str = "licensed_and_images") -> list[Path]:
    """Scan media files inside project while strictly excluding license_proof and trash."""
    results: list[Path] = []
    if scope == "licensed_only":
        roots = [project_dir / LICENSED_SUBDIR]
        allowed = IMAGE_EXTS | VIDEO_EXTS
    elif scope == "all_media":
        roots = [project_dir / "04_Images_and_Thumbnails", project_dir / "02_Videos"]
        allowed = IMAGE_EXTS | VIDEO_EXTS
    else:
        roots = [project_dir / "04_Images_and_Thumbnails"]
        allowed = IMAGE_EXTS

    for root in roots:
        if not root.is_dir():
            continue
        for path in sorted(root.rglob("*"), key=lambda p: p.as_posix().lower()):
            if not path.is_file():
                continue
            rel_parts = path.relative_to(project_dir).parts
            if any(part.startswith(".") or part == "license_proof" or part == ".fstudio_trash" for part in rel_parts):
                continue
            if path.suffix.lower() in allowed:
                results.append(path)
    return results


def copy_working_asset(
    project_dir: Path,
    base: Path,
    src_licensed: Path,
    sha: str,
    raw_bytes: bytes | None = None,
) -> str:
    """Place a working video-editing copy in 04_Images_and_Thumbnails/Assets/ without FUSE re-reads or chmod."""
    assets_dir = (project_dir / ASSETS_SUBDIR).resolve()
    if project_dir not in assets_dir.parents:
        return ""
    assets_dir.mkdir(parents=True, exist_ok=True)

    target_size = len(raw_bytes) if raw_bytes is not None else src_licensed.stat().st_size
    try:
        for existing in assets_dir.iterdir():
            try:
                if existing.is_file() and existing.stat().st_size == target_size:
                    if file_sha256(existing) == sha:
                        return to_project_rel(existing)
            except OSError:
                continue
    except OSError:
        pass

    dest = unique_path(assets_dir, src_licensed.stem, src_licensed.suffix.lower())
    data = raw_bytes if raw_bytes is not None else src_licensed.read_bytes()
    safe_write_bytes(dest, data)
    return to_project_rel(dest)


def download_remote_image(
    image_download_url: str,
    lic_dir: Path,
    file_name: str = "",
    source_page_url: str = "",
) -> tuple[Path, bytes, str]:
    """Download a remote image into RAM, hash in memory, and write FUSE/rclone-safely to disk."""
    raw_dl = image_download_url.strip()
    if raw_dl.startswith("//"):
        raw_dl = f"https:{raw_dl}"
    dl_url = validate_public_http_url(raw_dl)
    host_dl = (urlparse(dl_url).hostname or "").lower()
    req_headers = {
        "User-Agent": WIKIMEDIA_USER_AGENT if "wikimedia.org" in host_dl else USER_AGENT,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    if source_page_url.strip().startswith(("http://", "https://")):
        req_headers["Referer"] = source_page_url.strip()
    try:
        resp = requests.get(dl_url, headers=req_headers, timeout=25, stream=True)
        resp.raise_for_status()
        ct = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
        if ct.startswith("text/html") or ct.startswith("application/json"):
            raise HTTPException(
                status_code=400,
                detail="That website blocked direct server download (returned webpage instead of image). Right-click the image → 'Copy image' and paste/drop it into Box 2.",
            )
        ext_guess = MIME_TO_EXT.get(ct, Path(unquote(urlparse(dl_url).path)).suffix.lower() or ".jpg")
        raw_hint = file_name or Path(unquote(urlparse(dl_url).path)).name or "licensed_image.jpg"
        stem, ext = sanitize_filename(raw_hint, fallback_stem="licensed_image", fallback_ext=ext_guess)
        dest_img = unique_path(lic_dir, stem, ext)
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=262144):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail="Remote image exceeds 50 MB limit.")
            chunks.append(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="Downloaded image was empty.")
        raw = b"".join(chunks)
        safe_write_bytes(dest_img, raw)
        return dest_img, raw, bytes_sha256(raw)
    except HTTPException:
        raise
    except OSError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not write image to storage folder ({exc}). Check Google Drive / rclone mount status.",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not download image from URL ({exc}). Right-click the image → 'Copy image' and paste into Box 2 instead.",
        ) from exc
