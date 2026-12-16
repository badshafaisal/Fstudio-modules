import base64
import hashlib
import re
import threading
import time
from typing import Any
from fastapi import HTTPException
from google import genai
from google.genai import types
from backend.app.shared.file_helpers import IMAGE_EXTS, VIDEO_EXTS, detect_media_kind
from ..file_tools import ProjectAgentSandbox
from .base import AiChatProvider

MAX_TOOL_HOPS = 4
MAX_HISTORY_TURNS = 6
MAX_HISTORY_CHARS = 6000
_MODEL_CACHE_TTL_SEC = 300.0
_MODEL_CACHE_LOCK = threading.Lock()
_MODEL_CACHE: dict[str, tuple[float, list[dict], list[dict]]] = {}
_UNAVAILABLE_MODELS: set[str] = set()

_EXCLUDED_CHAT_TOKENS = (
    "embedding",
    "aqa",
    "tts",
    "audio",
    "live",
    "veo",
    "lyria",
    "robotics",
    "computer-use",
    "image",
    "bisociate",
    "gemma",
    "learnlm",
    "gemini-1.",
    "gemini-2.0",
)


def mark_model_unavailable(model_id: str) -> None:
    clean = (model_id or "").strip().removeprefix("models/")
    if not clean:
        return
    with _MODEL_CACHE_LOCK:
        _UNAVAILABLE_MODELS.add(clean)
        _MODEL_CACHE.clear()


def _extract_recommended_model(error_msg: str, failed_model: str) -> str:
    """Extract Google's suggested replacement model (e.g. 'use models/gemini-4-carbon')."""
    for pat in (
        r"use\s+models/([a-zA-Z0-9._-]+)",
        r"switch\s+to\s+models/([a-zA-Z0-9._-]+)",
        r"try\s+models/([a-zA-Z0-9._-]+)",
    ):
        m = re.search(pat, error_msg, re.IGNORECASE)
        if m:
            cand = m.group(1).strip().rstrip(".,;:")
            if cand and cand != failed_model:
                return cand
    return ""


def _model_sort_key(model_id: str) -> tuple:
    low = model_id.lower()
    m = re.search(r"gemini-(\d+)(?:\.(\d+))?", low)
    major = int(m.group(1)) if m else 0
    minor = int(m.group(2)) if (m and m.group(2)) else 0
    is_flash = 1 if ("flash" in low and "lite" not in low) else 0
    is_pro = 1 if "pro" in low else 0
    is_carbon = 1 if "carbon" in low else 0
    is_stable = 0 if any(tag in low for tag in ("exp", "preview", "thinking", "argon")) else 1
    return (-major, -minor, -is_stable, -is_flash, -is_carbon, -is_pro, low)


def discover_gemini_models(api_key: str, *, force_refresh: bool = False) -> tuple[list[dict], list[dict]]:
    """Fetch currently active chat & image models directly from the user's Gemini API key."""
    cleaned = (api_key or "").strip()
    if not cleaned:
        return [], []

    cache_key = hashlib.sha1(cleaned.encode("utf-8")).hexdigest()[:16]
    now = time.time()
    if not force_refresh:
        with _MODEL_CACHE_LOCK:
            cached = _MODEL_CACHE.get(cache_key)
            if cached and (now - cached[0]) < _MODEL_CACHE_TTL_SEC:
                return list(cached[1]), list(cached[2])

    try:
        client = genai.Client(api_key=cleaned)
        chat_models: list[dict] = []
        image_models: list[dict] = []
        seen_chat: set[str] = set()
        seen_img: set[str] = set()

        for m in client.models.list():
            raw_name = str(getattr(m, "name", "") or "")
            mid = raw_name.removeprefix("models/").strip()
            if not mid:
                continue
            low = mid.lower()
            if mid in _UNAVAILABLE_MODELS:
                continue
            display = str(getattr(m, "display_name", "") or mid).strip()
            desc_low = str(getattr(m, "description", "") or "").lower()
            if any(
                flag in desc_low
                for flag in ("deprecated", "discontinued", "no longer available", "legacy")
            ):
                continue
            actions = {str(a) for a in (getattr(m, "supported_actions", None) or [])}

            if (low.startswith("imagen") or ("image" in low and low.startswith("gemini-"))) and "embedding" not in low:
                if mid not in seen_img:
                    seen_img.add(mid)
                    image_models.append({"id": mid, "label": f"{display} ({mid})" if display != mid else mid})
                continue

            if not low.startswith("gemini-"):
                continue
            if any(tok in low for tok in _EXCLUDED_CHAT_TOKENS):
                continue
            if actions and "generateContent" not in actions:
                continue
            if mid not in seen_chat:
                seen_chat.add(mid)
                chat_models.append({"id": mid, "label": display if mid in display.lower() else f"{display} ({mid})"})

        chat_models.sort(key=lambda item: _model_sort_key(item["id"]))
        image_models.sort(key=lambda item: (0 if "gemini" in item["id"].lower() else 1, _model_sort_key(item["id"])))

        with _MODEL_CACHE_LOCK:
            _MODEL_CACHE[cache_key] = (now, chat_models, image_models)
        return chat_models, image_models
    except Exception:
        return [], []


