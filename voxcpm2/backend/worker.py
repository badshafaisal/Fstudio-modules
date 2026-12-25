"""Standalone OpenBMB VoxCPM2 / VoxCPM 1.5 worker executed inside Fstudio/runtime/venv-voxcpm/.

ZERO imports from Fstudio core/FastAPI so its PyTorch + voxcpm environment stays 100% isolated.
Anti-Freeze & Low-VRAM Engineering:
- Lowers process CPU priority (os.nice(12)) & caps CPU threads so Linux/Windows desktop NEVER freezes.
- Checks free RAM & free VRAM BEFORE loading weights (refuses swap-thrash OOM!).
- Uses torch.set_default_dtype(bfloat16/float16) during load to prevent 8GB float32 RAM spikes.
- Shrinks KV cache max_length in Low-VRAM mode via temporary symlinked config.json (cuts VRAM by ~1.5GB).
- Streams chunks incrementally to disk (stitch OR separate batch_files per chunk) with GC after every chunk!
"""

import argparse
import gc
import importlib.metadata
import inspect
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time

VOXCPM2_REPO_ID = "openbmb/VoxCPM2"
VOXCPM15_REPO_ID = "openbmb/VoxCPM1.5"
VOXCPM2_ALLOW_PATTERNS = [
    "config.json",
    "model.safetensors",
    "audiovae.pth",
    "tokenizer*",
    "special_tokens_map.json",
    "tokenization_*.py",
    "*.json",
]
VOXCPM15_ALLOW_PATTERNS = [
    "config.json",
    "model.safetensors",
    "audiovae.pth",
    "tokenizer*",
    "special_tokens_map.json",
    "*.json",
    "*.py",
]
PAUSE_TAG_RE = re.compile(r"\[\s*pause\s+(\d+(?:\.\d+)?)\s*(ms|s)?\s*\]", re.IGNORECASE)


def emit(event: str, **payload) -> None:
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)


def _lower_process_priority() -> None:
    """Keep OS desktop, mouse, keyboard, and browser silky-smooth during heavy inference."""
    try:
        if os.name == "posix":
            os.nice(12)
    except Exception:
        pass


def _get_available_ram_mb() -> int:
    try:
        if os.name == "posix" and Path("/proc/meminfo").is_file():
            for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
                if line.startswith("MemAvailable:"):
                    kb = int(line.split()[1])
                    return kb // 1024
    except Exception:
        pass
    return 16384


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
            wbuf = ""
            for w in clause.split():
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


def split_script_segments(
    text: str,
    base_pause_ms: int = 450,
    max_chars: int = 160,
    merge_target: int = 135,
) -> list[dict]:
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return []
    max_chars = max(80, min(400, int(max_chars or 160)))
    merge_target = min(max_chars, max(60, int(max_chars * 0.8)))

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", cleaned) if p.strip()]
    segments: list[dict] = []

    for para_idx, para in enumerate(paragraphs):
        parts = PAUSE_TAG_RE.split(para)
        para_start = len(segments)
        i = 0
        while i < len(parts):
            raw_piece = (parts[i] or "").strip()
            explicit_pause: int | None = None
            if i + 2 < len(parts):
                explicit_pause = _parse_pause_ms(parts[i + 1], parts[i + 2])

            if raw_piece:
                single = re.sub(r"\s+", " ", raw_piece).strip()
                sentences = [s.strip() for s in re.split(r"(?<=[.!?।])\s+", single) if s.strip()]
                grouped: list[str] = []
                for sent in sentences:
                    for sub in _split_long_sentence(sent, max_chars):
                        if (
                            grouped
                            and len(grouped[-1]) < 60
                            and not grouped[-1].rstrip(" \"')]}»”’").endswith(("?", "!"))
                            and len(grouped[-1]) + 1 + len(sub) <= merge_target
                        ):
                            grouped[-1] = f"{grouped[-1]} {sub}"
                        else:
                            grouped.append(sub)

                for g_idx, ch in enumerate(grouped):
                    is_last = g_idx == len(grouped) - 1
                    stripped = ch.rstrip(" \"')]}»”’")
                    scale = 1.3 if stripped.endswith(("?", "!")) else 1.0
                    pause_after = int(round(base_pause_ms * scale))
                    if is_last and explicit_pause is not None:
                        pause_after = explicit_pause
                    segments.append({
                        "text": ch,
                        "pause_after_ms": pause_after,
                        "explicit_pause": bool(is_last and explicit_pause is not None),
                    })
            elif explicit_pause is not None and segments:
                segments[-1]["pause_after_ms"] = explicit_pause
                segments[-1]["explicit_pause"] = True
            i += 3

        if para_idx < len(paragraphs) - 1 and len(segments) > para_start and not segments[-1]["explicit_pause"]:
            segments[-1]["pause_after_ms"] = int(round(base_pause_ms * 1.8))

    if segments and not segments[-1]["explicit_pause"]:
        segments[-1]["pause_after_ms"] = 0
    return segments


