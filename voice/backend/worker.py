"""Standalone Chatterbox Main (500M) GPU worker executed inside Fstudio/runtime/venv-tts/.

This script has ZERO imports from Fstudio FastAPI/core so its dependencies
(PyTorch 2.6 CUDA + chatterbox-tts) remain 100% isolated from the main backend venv.
Progress updates are streamed to stdout as single-line JSON events.
"""

import argparse
import ctypes
import gc
import inspect
import json
import os
from pathlib import Path
import re
import sys
import time

MAIN_REPO_ID = "ResembleAI/chatterbox"
TURBO_REPO_ID = "ResembleAI/chatterbox-turbo"
# Exact files loaded by ChatterboxTTS.from_local() / ChatterboxTurboTTS.from_local()
MODEL_ALLOW_PATTERNS = [
    "ve.safetensors",
    "t3_cfg.safetensors",
    "s3gen.safetensors",
    "tokenizer.json",
    "conds.pt",
]
TURBO_ALLOW_PATTERNS = [
    "ve.safetensors",
    "t3_turbo_v1.safetensors",
    "s3gen_meanflow.safetensors",
    "conds.pt",
    "*.json",
    "*.txt",
]
TURBO_REQUIRED_FILES = [
    "ve.safetensors",
    "t3_turbo_v1.safetensors",
    "s3gen_meanflow.safetensors",
]

# Matches inline pause cues like [pause 0.5s], [pause 1s], [pause 1.2s], [pause 800ms]
PAUSE_TAG_RE = re.compile(r"\[\s*pause\s+(\d+(?:\.\d+)?)\s*(ms|s)?\s*\]", re.IGNORECASE)


def emit(event: str, **payload) -> None:
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)


def _parse_pause_ms(num_str: str, unit: str | None) -> int:
    val = float(num_str)
    ms = val if (unit or "s").lower() == "ms" else val * 1000.0
    return int(max(0, min(5000, round(ms))))


def _split_long_sentence(sentence: str, max_chars: int) -> list[str]:
    if len(sentence) <= max_chars:
        return [sentence]
    clauses = re.split(r"(?<=[,;:\u2014-])\s+", sentence)
    out: list[str] = []
    buf = ""
    for clause in clauses:
        clause = clause.strip()
        if not clause:
            continue
        if len(clause) > max_chars:
            if buf:
                out.append(buf)
                buf = ""
            words = clause.split()
            wbuf = ""
            for w in words:
                cand = f"{wbuf} {w}".strip()
                if len(cand) <= max_chars:
                    wbuf = cand
                else:
                    if wbuf:
                        out.append(wbuf)
                    wbuf = w
            if wbuf:
                buf = wbuf
        else:
            cand = f"{buf} {clause}".strip()
            if len(cand) <= max_chars:
                buf = cand
            else:
                if buf:
                    out.append(buf)
                buf = clause
    if buf:
        out.append(buf)
    return out


def _punctuation_pause_ms(chunk_text: str, base_pause_ms: int, is_para_end: bool) -> int:
    """Scale inter-sentence pause naturally based on punctuation and paragraph breaks."""
    if is_para_end:
        return int(round(base_pause_ms * 1.8))
    stripped = chunk_text.rstrip(" \"')]}»”’")
    if stripped.endswith(("?", "!")):
        return int(round(base_pause_ms * 1.3))
    return int(round(base_pause_ms * 1.0))


