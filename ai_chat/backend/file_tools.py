import mimetypes
from pathlib import Path
import shutil
import subprocess
import time
from typing import Callable
from fastapi import HTTPException
from backend.app.core.config import settings
from backend.app.core.path_guard import get_projects_root, resolve_safe_path
from backend.app.shared.ffmpeg_client import (
    get_portable_env,
    probe_duration_seconds,
    probe_media_info,
    remap_preview_cache,
    resolve_ffmpeg_exe,
)
from backend.app.shared.file_helpers import (
    IMAGE_EXTS,
    SUBTITLE_EXTS,
    TEXT_EXTS,
    VIDEO_EXTS,
    detect_media_kind,
    sanitize_stem,
    unique_dest_path,
)

EDITABLE_TEXT_EXTS = TEXT_EXTS | SUBTITLE_EXTS | {".py", ".js", ".ts", ".html", ".css", ".yaml", ".yml"}
MAX_TEXT_READ_BYTES = 24_000
MAX_IMAGE_INLINE_BYTES = 4 * 1024 * 1024


def _compact_size(n: int) -> str:
    if n < 1024:
        return f"{n}B"
    if n < 1024 * 1024:
        return f"{n / 1024:.0f}KB"
    return f"{n / (1024 * 1024):.1f}MB"