def _is_valid_dir(d: Path) -> bool:
    if not d.is_dir():
        return False
    if not ((d / "config.json").is_file() and (d / "audiovae.pth").is_file()):
        return False
    return (d / "model.safetensors").is_file() or any(d.glob("*.safetensors"))


def download_weights(hf_token: str, variant: str = "voxcpm2", explicit_dir: str = "") -> str:
    from huggingface_hub import snapshot_download

    if explicit_dir and _is_valid_dir(Path(explicit_dir)):
        emit("progress", stage="loading", percent=8.0, detail="Using installed local VoxCPM model...")
        return explicit_dir

    is_v15 = variant == "voxcpm1.5"
    repo_id = VOXCPM15_REPO_ID if is_v15 else VOXCPM2_REPO_ID
    patterns = VOXCPM15_ALLOW_PATTERNS if is_v15 else VOXCPM2_ALLOW_PATTERNS
    label = "VoxCPM 1.5 (800M)" if is_v15 else "VoxCPM2 (2B · 48kHz)"

    target_env = os.environ.get("STUDIO_VOXCPM_DIR", "").strip()
    target_dir = Path(target_env) if target_env else None
    if target_dir is not None and _is_valid_dir(target_dir):
        emit("progress", stage="loading", percent=8.0, detail=f"Loaded {label} from models/voice/")
        return str(target_dir)

    emit("progress", stage="downloading", percent=12.0, detail=f"Downloading {label} from Hugging Face ({repo_id})...")
    token_arg = hf_token.strip() if hf_token and hf_token.strip() else False
    dl_kwargs = {"repo_id": repo_id, "allow_patterns": patterns, "token": token_arg}
    if target_dir is not None:
        target_dir.mkdir(parents=True, exist_ok=True)
        dl_kwargs["local_dir"] = str(target_dir)
    out_dir = snapshot_download(**dl_kwargs)
    emit("progress", stage="downloading", percent=96.0, detail=f"{label} downloaded cleanly!")
    return str(target_dir if target_dir is not None else out_dir)


def _clear_mem() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def _prepare_low_mem_model_dir(orig_dir: Path, tmp_root: Path, device: str, low_vram: bool, use_fp16: bool) -> Path:
    """Create a zero-copy symlinked model dir with smaller KV cache (max_length=2048) & safe dtype."""
    if not low_vram and device == "cuda" and not use_fp16:
        return orig_dir
    cfg_src = orig_dir / "config.json"
    if not cfg_src.is_file():
        return orig_dir
    try:
        cfg_data = json.loads(cfg_src.read_text(encoding="utf-8"))
        changed = False
        if low_vram and int(cfg_data.get("max_length", 8192)) > 2048:
            cfg_data["max_length"] = 2048
            changed = True
        if device == "cpu" and cfg_data.get("device") != "cpu":
            cfg_data["device"] = "cpu"
            changed = True
        if device == "cuda" and use_fp16 and cfg_data.get("dtype") == "bfloat16":
            cfg_data["dtype"] = "float16"
            changed = True
        if not changed:
            return orig_dir
        stage = tmp_root / "patched_model"
        stage.mkdir(parents=True, exist_ok=True)
        for item in orig_dir.iterdir():
            if item.name == "config.json":
                continue
            dst = stage / item.name
            try:
                os.symlink(item, dst)
            except OSError:
                if item.is_file():
                    os.link(item, dst)
        (stage / "config.json").write_text(json.dumps(cfg_data, indent=2), encoding="utf-8")
        return stage
    except Exception:
        return orig_dir


def _load_voxcpm_model(model_dir: str, device: str, load_denoiser: bool, optimize: bool, use_fp16: bool):
    import torch
    from voxcpm import VoxCPM

    # Prevent PyTorch from allocating 8GB of temporary float32 weights in RAM during model init!
    init_dtype = torch.float16 if (device == "cuda" and use_fp16) else torch.bfloat16
    prev_dtype = torch.get_default_dtype()
    torch.set_default_dtype(init_dtype)
    try:
        sig = inspect.signature(VoxCPM.from_pretrained)
        kwargs = {}
        if "load_denoiser" in sig.parameters:
            kwargs["load_denoiser"] = bool(load_denoiser)
        if "optimize" in sig.parameters:
            kwargs["optimize"] = bool(optimize and device == "cuda")
        if "device" in sig.parameters:
            kwargs["device"] = device
        if "local_files_only" in sig.parameters:
            kwargs["local_files_only"] = True

        model = VoxCPM.from_pretrained(model_dir, **kwargs)
    finally:
        torch.set_default_dtype(prev_dtype)

    _clear_mem()
    return model