def split_script_segments(
    text: str,
    base_pause_ms: int = 450,
    max_chars: int = 215,
    merge_target: int = 145,
) -> list[dict]:
    """Split a script into natural 1-2 sentence spoken segments with dynamic & inline pauses.

    - Parses inline [pause Xs] / [pause Xms] tags into exact silence durations.
    - Applies punctuation-aware scaling: '.' -> 1.0x, '?'/'!' -> 1.3x, paragraph break -> 1.8x.
    """
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", cleaned) if p.strip()]
    segments: list[dict] = []

    for para_idx, para in enumerate(paragraphs):
        parts = PAUSE_TAG_RE.split(para)
        para_start_seg_count = len(segments)
        i = 0
        while i < len(parts):
            raw_piece = (parts[i] or "").strip()
            explicit_pause_ms: int | None = None
            if i + 2 < len(parts):
                explicit_pause_ms = _parse_pause_ms(parts[i + 1], parts[i + 2])

            if raw_piece:
                single_line = re.sub(r"\s+", " ", raw_piece).strip()
                sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", single_line) if s.strip()]

                grouped: list[str] = []
                for sent in sentences:
                    sub_chunks = _split_long_sentence(sent, max_chars)
                    for sub in sub_chunks:
                        if (
                            grouped
                            and len(grouped[-1]) < 65
                            and not grouped[-1].rstrip(" \"')]}»”’").endswith(("?", "!"))
                            and len(grouped[-1]) + 1 + len(sub) <= merge_target
                        ):
                            grouped[-1] = f"{grouped[-1]} {sub}"
                        else:
                            grouped.append(sub)

                for g_idx, ch in enumerate(grouped):
                    is_last_in_piece = g_idx == len(grouped) - 1
                    pause_after = _punctuation_pause_ms(ch, base_pause_ms, is_para_end=False)
                    if is_last_in_piece and explicit_pause_ms is not None:
                        pause_after = explicit_pause_ms
                    segments.append(
                        {
                            "text": ch,
                            "pause_after_ms": pause_after,
                            "explicit_pause": bool(is_last_in_piece and explicit_pause_ms is not None),
                        }
                    )
            elif explicit_pause_ms is not None and segments:
                segments[-1]["pause_after_ms"] = explicit_pause_ms
                segments[-1]["explicit_pause"] = True

            i += 3

        if (
            para_idx < len(paragraphs) - 1
            and len(segments) > para_start_seg_count
            and not segments[-1]["explicit_pause"]
        ):
            segments[-1]["pause_after_ms"] = _punctuation_pause_ms(
                segments[-1]["text"], base_pause_ms, is_para_end=True
            )

    if segments and not segments[-1]["explicit_pause"]:
        segments[-1]["pause_after_ms"] = 0

    return segments


def download_weights(hf_token: str, prefer_local: bool = True, variant: str = "main") -> str:
    from huggingface_hub import snapshot_download

    is_turbo = variant == "turbo"
    repo_id = TURBO_REPO_ID if is_turbo else MAIN_REPO_ID
    allow_patterns = TURBO_ALLOW_PATTERNS if is_turbo else MODEL_ALLOW_PATTERNS
    req_files = TURBO_REQUIRED_FILES if is_turbo else MODEL_ALLOW_PATTERNS
    label = "Chatterbox Turbo (350M)" if is_turbo else "Chatterbox Main (500M)"

    token_arg = hf_token.strip() if hf_token and hf_token.strip() else False
    target_env = os.environ.get("STUDIO_CHATTERBOX_DIR", "").strip()
    target_dir = Path(target_env) if target_env else None

    # 1. Check portable ComfyUI-style models/voice/<folder>/ FIRST (real files, no symlinks)
    if prefer_local and target_dir is not None and target_dir.is_dir():
        if all((target_dir / fname).is_file() for fname in req_files):
            emit("progress", stage="loading", percent=10.0, detail=f"Loaded {label} from models/voice/")
            return str(target_dir)

    # 2. Fallback: legacy HF hub cache (zero re-download before user migrates)
    if prefer_local:
        try:
            cached_dir = snapshot_download(
                repo_id=repo_id,
                local_files_only=True,
                allow_patterns=allow_patterns,
            )
            cached_path = Path(cached_dir)
            if all((cached_path / fname).is_file() for fname in req_files):
                emit("progress", stage="loading", percent=10.0, detail=f"Loaded cached {label} weights")
                return cached_dir
        except Exception:
            pass

    # 3. Fresh download directly into portable models/voice/ as real files
    emit("progress", stage="downloading", percent=10.0, detail=f"Downloading {label} weights into models/voice/...")
    try:
        dl_kwargs: dict = {
            "repo_id": repo_id,
            "token": token_arg,
            "allow_patterns": allow_patterns,
        }
        if target_dir is not None:
            target_dir.mkdir(parents=True, exist_ok=True)
            dl_kwargs["local_dir"] = str(target_dir)
        local_dir = snapshot_download(**dl_kwargs)
    except Exception as exc:
        msg = str(exc)
        if any(code in msg for code in ("401", "403", "GatedRepoError", "RepositoryNotFoundError", "token")):
            raise RuntimeError(
                f"Hugging Face access error for {repo_id}. "
                "Add a free Read Token in Voice Studio Pro -> Token Settings and retry."
            ) from exc
        raise
    emit("progress", stage="downloading", percent=100.0, detail=f"{label} model cached")
    return local_dir