def _build_system_instruction(project_name: str, agent_mode: bool, low_token_mode: bool = True) -> str:
    base = (
        f"You are Fstudio AI Assistant inside project '{project_name}'. "
        "Match the user's language (English, Bengali, or Banglish) and keep answers concise. "
    )
    if not agent_mode:
        return (
            base
            + "Agent Mode is currently OFF (Chat-only mode). If the user asks to read/write/rename project files, "
            "create folders, analyze local videos/images, or generate & save images, briefly remind them to click "
            "the 'Agent' toggle ON at the top of the Gemini AI panel so you can run those tools directly."
        )

    budget_rule = (
        "CRITICAL TOKEN BUDGET: Minimize tool calls! Never read every file or call analyze_video/analyze_image "
        "unless the user explicitly asks about that specific file. For a project overview, call list_project_tree ONCE "
        "and summarize directly from folder/file names. Read a script only when asked to review or edit it. "
        if low_token_mode
        else ""
    )
    return base + budget_rule + (
        "Tools are jailed to this project: list_project_tree, read_text_file, write_text_file, "
        "create_folder, rename_item, move_item, analyze_image, analyze_video, generate_image. "
        "Save new scripts in '01_Scripts_and_Prompts/' and generated images in '04_Images_and_Thumbnails/Assets/'."
    )


def _agent_tool_declarations() -> list[types.FunctionDeclaration]:
    return [
        types.FunctionDeclaration(
            name="list_project_tree",
            description="List all folders, subfolders, and files (scripts, subtitles, videos, audio, images) inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "subpath": {
                        "type": "string",
                        "description": "Optional relative subfolder inside the active project (empty string lists entire project).",
                    }
                },
            },
        ),
        types.FunctionDeclaration(
            name="read_text_file",
            description="Read the UTF-8 contents of a script, prompt, subtitle (.srt/.ass), or text file inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Path to the file relative to the active project (e.g. '01_Scripts_and_Prompts/script.md').",
                    }
                },
                "required": ["rel_path"],
            },
        ),
        types.FunctionDeclaration(
            name="write_text_file",
            description="Create a new script/text file or update/fix an existing one inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Target relative path inside active project (e.g. '01_Scripts_and_Prompts/new_script.md').",
                    },
                    "content": {
                        "type": "string",
                        "description": "Full text content to write to the file.",
                    },
                },
                "required": ["rel_path", "content"],
            },
        ),
        types.FunctionDeclaration(
            name="create_folder",
            description="Create a new folder or nested subfolder inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Relative folder path inside active project (e.g. '02_Videos/Hooks').",
                    }
                },
                "required": ["rel_path"],
            },
        ),
        types.FunctionDeclaration(
            name="rename_item",
            description="Rename a file or folder inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "old_rel_path": {
                        "type": "string",
                        "description": "Current relative path of the file or folder inside the active project.",
                    },
                    "new_name": {
                        "type": "string",
                        "description": "New filename or folder name only (no slashes).",
                    },
                },
                "required": ["old_rel_path", "new_name"],
            },
        ),
        types.FunctionDeclaration(
            name="move_item",
            description="Move a file or folder into another folder inside the active project.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "source_rel_path": {
                        "type": "string",
                        "description": "Current relative path of the file or folder to move.",
                    },
                    "target_folder_rel_path": {
                        "type": "string",
                        "description": "Destination folder path inside the active project (empty string for project root).",
                    },
                },
                "required": ["source_rel_path", "target_folder_rel_path"],
            },
        ),
        types.FunctionDeclaration(
            name="analyze_image",
            description="Visually analyze an image or thumbnail file inside the active project using Gemini multimodal vision.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Relative path of the image inside the active project.",
                    },
                    "question": {
                        "type": "string",
                        "description": "Optional specific question or review focus for the image.",
                    },
                },
                "required": ["rel_path"],
            },
        ),
        types.FunctionDeclaration(
            name="analyze_video",
            description="Visually analyze a video clip (.mov, .mp4, .mkv, .webm) inside the active project by sampling chronological keyframes and metadata.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Relative path of the video inside the active project.",
                    },
                    "question": {
                        "type": "string",
                        "description": "Optional specific analysis question (e.g. pacing, scenes, hook review, b-roll suggestions).",
                    },
                    "frame_count": {
                        "type": "integer",
                        "description": "Number of keyframes to sample (default 8, max 12).",
                    },
                },
                "required": ["rel_path"],
            },
        ),
        types.FunctionDeclaration(
            name="generate_image",
            description="Generate a new image or thumbnail with Gemini and save it directly into the active project's Images folder.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "prompt": {
                        "type": "string",
                        "description": "Detailed visual image generation prompt.",
                    },
                    "filename": {
                        "type": "string",
                        "description": "Optional clean filename stem without extension (e.g. 'ancient_rome_thumb').",
                    },
                    "target_subfolder": {
                        "type": "string",
                        "description": "Target folder inside active project (default '04_Images_and_Thumbnails/Assets').",
                    },
                    "aspect_ratio": {
                        "type": "string",
                        "description": "Aspect ratio: '16:9', '9:16', '1:1', '4:3', or '3:4'.",
                    },
                },
                "required": ["prompt"],
            },
        ),
    ]