def _set_seed(seed: int) -> None:
    if seed < 0:
        return
    import numpy as np
    import torch

    torch.manual_seed(seed)
    np.random.seed(seed % (2**32 - 1))
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def _is_voxcpm2_model(model, cfg: dict) -> bool:
    tts_cls = type(getattr(model, "tts_model", None)).__name__.lower()
    if "voxcpm2" in tts_cls:
        return True
    if "voxcpm" in tts_cls:
        return False
    return str(cfg.get("variant") or "voxcpm2").lower() != "voxcpm1.5"


def _generate_chunk(model, text: str, cfg: dict, anchor_wav: str = "", anchor_text: str = ""):
    # VoxCPM 2.x wraps _generate() behind generate(*args, **kwargs); inspect _generate for real params!
    gen_target = getattr(model, "_generate", model.generate)
    sig = inspect.signature(gen_target)
    accepts_var_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
    has_param = lambda name: (name in sig.parameters) or accepts_var_kw

    mode = cfg.get("mode", "tts")
    is_v2 = _is_voxcpm2_model(model, cfg)
    style = (cfg.get("style_prompt") or "").strip()
    ref_wav = (cfg.get("reference_audio_path") or "").strip() or None
    prompt_text = (cfg.get("prompt_text") or "").strip() or None

    # Only VoxCPM2 understands "(style)text" Voice Design tags; VoxCPM 1.5 literally speaks them aloud!
    final_text = text
    if is_v2 and style and mode in {"voice_design", "clone_controllable"}:
        clean_style = style.strip("() ")
        if clean_style:
            final_text = f"({clean_style}){text}"

    kwargs = {"text": final_text}

    if mode in {"clone_controllable", "clone_ultimate"} and ref_wav:
        if is_v2 and has_param("reference_wav_path"):
            kwargs["reference_wav_path"] = ref_wav
        if mode == "clone_ultimate" or (not is_v2):
            if not prompt_text:
                raise RuntimeError(
                    "VoxCPM 1.5 (800M) requires the exact transcript (prompt_text) of your reference audio to clone "
                    "your voice. Click 'Auto-Transcribe Ref' or type what the clip says."
                )
            if has_param("prompt_wav_path"):
                kwargs["prompt_wav_path"] = ref_wav
                kwargs["prompt_text"] = prompt_text
    elif anchor_wav:
        # Self-anchor TTS / Voice Design chunks #2..N to Chunk #1 so the voice NEVER changes across batches!
        if is_v2 and has_param("reference_wav_path"):
            kwargs["reference_wav_path"] = anchor_wav
        elif has_param("prompt_wav_path") and anchor_text:
            kwargs["prompt_wav_path"] = anchor_wav
            kwargs["prompt_text"] = anchor_text

    optional_map = {
        "cfg_value": float(cfg.get("cfg_value", 2.0)),
        "inference_timesteps": int(cfg.get("inference_timesteps", 10)),
        "normalize": bool(cfg.get("normalize", True)),
        "denoise": bool(cfg.get("denoise", False)),
        "retry_badcase": bool(cfg.get("retry_badcase", True)),
        "retry_badcase_max_times": int(cfg.get("retry_badcase_max_times", 3)),
        "retry_badcase_ratio_threshold": float(cfg.get("retry_badcase_ratio_threshold", 6.0)),
        "max_len": int(cfg.get("max_len", 2048)),
    }
    for k, v in optional_map.items():
        if has_param(k):
            kwargs[k] = v

    return model.generate(**kwargs)