def _apply_low_priority() -> None:
    try:
        if os.name == "nt":
            handle = ctypes.windll.kernel32.GetCurrentProcess()  # type: ignore[attr-defined]
            ctypes.windll.kernel32.SetPriorityClass(handle, 0x00004000)
        elif hasattr(os, "nice"):
            os.nice(10)
    except Exception:
        pass


def run_generate(args: argparse.Namespace) -> None:
    req_device = (args.device or "auto").strip().lower()
    threads = max(0, int(args.threads or 0))
    if req_device == "cpu":
        if threads > 0:
            for var in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
                os.environ[var] = str(threads)
        if args.low_priority:
            _apply_low_priority()

    import numpy as np
    import soundfile as sf
    import torch
    from chatterbox.tts import ChatterboxTTS

    cuda_avail = bool(torch.cuda.is_available())
    if req_device == "cuda" and not cuda_avail:
        raise RuntimeError("CUDA GPU is not available inside runtime/venv-tts.")
    if req_device == "auto" and not cuda_avail:
        raise RuntimeError("CUDA GPU is not available inside runtime/venv-tts. Select CPU explicitly or check run_gpu.")

    use_cuda = req_device != "cpu" and cuda_avail
    target_device = "cuda" if use_cuda else "cpu"
    if not use_cuda and threads > 0:
        try:
            torch.set_num_threads(threads)
        except Exception:
            pass
    device_label = torch.cuda.get_device_name(0) if use_cuda else f"CPU ({threads or os.cpu_count() or 1}T)"
    t_start = time.time()

    hf_token = os.environ.get("HF_TOKEN", "").strip()
    text = Path(args.text_file).read_text(encoding="utf-8").strip()
    segments_plan = split_script_segments(text, base_pause_ms=int(args.pause_ms))
    if not segments_plan:
        raise RuntimeError("Input script is empty after cleanup.")

    variant = "turbo" if (args.variant or "main").strip().lower() == "turbo" else "main"
    variant_label = "Chatterbox Turbo (350M)" if variant == "turbo" else "Chatterbox Main (500M)"
    explicit_dir = (args.model_dir or "").strip()

    model = None
    try:
        if explicit_dir and Path(explicit_dir).is_dir():
            local_dir = explicit_dir
        else:
            emit("progress", stage="loading", percent=5.0, detail=f"Checking local {variant_label} cache...")
            local_dir = download_weights(hf_token, prefer_local=True, variant=variant)

        emit("progress", stage="loading", percent=14.0, detail=f"Loading {variant_label} onto {device_label}...")
        if variant == "turbo":
            from chatterbox.tts_turbo import ChatterboxTurboTTS

            model = ChatterboxTurboTTS.from_local(local_dir, device=target_device)
        elif hasattr(ChatterboxTTS, "from_local"):
            model = ChatterboxTTS.from_local(local_dir, device=target_device)
        else:
            model = ChatterboxTTS.from_pretrained(device=target_device)

        if use_cuda:
            vram_loaded_mb = round(torch.cuda.memory_allocated() / (1024 * 1024))
            load_msg = f"{variant_label} on GPU ({vram_loaded_mb} MB VRAM) · preparing voice..."
        else:
            load_msg = f"{variant_label} on {device_label} · preparing voice..."
        emit("progress", stage="loading", percent=17.0, detail=load_msg)

        sample_rate = int(getattr(model, "sr", 24000))
        ref_audio = (args.ref_audio or "").strip()
        exaggeration = float(args.exaggeration)
        cfg_weight = float(args.cfg_weight)
        preconditioned = False

        if ref_audio and Path(ref_audio).is_file():
            emit("progress", stage="conditioning", percent=18.0, detail="Analyzing reference voice timbre...")
            if hasattr(model, "prepare_conditionals"):
                prep_params = set(inspect.signature(model.prepare_conditionals).parameters.keys())
                if "exaggeration" in prep_params:
                    model.prepare_conditionals(ref_audio, exaggeration=exaggeration)
                else:
                    model.prepare_conditionals(ref_audio)
                preconditioned = True

        gen_sig = inspect.signature(model.generate)
        gen_params = set(gen_sig.parameters.keys())

        safe_temp = min(0.98, max(0.50, float(args.temperature)))
        optional_kwargs = {}
        if variant == "main":
            if "exaggeration" in gen_params:
                optional_kwargs["exaggeration"] = exaggeration
            if "cfg_weight" in gen_params:
                optional_kwargs["cfg_weight"] = cfg_weight
        if "temperature" in gen_params:
            optional_kwargs["temperature"] = safe_temp
        if "min_p" in gen_params:
            optional_kwargs["min_p"] = 0.05 if variant == "main" else 0.0
        if "top_p" in gen_params:
            optional_kwargs["top_p"] = float(args.top_p) if variant == "main" else min(0.98, max(0.80, float(args.top_p)))
        if "repetition_penalty" in gen_params:
            optional_kwargs["repetition_penalty"] = float(args.repetition_penalty)
        if ref_audio and not preconditioned and "audio_prompt_path" in gen_params:
            optional_kwargs["audio_prompt_path"] = ref_audio

        audio_parts: list[np.ndarray] = []
        fade_samples = max(1, int(sample_rate * 0.010))  # 10ms click-free fade-in / fade-out

        total = len(segments_plan)
        for idx, seg in enumerate(segments_plan, start=1):
            pct = 20.0 + ((idx - 1) / total) * 72.0
            emit(
                "progress",
                stage="generating",
                percent=round(pct, 1),
                detail=f"Chunk {idx}/{total} · Generating...",
                chunk_index=idx,
                chunk_total=total,
            )

            with torch.inference_mode():
                wav = model.generate(seg["text"], **optional_kwargs)

            if hasattr(wav, "detach"):
                arr = wav.detach().float().cpu().numpy()
            else:
                arr = np.asarray(wav, dtype=np.float32)

            arr = np.squeeze(arr)
            if arr.ndim > 1:
                arr = arr[0]
            arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

            if arr.size > fade_samples * 2:
                ramp = np.linspace(0.0, 1.0, fade_samples, dtype=np.float32)
                arr[:fade_samples] *= ramp
                arr[-fade_samples:] *= ramp[::-1]

            audio_parts.append(arr)

            pause_after_ms = int(seg.get("pause_after_ms", 0))
            if pause_after_ms > 0:
                gap_samples = int(round(sample_rate * (pause_after_ms / 1000.0)))
                if gap_samples > 0:
                    audio_parts.append(np.zeros(gap_samples, dtype=np.float32))

            del wav
            if use_cuda:
                torch.cuda.empty_cache()

        emit("progress", stage="mastering", percent=93.0, detail="Stitching chunks & preparing studio master...")
        full_audio = np.concatenate(audio_parts) if len(audio_parts) > 1 else audio_parts[0]

        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(out_path), full_audio, sample_rate, subtype="PCM_16")

        duration_sec = round(float(full_audio.size) / float(sample_rate), 2)
        peak_vram_mb = round(torch.cuda.max_memory_allocated() / (1024 * 1024)) if use_cuda else 0
        elapsed_sec = round(time.time() - t_start, 1)

        emit(
            "done",
            output=str(out_path),
            sample_rate=sample_rate,
            duration=duration_sec,
            chunks=total,
            peak_vram_mb=peak_vram_mb,
            elapsed_sec=elapsed_sec,
            device=target_device,
            gpu_name=device_label,
        )
    finally:
        if model is not None:
            del model
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()