class ProjectAgentSandbox:
    """
    Strictly jailed file, media-analysis, and image-generation toolbox confined
    exclusively to the currently opened project folder (`projects/<project_path>/`).
    """

    def __init__(
        self,
        project_rel_path: str,
        *,
        vision_analyzer: Callable[[list[tuple[bytes, str]], str], str] | None = None,
        image_generator: Callable[[str, str], tuple[bytes, str, str]] | None = None,
    ) -> None:
        self.projects_root = get_projects_root()
        clean_proj = (project_rel_path or "").strip().strip("/\\")
        if not clean_proj:
            raise HTTPException(status_code=400, detail="An active project is required for Agent Mode.")
        resolved_proj = resolve_safe_path(clean_proj, allow_root=False)
        if not resolved_proj.is_dir():
            raise HTTPException(status_code=404, detail=f"Project folder '{clean_proj}' not found.")
        self.project_dir = resolved_proj
        self.project_rel = resolved_proj.relative_to(self.projects_root).as_posix()
        self.vision_analyzer = vision_analyzer
        self.image_generator = image_generator

    def resolve_in_project(self, rel_path: str = "", *, allow_project_root: bool = False) -> Path:
        """
        Resolve either a project-relative path (e.g. '01_Scripts_and_Prompts/script.md')
        or a projects-root-relative path starting with '<project_rel>/' strictly inside self.project_dir.
        """
        cleaned = (rel_path or "").replace("\\", "/").strip().strip("/")
        if cleaned == self.project_rel:
            cleaned = ""
        elif cleaned.startswith(f"{self.project_rel}/"):
            cleaned = cleaned[len(self.project_rel) + 1 :]

        if not cleaned:
            if allow_project_root:
                return self.project_dir
            raise ValueError("Path inside project cannot be empty.")

        candidate = (self.project_dir / cleaned).resolve()
        if candidate == self.project_dir:
            if allow_project_root:
                return self.project_dir
            raise ValueError("Operation on project root folder is not allowed.")
        if self.project_dir not in candidate.parents:
            raise ValueError("Access outside the active project folder is strictly blocked.")
        return candidate

    def to_projects_rel(self, path: Path) -> str:
        return path.resolve().relative_to(self.projects_root).as_posix()

    def to_local_rel(self, path: Path) -> str:
        resolved = path.resolve()
        if resolved == self.project_dir:
            return ""
        return resolved.relative_to(self.project_dir).as_posix()

    # ----- Tool 1: Inspect Full Project Folder Tree -----
    def list_project_tree(self, subpath: str = "") -> dict:
        target = self.resolve_in_project(subpath, allow_project_root=True)
        if not target.is_dir():
            raise ValueError(f"Folder not found: {subpath or self.project_rel}")

        folders: list[str] = []
        file_lines: list[str] = []
        counts_by_kind: dict[str, int] = {}

        def walk(curr: Path, depth: int = 0) -> None:
            if depth > 5 or len(file_lines) >= 120:
                return
            try:
                entries = sorted(curr.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
            except OSError:
                return
            for entry in entries:
                if entry.name.startswith("."):
                    continue
                local_rel = self.to_local_rel(entry)
                if entry.is_dir():
                    folders.append(local_rel)
                    walk(entry, depth + 1)
                elif entry.is_file():
                    kind = detect_media_kind(entry)
                    counts_by_kind[kind] = counts_by_kind.get(kind, 0) + 1
                    try:
                        size = entry.stat().st_size
                    except OSError:
                        size = 0
                    file_lines.append(f"{local_rel} ({kind}, {_compact_size(size)})")

        walk(target)
        return {
            "project": self.project_rel,
            "folders": folders,
            "files_compact": "\n".join(file_lines),
            "counts": counts_by_kind,
            "total_folders": len(folders),
            "total_files": len(file_lines),
        }

    # ----- Tool 2: Read Script / Subtitle / Text File -----
    def read_text_file(self, rel_path: str) -> dict:
        target = self.resolve_in_project(rel_path, allow_project_root=False)
        if not target.is_file():
            raise ValueError(f"File not found: {rel_path}")
        if target.suffix.lower() not in EDITABLE_TEXT_EXTS and detect_media_kind(target) not in {"text", "subtitle"}:
            raise ValueError(f"'{target.name}' is not a text/script/subtitle file.")
        raw = target.read_bytes()
        truncated = len(raw) > MAX_TEXT_READ_BYTES
        text = raw[:MAX_TEXT_READ_BYTES].decode("utf-8", errors="replace")
        return {
            "path": self.to_local_rel(target),
            "project_path": self.to_projects_rel(target),
            "name": target.name,
            "kind": detect_media_kind(target),
            "chars": len(text),
            "truncated": truncated,
            "content": text,
        }

    # ----- Tool 3: Create or Update Script / Text File -----
    def write_text_file(self, rel_path: str, content: str) -> dict:
        target = self.resolve_in_project(rel_path, allow_project_root=False)
        if target.is_dir():
            raise ValueError("Target path is a folder, not a file.")
        ext = target.suffix.lower()
        if not ext:
            target = target.with_suffix(".md")
            ext = ".md"
        if ext not in EDITABLE_TEXT_EXTS:
            raise ValueError(
                f"Cannot write binary/unsupported extension '{ext}'. Use .md, .txt, .srt, .ass, .json, etc."
            )
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_text(content or "", encoding="utf-8")
        tmp.replace(target)
        return {
            "saved": True,
            "path": self.to_local_rel(target),
            "project_path": self.to_projects_rel(target),
            "name": target.name,
            "kind": detect_media_kind(target),
            "chars": len(content or ""),
        }

    # ----- Tool 4: Create New Folder / Subfolder -----
    def create_folder(self, rel_path: str) -> dict:
        target = self.resolve_in_project(rel_path, allow_project_root=False)
        if target.is_file():
            raise ValueError(f"A file already exists at '{rel_path}'.")
        existed = target.is_dir()
        target.mkdir(parents=True, exist_ok=True)
        return {
            "created": not existed,
            "already_existed": existed,
            "path": self.to_local_rel(target),
            "project_path": self.to_projects_rel(target),
            "name": target.name,
        }

    # ----- Tool 5: Rename File or Folder -----
    def rename_item(self, old_rel_path: str, new_name: str) -> dict:
        source = self.resolve_in_project(old_rel_path, allow_project_root=False)
        if not source.exists():
            raise ValueError(f"Item not found: {old_rel_path}")
        cleaned_name = (new_name or "").strip()
        if not cleaned_name or "/" in cleaned_name or "\\" in cleaned_name or cleaned_name in {".", ".."}:
            raise ValueError("Invalid new name (provide a single filename or folder name without slashes).")

        dest = (source.parent / cleaned_name).resolve()
        if self.project_dir not in dest.parents:
            raise ValueError("Rename destination escapes the active project.")
        if dest.exists():
            raise ValueError(f"An item named '{cleaned_name}' already exists in this folder.")

        old_proj_rel = self.to_projects_rel(source)
        source.rename(dest)
        new_proj_rel = self.to_projects_rel(dest)
        if dest.is_file():
            remap_preview_cache(old_proj_rel, new_proj_rel)

        return {
            "renamed": True,
            "old_path": self.to_local_rel(source),
            "path": self.to_local_rel(dest),
            "project_path": new_proj_rel,
            "name": dest.name,
            "kind": "folder" if dest.is_dir() else detect_media_kind(dest),
        }

    # ----- Tool 6: Move File or Folder Inside Active Project -----
    def move_item(self, source_rel_path: str, target_folder_rel_path: str) -> dict:
        source = self.resolve_in_project(source_rel_path, allow_project_root=False)
        if not source.exists():
            raise ValueError(f"Source item not found: {source_rel_path}")
        dest_dir = self.resolve_in_project(target_folder_rel_path, allow_project_root=True)
        dest_dir.mkdir(parents=True, exist_ok=True)
        if not dest_dir.is_dir():
            raise ValueError("Target destination is not a folder.")
        if source.is_dir() and (dest_dir == source or source in dest_dir.parents):
            raise ValueError("Cannot move a folder into itself or one of its subfolders.")

        dest = (dest_dir / source.name).resolve()
        if dest == source:
            return {
                "moved": False,
                "path": self.to_local_rel(source),
                "project_path": self.to_projects_rel(source),
                "name": source.name,
                "kind": "folder" if source.is_dir() else detect_media_kind(source),
            }
        if dest.exists():
            if source.is_file():
                dest = unique_dest_path(dest_dir, source.stem, source.suffix)
            else:
                raise ValueError(f"Folder '{source.name}' already exists inside '{target_folder_rel_path}'.")

        old_proj_rel = self.to_projects_rel(source)
        shutil.move(str(source), str(dest))
        new_proj_rel = self.to_projects_rel(dest)
        if dest.is_file():
            remap_preview_cache(old_proj_rel, new_proj_rel)

        return {
            "moved": True,
            "path": self.to_local_rel(dest),
            "project_path": new_proj_rel,
            "name": dest.name,
            "kind": "folder" if dest.is_dir() else detect_media_kind(dest),
        }

    # ----- Helper: Prepare Safe Image Bytes -----
    def _load_image_part(self, img_path: Path) -> tuple[bytes, str]:
        mime, _ = mimetypes.guess_type(str(img_path))
        mime = mime or "image/jpeg"
        raw = img_path.read_bytes()
        if len(raw) <= MAX_IMAGE_INLINE_BYTES and mime in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
            return raw, mime

        # Downscale oversized / non-standard image cleanly via portable FFmpeg into cache/tmp
        tmp_dir = settings.resolved_cache_dir / "tmp" / f"ai_img_{int(time.time() * 1000)}"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        out_jpg = tmp_dir / "scaled.jpg"
        try:
            ffmpeg_exe = resolve_ffmpeg_exe()
            subprocess.run(
                [
                    ffmpeg_exe,
                    "-y",
                    "-i",
                    str(img_path),
                    "-vf",
                    "scale='min(1280,iw)':-2",
                    "-q:v",
                    "3",
                    "-loglevel",
                    "error",
                    str(out_jpg),
                ],
                env=get_portable_env(),
                check=True,
                timeout=20,
            )
            return out_jpg.read_bytes(), "image/jpeg"
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    # ----- Helper: Extract Evenly-Spaced Video Keyframes via Portable FFmpeg -----
    def extract_video_keyframes(self, video_path: Path, frame_count: int = 4) -> tuple[dict, list[tuple[bytes, str]]]:
        info = probe_media_info(video_path)
        duration = float(info.get("duration") or 0.0) or probe_duration_seconds(video_path)
        n_frames = max(2, min(8, int(frame_count or 4)))

        tmp_dir = settings.resolved_cache_dir / "tmp" / f"ai_vid_{int(time.time() * 1000)}"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        frames: list[tuple[bytes, str]] = []
        try:
            ffmpeg_exe = resolve_ffmpeg_exe()
            env = get_portable_env()

            if duration > 0.5:
                step = duration / (n_frames + 1)
                timestamps = [round(step * (i + 1), 2) for i in range(n_frames)]
            else:
                timestamps = [0.0]

            for idx, ts in enumerate(timestamps):
                out_jpg = tmp_dir / f"frame_{idx:02d}.jpg"
                res = subprocess.run(
                    [
                        ffmpeg_exe,
                        "-y",
                        "-ss",
                        f"{ts:.2f}",
                        "-i",
                        str(video_path),
                        "-frames:v",
                        "1",
                        "-vf",
                        "scale='min(512,iw)':-2",
                        "-q:v",
                        "5",
                        "-loglevel",
                        "error",
                        str(out_jpg),
                    ],
                    env=env,
                    capture_output=True,
                    timeout=20,
                )
                if res.returncode == 0 and out_jpg.is_file() and out_jpg.stat().st_size > 0:
                    frames.append((out_jpg.read_bytes(), "image/jpeg"))

            return info, frames
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    # ----- Tool 7: Multimodal Image Analysis -----
    def analyze_image(self, rel_path: str, question: str = "") -> dict:
        target = self.resolve_in_project(rel_path, allow_project_root=False)
        if not target.is_file() or target.suffix.lower() not in IMAGE_EXTS:
            raise ValueError(f"Image file not found: {rel_path}")
        if self.vision_analyzer is None:
            raise ValueError("Vision analyzer is unavailable.")

        img_bytes, mime = self._load_image_part(target)
        prompt = (
            question.strip()
            if question and question.strip()
            else (
                "Analyze this project image concisely for video production: describe the subject, "
                "composition, lighting, mood, visual quality, and any suggestions for thumbnail or video usage."
            )
        )
        analysis = self.vision_analyzer([(img_bytes, mime)], f"Image file: {target.name}\n\n{prompt}")
        return {
            "path": self.to_local_rel(target),
            "project_path": self.to_projects_rel(target),
            "name": target.name,
            "kind": "image",
            "analysis": analysis,
        }

    # ----- Tool 8: Multimodal Video Analysis (FFmpeg Keyframe Storyboard + Metadata) -----
    def analyze_video(self, rel_path: str, question: str = "", frame_count: int = 4) -> dict:
        target = self.resolve_in_project(rel_path, allow_project_root=False)
        if not target.is_file() or target.suffix.lower() not in VIDEO_EXTS:
            raise ValueError(f"Video file not found: {rel_path}")
        if self.vision_analyzer is None:
            raise ValueError("Vision analyzer is unavailable.")

        info, frames = self.extract_video_keyframes(target, frame_count=frame_count)
        if not frames:
            raise ValueError(f"Could not extract preview frames from '{target.name}'.")

        meta_summary = (
            f"Video: {target.name} | Duration: {info.get('duration') or 0:.1f}s | "
            f"Resolution: {info.get('width') or '?'}x{info.get('height') or '?'} | "
            f"FPS: {info.get('fps') or '?'} | Codec: {info.get('video_codec') or '?'} | "
            f"Sampled {len(frames)} chronological keyframes across the clip."
        )
        user_q = (
            question.strip()
            if question and question.strip()
            else (
                "Analyze this video based on the chronological keyframes: summarize the scenes/story, "
                "visual quality, pacing, framing, and suggest editing or hook improvements."
            )
        )
        analysis = self.vision_analyzer(frames, f"{meta_summary}\n\n{user_q}")
        return {
            "path": self.to_local_rel(target),
            "project_path": self.to_projects_rel(target),
            "name": target.name,
            "kind": "video",
            "metadata": info,
            "frames_analyzed": len(frames),
            "analysis": analysis,
        }

    # ----- Tool 9: Generate New Image via Gemini & Save into Project -----
    def generate_image(
        self,
        prompt: str,
        filename: str = "",
        target_subfolder: str = "04_Images_and_Thumbnails/Assets",
        aspect_ratio: str = "16:9",
    ) -> dict:
        clean_prompt = (prompt or "").strip()
        if not clean_prompt:
            raise ValueError("Image generation prompt cannot be empty.")
        if self.image_generator is None:
            raise ValueError("Image generator is unavailable.")

        allowed_ratios = {"16:9", "9:16", "1:1", "4:3", "3:4"}
        ratio = aspect_ratio.strip() if aspect_ratio and aspect_ratio.strip() in allowed_ratios else "16:9"

        img_bytes, mime, used_model = self.image_generator(clean_prompt, ratio)
        ext = ".jpg" if "jpeg" in mime.lower() or "jpg" in mime.lower() else ".webp" if "webp" in mime.lower() else ".png"

        dest_dir = self.resolve_in_project(
            target_subfolder or "04_Images_and_Thumbnails/Assets",
            allow_project_root=True,
        )
        dest_dir.mkdir(parents=True, exist_ok=True)

        stem_source = filename.strip() if filename and filename.strip() else "_".join(clean_prompt.split()[:4])
        dest_file = unique_dest_path(dest_dir, sanitize_stem(stem_source, fallback="ai_image"), ext)
        dest_file.write_bytes(img_bytes)

        return {
            "generated": True,
            "model": used_model,
            "aspect_ratio": ratio,
            "path": self.to_local_rel(dest_file),
            "project_path": self.to_projects_rel(dest_file),
            "name": dest_file.name,
            "kind": "image",
            "size_bytes": len(img_bytes),
        }