def run_generate(cfg: dict) -> None:
    _lower_process_priority()

    # Verify voxcpm >= 2.0.0 BEFORE touching GPU/RAM (voxcpm 1.0.2 freezes 15GB RAM PCs!)
    try:
        ver = importlib.metadata.version("voxcpm")
        if int(ver.split(".", 1)[0]) < 2:
            raise RuntimeError(
                f"Outdated voxcpm v{ver} is installed (causes PC freeze on VoxCPM2). "
                "Click 'Models / Setup' -> 'Upgrade Engine to VoxCPM 2.x' first!"
            )
    except importlib.metadata.PackageNotFoundError as exc:
        raise RuntimeError("voxcpm package is not installed in runtime/venv-voxcpm.") from exc

    variant = str(cfg.get("variant") or "voxcpm2").lower()
    is_2b = variant != "voxcpm1.5"
    req_dev = str(cfg.get("compute_device") or "auto").lower()

    # Pre-flight RAM guard so Linux NEVER enters swap-thrash hard lockup
    avail_ram_mb = _get_available_ram_mb()
    min_ram_mb = 4800 if is_2b else 2400
    if avail_ram_mb < min_ram_mb:
        raise RuntimeError(
            f"Only {avail_ram_mb / 1024:.1f} GB free RAM (need {min_ram_mb / 1024:.1f} GB+ to prevent PC freeze). "
            "Close heavy browser tabs / DaVinci Resolve, or install VoxCPM 1.5 (800M)."
        )

    if req_dev == "cpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""

    import numpy as np
    import soundfile as sf
    import torch

    t0 = time.time()
    # Cap CPU threads safely (default half of cores, max 6) so OS UI stays responsive!
    cpu_count = os.cpu_count() or 4
    safe_default_threads = max(2, min(6, cpu_count // 2))
    req_threads = int(cfg.get("cpu_threads") or 0)
    torch.set_num_threads(req_threads if req_threads > 0 else safe_default_threads)

    model_dir = download_weights(
        hf_token=cfg.get("hf_token", ""),
        variant=variant,
        explicit_dir=cfg.get("model_path", ""),
    )

    low_vram = bool(cfg.get("low_vram_mode", True))
    load_denoiser = bool(cfg.get("denoise", False))
    optimize = bool(cfg.get("optimize", False)) and not low_vram

    cuda_avail = req_dev != "cpu" and torch.cuda.is_available()
    target_device = "cuda" if cuda_avail else "cpu"
    use_fp16 = False

    # Pre-flight VRAM guard: VoxCPM2 (2B) weights + KV cache need ~6.4 GB free VRAM.
    # On 6GB GPUs (~5.4GB free), trying to load 2B on CUDA starves the Linux display compositor & freezes the PC!
    if target_device == "cuda":
        free_b, total_b = torch.cuda.mem_get_info()
        free_mb = free_b // (1024 * 1024)
        total_mb = total_b // (1024 * 1024)
        use_fp16 = not torch.cuda.is_bf16_supported()
        need_vram_mb = 6400 if is_2b else 2800
        if free_mb < need_vram_mb:
            if req_dev == "auto":
                emit(
                    "progress",
                    stage="loading",
                    percent=12.0,
                    detail=(
                        f"{total_mb // 1024}GB GPU has {free_mb / 1024:.1f}GB free "
                        f"(VoxCPM2 2B needs ~6.4GB) → auto-switching to Anti-Freeze CPU Mode "
                        "(tip: install VoxCPM 1.5 for fast 6GB GPU!)"
                    ),
                )
                target_device = "cpu"
                use_fp16 = False
            elif free_mb < (5200 if is_2b else 2200):
                raise RuntimeError(
                    f"Only {free_mb / 1024:.1f} GB free VRAM — forcing VoxCPM2 (2B) on CUDA would freeze your PC. "
                    "Switch Compute Device to 'Auto' / 'CPU', or use VoxCPM 1.5 (800M) for 6GB GPU."
                )

    with tempfile.TemporaryDirectory(prefix="fstudio_vox_model_") as stage_td:
        load_dir = _prepare_low_mem_model_dir(Path(model_dir), Path(stage_td), target_device, low_vram, use_fp16)
        emit("progress", stage="loading", percent=15.0, detail=f"Loading {variant.upper()} safely on {target_device.upper()}...")
        try:
            model = _load_voxcpm_model(str(load_dir), target_device, load_denoiser=load_denoiser, optimize=optimize, use_fp16=use_fp16)
        except Exception as exc:
            if target_device == "cuda" and req_dev == "auto":
                emit("progress", stage="loading", percent=18.0, detail="GPU limit hit — switching safely to CPU mode...")
                _clear_mem()
                target_device = "cpu"
                load_dir_cpu = _prepare_low_mem_model_dir(Path(model_dir), Path(stage_td) / "cpu", "cpu", True, False)
                model = _load_voxcpm_model(str(load_dir_cpu), "cpu", load_denoiser=load_denoiser, optimize=False, use_fp16=False)
            else:
                raise

        sample_rate = int(getattr(getattr(model, "tts_model", None), "sample_rate", 48000) or 48000)
        chunk_chars = int(cfg.get("chunk_chars") or (160 if low_vram else 220))
        segments = split_script_segments(cfg["text"], base_pause_ms=int(cfg.get("pause_ms", 450)), max_chars=chunk_chars)
        if not segments:
            raise RuntimeError("No speakable text found after parsing script.")

        _set_seed(int(cfg.get("seed", -1)))
        output_mode = str(cfg.get("output_mode") or "stitch")
        out_path = Path(cfg["output_wav"])
        out_path.parent.mkdir(parents=True, exist_ok=True)
        batch_dir = Path(cfg.get("batch_dir") or out_path.parent)
        if output_mode == "batch_files":
            batch_dir.mkdir(parents=True, exist_ok=True)

        total = len(segments)
        total_samples = 0
        batch_files: list[str] = []
        anchor_wav_path = ""
        anchor_text = ""
        needs_self_anchor = cfg.get("mode", "tts") in {"tts", "voice_design"} and total > 1

        # Stream stitched output directly to disk so RAM stays flat even on 30-min scripts!
        sf_writer = (
            sf.SoundFile(str(out_path), mode="w", samplerate=sample_rate, channels=1, subtype="PCM_16")
            if output_mode == "stitch"
            else None
        )
        try:
            for idx, seg in enumerate(segments, start=1):
                pct = 20.0 + (idx - 1) / max(1, total) * 73.0
                lock_tag = " · Voice Locked" if (anchor_wav_path or cfg.get("reference_audio_path")) else ""
                emit(
                    "progress",
                    stage="generating",
                    percent=round(pct, 1),
                    detail=f"[{target_device.upper()}] Batch {idx}/{total}{lock_tag} ({len(seg['text'])} chars)...",
                )
                wav = _generate_chunk(model, seg["text"], cfg, anchor_wav=anchor_wav_path, anchor_text=anchor_text)
                arr = np.asarray(wav, dtype=np.float32).squeeze()
                if arr.ndim > 1:
                    arr = arr.mean(axis=0)
                peak = float(np.max(np.abs(arr))) if arr.size else 0.0
                if peak > 0.99:
                    arr = arr * (0.98 / peak)

                # Capture Chunk #1 as the speaker anchor for Chunks #2..N (locks identical voice across all batches!)
                if needs_self_anchor and idx == 1 and arr.size >= int(sample_rate * 0.8):
                    anchor_file = Path(stage_td) / "voice_anchor.wav"
                    max_anchor_samples = int(sample_rate * 18.0)
                    sf.write(str(anchor_file), arr[:max_anchor_samples], sample_rate, subtype="PCM_16")
                    anchor_wav_path = str(anchor_file)
                    anchor_text = seg["text"]

                fade = min(int(sample_rate * 0.006), len(arr) // 4)
                if fade > 4:
                    ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
                    arr[:fade] *= ramp
                    arr[-fade:] *= ramp[::-1]

                if output_mode == "batch_files":
                    clip_wav = batch_dir / f"part_{idx:02d}.wav"
                    sf.write(str(clip_wav), arr, sample_rate, subtype="PCM_16")
                    batch_files.append(str(clip_wav))
                    total_samples += len(arr)
                else:
                    assert sf_writer is not None
                    sf_writer.write(arr)
                    total_samples += len(arr)
                    pause_ms = int(seg.get("pause_after_ms") or 0)
                    if pause_ms > 0 and idx < total:
                        sil = np.zeros(int(sample_rate * pause_ms / 1000.0), dtype=np.float32)
                        sf_writer.write(sil)
                        total_samples += len(sil)

                del wav, arr
                _clear_mem()
                if idx < total:
                    time.sleep(0.15)  # Brief OS yield between chunks so desktop stays responsive
        finally:
            if sf_writer is not None:
                sf_writer.close()

        dur = round(total_samples / float(sample_rate), 2)
        emit(
            "done",
            output_wav=str(out_path) if output_mode == "stitch" else (batch_files[0] if batch_files else ""),
            batch_files=batch_files,
            output_mode=output_mode,
            sample_rate=sample_rate,
            duration=dur,
            segments=total,
            device_used=target_device,
            elapsed_sec=round(time.time() - t0, 2),
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", choices=["download", "generate"], required=True)
    parser.add_argument("--variant", default="voxcpm2")
    parser.add_argument("--config", default="")
    args = parser.parse_args()

    try:
        if args.action == "download":
            download_weights(hf_token=os.environ.get("HF_TOKEN", ""), variant=args.variant)
            emit("done", variant=args.variant)
        else:
            cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
            run_generate(cfg)
    except Exception as exc:
        emit("error", message=str(exc))
        sys.exit(1)


if __name__ == "__main__":
    main()