def main() -> None:
    parser = argparse.ArgumentParser(description="Fstudio Chatterbox Main (500M) GPU Worker")
    parser.add_argument("--action", choices=["download", "generate"], required=True)
    parser.add_argument("--text-file", default="")
    parser.add_argument("--output", default="")
    parser.add_argument("--ref-audio", default="")
    parser.add_argument("--exaggeration", type=float, default=0.50)
    parser.add_argument("--cfg-weight", type=float, default=0.45)
    parser.add_argument("--temperature", type=float, default=0.80)
    parser.add_argument("--top-p", type=float, default=1.00)
    parser.add_argument("--repetition-penalty", type=float, default=1.20)
    parser.add_argument("--pause-ms", type=int, default=450)
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    parser.add_argument("--threads", type=int, default=0)
    parser.add_argument("--low-priority", action="store_true")
    parser.add_argument("--variant", choices=["main", "turbo"], default="main")
    parser.add_argument("--model-dir", default="")
    args = parser.parse_args()

    try:
        if args.action == "download":
            hf_token = os.environ.get("HF_TOKEN", "").strip()
            local_dir = download_weights(hf_token, prefer_local=False, variant=args.variant)
            emit("done", local_dir=local_dir)
        else:
            run_generate(args)
    except Exception as exc:
        emit("error", message=str(exc))
        sys.exit(1)


if __name__ == "__main__":
    main()