def _extract_response_text(resp: Any) -> str:
    try:
        if getattr(resp, "text", None):
            return str(resp.text).strip()
    except Exception:
        pass
    parts_txt: list[str] = []
    for cand in getattr(resp, "candidates", None) or []:
        content = getattr(cand, "content", None)
        for p in getattr(content, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                parts_txt.append(str(t))
    return "\n".join(parts_txt).strip()


def _extract_function_calls(resp: Any) -> list[Any]:
    calls = getattr(resp, "function_calls", None)
    if calls:
        return list(calls)
    out: list[Any] = []
    for cand in getattr(resp, "candidates", None) or []:
        content = getattr(cand, "content", None)
        for p in getattr(content, "parts", None) or []:
            fc = getattr(p, "function_call", None)
            if fc is not None:
                out.append(fc)
    return out


def _format_api_error(exc: Exception) -> HTTPException:
    msg = str(exc)
    low = msg.lower()
    if "api_key_invalid" in low or "api key not valid" in low or "401" in low or "permission_denied" in low:
        return HTTPException(status_code=401, detail=f"Gemini API key rejected: {msg}")
    if "resource_exhausted" in low or "429" in low or "quota" in low:
        return HTTPException(status_code=429, detail=f"Gemini rate limit / quota exceeded: {msg}")
    return HTTPException(status_code=502, detail=f"Gemini API error: {msg}")


class GeminiProvider(AiChatProvider):
    """Official google-genai provider supporting multimodal analysis, tool calling, and image generation."""

    def _build_vision_analyzer(self, client: genai.Client, model: str):
        def _analyze(media_parts: list[tuple[bytes, str]], prompt: str) -> str:
            parts: list[Any] = [types.Part.from_text(text=prompt)]
            for raw_bytes, mime in media_parts:
                parts.append(types.Part.from_bytes(data=raw_bytes, mime_type=mime))
            resp = client.models.generate_content(model=model, contents=parts)
            return _extract_response_text(resp) or "No visual details returned."

        return _analyze

    @staticmethod
    def _accumulate_usage(resp: Any, totals: dict[str, int]) -> None:
        totals["api_calls"] += 1
        um = getattr(resp, "usage_metadata", None)
        if not um:
            return
        totals["prompt_tokens"] += int(getattr(um, "prompt_token_count", 0) or 0)
        totals["output_tokens"] += int(getattr(um, "candidates_token_count", 0) or 0)
        totals["thought_tokens"] += int(getattr(um, "thoughts_token_count", 0) or 0)
        totals["total_tokens"] += int(getattr(um, "total_token_count", 0) or 0)

    def _build_image_generator(self, client: genai.Client, preferred_model: str, api_key: str):
        def _generate(prompt: str, aspect_ratio: str) -> tuple[bytes, str, str]:
            errors: list[str] = []
            _, live_img_models = discover_gemini_models(api_key)
            candidates: list[str] = []
            for m in (
                preferred_model,
                *(item["id"] for item in live_img_models),
                "gemini-2.5-flash-image",
                "imagen-3.0-generate-002",
            ):
                if m and m not in candidates:
                    candidates.append(m)

            for model_id in candidates:
                try:
                    if model_id.startswith("imagen"):
                        resp = client.models.generate_images(
                            model=model_id,
                            prompt=prompt,
                            config=types.GenerateImagesConfig(
                                number_of_images=1,
                                aspect_ratio=aspect_ratio,
                            ),
                        )
                        gen_list = getattr(resp, "generated_images", None) or []
                        if gen_list and getattr(gen_list[0], "image", None):
                            raw = gen_list[0].image.image_bytes
                            if isinstance(raw, str):
                                raw = base64.b64decode(raw)
                            if raw:
                                return bytes(raw), "image/png", model_id
                    else:
                        cfg_kwargs: dict[str, Any] = {"response_modalities": ["TEXT", "IMAGE"]}
                        if "2.0" not in model_id:
                            cfg_kwargs["image_config"] = types.ImageConfig(aspect_ratio=aspect_ratio)
                        resp = client.models.generate_content(
                            model=model_id,
                            contents=prompt,
                            config=types.GenerateContentConfig(**cfg_kwargs),
                        )
                        for cand in getattr(resp, "candidates", None) or []:
                            content = getattr(cand, "content", None)
                            for part in getattr(content, "parts", None) or []:
                                inline = getattr(part, "inline_data", None)
                                if inline and getattr(inline, "data", None):
                                    raw = inline.data
                                    if isinstance(raw, str):
                                        raw = base64.b64decode(raw)
                                    mime = getattr(inline, "mime_type", None) or "image/png"
                                    return bytes(raw), str(mime), model_id
                except Exception as exc:
                    errors.append(f"{model_id}: {exc}")
                    continue

            raise RuntimeError(
                "Gemini image generation failed across available models. "
                + (" | ".join(errors[:2]) if errors else "Check API key billing/quota.")
            )

        return _generate

    def _build_user_parts(
        self,
        user_message: str,
        attachments: list[str],
        sandbox: ProjectAgentSandbox,
    ) -> list[types.Part]:
        parts: list[types.Part] = []
        text_notes: list[str] = []

        for rel in attachments[:4]:
            try:
                target = sandbox.resolve_in_project(rel, allow_project_root=False)
                if not target.is_file():
                    continue
                ext = target.suffix.lower()
                kind = detect_media_kind(target)
                local_rel = sandbox.to_local_rel(target)

                if ext in IMAGE_EXTS:
                    img_bytes, mime = sandbox._load_image_part(target)
                    text_notes.append(f"[Attached Image: {local_rel}]")
                    parts.append(types.Part.from_bytes(data=img_bytes, mime_type=mime))
                elif ext in VIDEO_EXTS:
                    info, frames = sandbox.extract_video_keyframes(target, frame_count=4)
                    text_notes.append(
                        f"[Attached Video: {local_rel} | {info.get('duration') or 0:.1f}s | "
                        f"{info.get('width') or '?'}x{info.get('height') or '?'} | {len(frames)} keyframes]"
                    )
                    for fb, fmime in frames:
                        parts.append(types.Part.from_bytes(data=fb, mime_type=fmime))
                elif kind in {"text", "subtitle"}:
                    doc = sandbox.read_text_file(local_rel)
                    text_notes.append(
                        f"[Attached File: {doc['path']}]\n```\n{doc['content']}\n```"
                    )
                else:
                    text_notes.append(f"[Attached Media Reference: {local_rel} ({kind})]")
            except Exception as exc:
                text_notes.append(f"[Could not read attachment '{rel}': {exc}]")

        combined_text = "\n\n".join([*text_notes, user_message]).strip()
        return [types.Part.from_text(text=combined_text), *parts]

    def _execute_tool(
        self,
        name: str,
        args: dict[str, Any],
        sandbox: ProjectAgentSandbox,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        """Execute a single sandboxed tool and return (model_response_dict, ui_action_badge_dict)."""
        try:
            if name == "list_project_tree":
                res = sandbox.list_project_tree(subpath=str(args.get("subpath") or ""))
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Scanned {res['total_folders']} folders · {res['total_files']} files",
                    "path": "",
                    "kind": "folder",
                    "mutated": False,
                }
                return res, action

            if name == "read_text_file":
                res = sandbox.read_text_file(str(args.get("rel_path") or ""))
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Read {res['name']}",
                    "path": res["project_path"],
                    "kind": res["kind"],
                    "mutated": False,
                }
                return res, action

            if name == "write_text_file":
                res = sandbox.write_text_file(
                    str(args.get("rel_path") or ""),
                    str(args.get("content") or ""),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Saved {res['name']}",
                    "path": res["project_path"],
                    "kind": res["kind"],
                    "mutated": True,
                }
                return res, action

            if name == "create_folder":
                res = sandbox.create_folder(str(args.get("rel_path") or ""))
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Created folder {res['path']}",
                    "path": res["project_path"],
                    "kind": "folder",
                    "mutated": True,
                }
                return res, action

            if name == "rename_item":
                res = sandbox.rename_item(
                    str(args.get("old_rel_path") or ""),
                    str(args.get("new_name") or ""),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Renamed → {res['name']}",
                    "path": res["project_path"],
                    "kind": res["kind"],
                    "mutated": True,
                }
                return res, action

            if name == "move_item":
                res = sandbox.move_item(
                    str(args.get("source_rel_path") or ""),
                    str(args.get("target_folder_rel_path") or ""),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Moved → {res['path']}",
                    "path": res["project_path"],
                    "kind": res["kind"],
                    "mutated": bool(res.get("moved")),
                }
                return res, action

            if name == "analyze_image":
                res = sandbox.analyze_image(
                    str(args.get("rel_path") or ""),
                    str(args.get("question") or ""),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Analyzed image {res['name']}",
                    "path": res["project_path"],
                    "kind": "image",
                    "mutated": False,
                }
                return res, action

            if name == "analyze_video":
                res = sandbox.analyze_video(
                    str(args.get("rel_path") or ""),
                    str(args.get("question") or ""),
                    int(args.get("frame_count") or 4),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Analyzed video {res['name']} ({res['frames_analyzed']} frames)",
                    "path": res["project_path"],
                    "kind": "video",
                    "mutated": False,
                }
                return res, action

            if name == "generate_image":
                res = sandbox.generate_image(
                    str(args.get("prompt") or ""),
                    filename=str(args.get("filename") or ""),
                    target_subfolder=str(args.get("target_subfolder") or "04_Images_and_Thumbnails/Assets"),
                    aspect_ratio=str(args.get("aspect_ratio") or "16:9"),
                )
                action = {
                    "tool": name,
                    "status": "ok",
                    "summary": f"Generated {res['name']} ({res['aspect_ratio']})",
                    "path": res["project_path"],
                    "kind": "image",
                    "mutated": True,
                }
                return res, action

            raise ValueError(f"Unknown tool: {name}")
        except Exception as exc:
            err_action = {
                "tool": name,
                "status": "error",
                "summary": f"{name}: {exc}",
                "path": "",
                "kind": "",
                "mutated": False,
            }
            return {"error": str(exc)}, err_action

    def run_chat(
        self,
        *,
        api_key: str,
        model: str,
        image_model: str,
        history: list[dict],
        user_message: str,
        attachments: list[str],
        agent_mode: bool,
        low_token_mode: bool = True,
        sandbox: ProjectAgentSandbox,
    ) -> dict[str, Any]:
        client = genai.Client(api_key=api_key)
        active_model = model
        sandbox.vision_analyzer = self._build_vision_analyzer(client, active_model)
        sandbox.image_generator = self._build_image_generator(client, image_model, api_key)

        # Sliding character-capped context window so long saved chats never burn huge token counts
        max_turns = MAX_HISTORY_TURNS if low_token_mode else 14
        max_chars = MAX_HISTORY_CHARS if low_token_mode else 18000
        selected_history: list[dict] = []
        used_chars = 0
        for msg in reversed(history[-max_turns:]):
            text = str(msg.get("content") or "").strip()
            if not text:
                continue
            clipped = text[:1800] + ("..." if len(text) > 1800 and low_token_mode else "")
            if selected_history and used_chars + len(clipped) > max_chars:
                break
            selected_history.append({"role": msg.get("role"), "content": clipped})
            used_chars += len(clipped)
        selected_history.reverse()

        contents: list[types.Content] = []
        for msg in selected_history:
            role = "model" if msg.get("role") == "assistant" else "user"
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])]))

        user_parts = self._build_user_parts(user_message, attachments, sandbox)
        contents.append(types.Content(role="user", parts=user_parts))

        config_kwargs: dict[str, Any] = {
            "system_instruction": _build_system_instruction(sandbox.project_rel, agent_mode, low_token_mode),
            "temperature": 0.65,
        }
        if low_token_mode:
            config_kwargs["max_output_tokens"] = 1400
            if "pro" not in active_model.lower():
                config_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
        if agent_mode:
            config_kwargs["tools"] = [types.Tool(function_declarations=_agent_tool_declarations())]

        config = types.GenerateContentConfig(**config_kwargs)
        tool_actions: list[dict[str, Any]] = []
        project_mutated = False
        reply_text = ""
        usage_totals = {
            "prompt_tokens": 0,
            "output_tokens": 0,
            "thought_tokens": 0,
            "total_tokens": 0,
            "api_calls": 0,
        }

        def _generate_with_404_fallback(req_contents: list[types.Content], req_config: types.GenerateContentConfig):
            nonlocal active_model
            tried: set[str] = set()
            last_exc: Exception | None = None
            curr_config = req_config

            for _ in range(5):
                tried.add(active_model)
                try:
                    resp = client.models.generate_content(
                        model=active_model,
                        contents=req_contents,
                        config=curr_config,
                    )
                    self._accumulate_usage(resp, usage_totals)
                    return resp
                except Exception as exc:
                    last_exc = exc
                    msg = str(exc)
                    low_msg = msg.lower()
                    # Some models require thinking enabled; strip thinking_config and retry once cleanly
                    if ("thinking" in low_msg or "budget" in low_msg) and getattr(curr_config, "thinking_config", None) is not None:
                        curr_config = curr_config.model_copy(update={"thinking_config": None})
                        tried.discard(active_model)
                        continue

                    is_model_unavailable = (
                        "404" in msg
                        or "NOT_FOUND" in msg
                        or "no longer available" in low_msg
                        or "not found" in low_msg
                    )
                    if not is_model_unavailable:
                        raise

                    mark_model_unavailable(active_model)

                    hint = _extract_recommended_model(msg, active_model)
                    if hint and hint not in tried and hint not in _UNAVAILABLE_MODELS:
                        active_model = hint
                        sandbox.vision_analyzer = self._build_vision_analyzer(client, active_model)
                        continue

                    live_chat, _ = discover_gemini_models(api_key, force_refresh=True)
                    next_model = next(
                        (
                            item["id"]
                            for item in live_chat
                            if item["id"] not in tried and item["id"] not in _UNAVAILABLE_MODELS
                        ),
                        "",
                    )
                    if not next_model:
                        for backup in ("gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.8-flash"):
                            if backup not in tried and backup not in _UNAVAILABLE_MODELS:
                                next_model = backup
                                break
                    if not next_model:
                        raise
                    active_model = next_model
                    sandbox.vision_analyzer = self._build_vision_analyzer(client, active_model)

            assert last_exc is not None
            raise last_exc

        try:
            for _ in range(MAX_TOOL_HOPS):
                resp = _generate_with_404_fallback(contents, config)
                calls = _extract_function_calls(resp)
                if not calls:
                    reply_text = _extract_response_text(resp)
                    break

                cands = getattr(resp, "candidates", None) or []
                if cands and getattr(cands[0], "content", None):
                    contents.append(cands[0].content)

                fn_response_parts: list[types.Part] = []
                for fc in calls:
                    fn_name = str(getattr(fc, "name", "") or "")
                    fn_args = dict(getattr(fc, "args", None) or {})
                    fn_id = getattr(fc, "id", None)
                    tool_result, ui_action = self._execute_tool(fn_name, fn_args, sandbox)
                    tool_actions.append(ui_action)
                    if ui_action.get("mutated"):
                        project_mutated = True

                    part_kwargs: dict[str, Any] = {"name": fn_name, "response": tool_result}
                    if fn_id is not None:
                        part_kwargs["id"] = fn_id
                    fn_response_parts.append(types.Part.from_function_response(**part_kwargs))

                contents.append(types.Content(role="user", parts=fn_response_parts))
            else:
                resp = _generate_with_404_fallback(
                    contents,
                    types.GenerateContentConfig(
                        system_instruction=_build_system_instruction(sandbox.project_rel, False, low_token_mode),
                        max_output_tokens=1200 if low_token_mode else None,
                    ),
                )
                reply_text = _extract_response_text(resp)
        except HTTPException:
            raise
        except Exception as exc:
            raise _format_api_error(exc) from exc

        if not reply_text:
            reply_text = "Done. Check the completed project actions above."

        return {
            "reply": reply_text,
            "model": active_model,
            "tool_actions": tool_actions,
            "project_mutated": project_mutated,
            "usage": usage_totals,
        }
