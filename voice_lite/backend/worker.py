"""Standalone CPU ONNX TTS worker executed inside Fstudio/runtime/venv-tts-cpu/.

ZERO imports from Fstudio FastAPI/core so onnxruntime, kokoro-onnx, and piper-tts
stay completely isolated from both core venv and GPU venv-tts.
Streams single-line JSON events (progress / done / error) to stdout.
"""

import argparse
import ctypes
import gc
import inspect
import io
import json
import os
from pathlib import Path
import re
import sys
import time
import wave

PAUSE_TAG_RE = re.compile(r"\[\s*pause\s+(\d+(?:\.\d+)?)\s*(ms|s)?\s*\]", re.IGNORECASE)


def emit(event: str, **payload) -> None:
    print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)


def _apply_low_priority() -> None:
    try:
        if os.name == "nt":
            handle = ctypes.windll.kernel32.GetCurrentProcess()  # type: ignore[attr-defined]
            ctypes.windll.kernel32.SetPriorityClass(handle, 0x00004000)  # BELOW_NORMAL_PRIORITY_CLASS
        elif hasattr(os, "nice"):
            os.nice(10)
    except Exception:
        pass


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


def _punctuation_pause_ms(chunk_text: str, base_pause_ms: int, is_para_end: bool) -> int:
    if is_para_end:
        return int(round(base_pause_ms * 1.8))
    stripped = chunk_text.rstrip(" \"')]}»”’")
    if stripped.endswith(("?", "!")):
        return int(round(base_pause_ms * 1.3))
    return int(round(base_pause_ms * 1.0))


def split_script_segments(
    text: str,
    base_pause_ms: int = 420,
    max_chars: int = 240,
    merge_target: int = 160,
) -> list[dict]:
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return []
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n+", cleaned) if p.strip()]
    segments: list[dict] = []

    for para_idx, para in enumerate(paragraphs):
        parts = PAUSE_TAG_RE.split(para)
        para_start = len(segments)
        i = 0
        while i < len(parts):
            raw_piece = (parts[i] or "").strip()
            explicit_ms: int | None = None
            if i + 2 < len(parts):
                explicit_ms = _parse_pause_ms(parts[i + 1], parts[i + 2])

            if raw_piece:
                single = re.sub(r"\s+", " ", raw_piece).strip()
                sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", single) if s.strip()]
                grouped: list[str] = []
                for sent in sentences:
                    for sub in _split_long_sentence(sent, max_chars):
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
                    is_last = g_idx == len(grouped) - 1
                    pause_after = _punctuation_pause_ms(ch, base_pause_ms, False)
                    if is_last and explicit_ms is not None:
                        pause_after = explicit_ms
                    segments.append(
                        {
                            "text": ch,
                            "pause_after_ms": pause_after,
                            "explicit_pause": bool(is_last and explicit_ms is not None),
                        }
                    )
            elif explicit_ms is not None and segments:
                segments[-1]["pause_after_ms"] = explicit_ms
                segments[-1]["explicit_pause"] = True
            i += 3

        if para_idx < len(paragraphs) - 1 and len(segments) > para_start and not segments[-1]["explicit_pause"]:
            segments[-1]["pause_after_ms"] = _punctuation_pause_ms(segments[-1]["text"], base_pause_ms, True)

    if segments and not segments[-1]["explicit_pause"]:
        segments[-1]["pause_after_ms"] = 0
    return segments


def _configure_bundled_espeak() -> tuple[str | None, str | None]:
    lib_path: str | None = None
    data_path: str | None = None
    try:
        import espeakng_loader

        if hasattr(espeakng_loader, "make_library_available"):
            try:
                espeakng_loader.make_library_available()
            except Exception:
                pass
        if hasattr(espeakng_loader, "get_library_path"):
            lib_path = str(espeakng_loader.get_library_path())
        if hasattr(espeakng_loader, "get_data_path"):
            data_path = str(espeakng_loader.get_data_path())
            os.environ["ESPEAK_DATA_PATH"] = data_path
    except Exception:
        return None, None

    try:
        from phonemizer.backend.espeak.wrapper import EspeakWrapper

        if lib_path and hasattr(EspeakWrapper, "set_library"):
            EspeakWrapper.set_library(lib_path)
        if data_path and hasattr(EspeakWrapper, "set_data_path"):
            EspeakWrapper.set_data_path(data_path)
    except Exception:
        pass
    return lib_path, data_path


def _prepare_cuda_dlls(ort) -> None:
    if os.name == "nt" and hasattr(os, "add_dll_directory"):
        raw = os.environ.get("STUDIO_CUDA_LIB_DIRS", "")
        for part in raw.split(os.pathsep):
            if part and Path(part).is_dir():
                try:
                    os.add_dll_directory(part)
                except OSError:
                    pass
    if hasattr(ort, "preload_dlls"):
        try:
            ort.preload_dlls(cuda=True, cudnn=True, msvc=(os.name == "nt"))
        except Exception:
            pass


def _probe_cuda_provider_error(ort) -> str:
    try:
        capi = Path(ort.__file__).parent / "capi"
        lib = capi / ("onnxruntime_providers_cuda.dll" if os.name == "nt" else "libonnxruntime_providers_cuda.so")
        if lib.is_file():
            ctypes.CDLL(str(lib))
    except OSError as exc:
        return str(exc)
    except Exception:
        pass
    return ""


def _load_kokoro(model_path: str, voices_path: str, threads: int, req_device: str):
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    lib_path, data_path = _configure_bundled_espeak()
    espeak_cfg = None
    if lib_path or data_path:
        try:
            from kokoro_onnx import EspeakConfig

            cfg_params = set(inspect.signature(EspeakConfig).parameters.keys())
            cfg_kw: dict = {}
            if lib_path and "lib_path" in cfg_params:
                cfg_kw["lib_path"] = lib_path
            if data_path and "data_path" in cfg_params:
                cfg_kw["data_path"] = data_path
            if cfg_kw:
                espeak_cfg = EspeakConfig(**cfg_kw)
        except Exception:
            espeak_cfg = None

    avail = list(ort.get_available_providers())
    has_cuda = "CUDAExecutionProvider" in avail
    want_cuda = req_device == "cuda" or (req_device == "auto" and has_cuda)
    if req_device == "cuda" and not has_cuda:
        raise RuntimeError(
            "GPU ONNX runtime (CUDAExecutionProvider) is not installed. Click 'Enable GPU' in Voice Studio Lite or switch to CPU."
        )

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = max(1, int(threads))
    sess_opts.inter_op_num_threads = 1
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

    actual_device = "cpu"
    if hasattr(Kokoro, "from_session"):
        session = None
        if want_cuda:
            _prepare_cuda_dlls(ort)
            try:
                session = ort.InferenceSession(
                    model_path,
                    providers=["CUDAExecutionProvider", "CPUExecutionProvider"],
                    sess_options=sess_opts,
                )
                active_provs = list(session.get_providers())
                if "CUDAExecutionProvider" in active_provs:
                    actual_device = "cuda"
                elif req_device == "cuda":
                    diag = _probe_cuda_provider_error(ort)
                    suffix = f" ({diag})" if diag else ""
                    raise RuntimeError(f"ONNX CUDAExecutionProvider failed to initialize{suffix}. Click 'Enable GPU' or switch to CPU.")
                else:
                    emit("progress", stage="loading", percent=13.0, detail="CUDA unavailable — falling back to CPU ONNX...")
            except Exception as exc:
                if req_device == "cuda":
                    if "CUDAExecutionProvider" in str(exc):
                        raise
                    raise RuntimeError(f"CUDA initialization failed: {exc}") from exc
                emit("progress", stage="loading", percent=13.0, detail="CUDA init failed — falling back to CPU ONNX...")
                session = None

        if session is None:
            session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"], sess_options=sess_opts)
            actual_device = "cpu"

        sig = set(inspect.signature(Kokoro.from_session).parameters.keys())
        kw: dict = {}
        if espeak_cfg is not None and "espeak_config" in sig:
            kw["espeak_config"] = espeak_cfg
        return Kokoro.from_session(session, voices_path, **kw), actual_device

    if want_cuda:
        _prepare_cuda_dlls(ort)
        os.environ["ONNX_PROVIDER"] = "CUDAExecutionProvider"
        actual_device = "cuda" if has_cuda else "cpu"
    else:
        os.environ["ONNX_PROVIDER"] = "CPUExecutionProvider"
    sig = set(inspect.signature(Kokoro.__init__).parameters.keys())
    kw = {}
    if espeak_cfg is not None and "espeak_config" in sig:
        kw["espeak_config"] = espeak_cfg
    return Kokoro(model_path, voices_path, **kw), actual_device


def _synth_piper_chunk(voice, text: str, speed: float, np_mod):
    length_scale = max(0.6, min(1.6, 1.0 / max(0.5, float(speed))))
    syn_cfg = None
    try:
        from piper.config import SynthesisConfig

        syn_cfg = SynthesisConfig(length_scale=length_scale)
    except Exception:
        try:
            from piper import SynthesisConfig  # type: ignore

            syn_cfg = SynthesisConfig(length_scale=length_scale)
        except Exception:
            syn_cfg = None

    if hasattr(voice, "synthesize_wav"):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            if syn_cfg is not None:
                voice.synthesize_wav(text, wf, syn_config=syn_cfg)
            else:
                voice.synthesize_wav(text, wf)
        buf.seek(0)
        with wave.open(buf, "rb") as rf:
            sr = int(rf.getframerate())
            raw = rf.readframes(rf.getnframes())
        arr = np_mod.frombuffer(raw, dtype=np_mod.int16).astype(np_mod.float32) / 32768.0
        return arr, sr

    # Legacy piper-tts API returning raw int16 chunks or AudioChunk objects
    sr = int(getattr(getattr(voice, "config", None), "sample_rate", 22050))
    pieces = []
    gen_sig = set(inspect.signature(voice.synthesize).parameters.keys())
    if syn_cfg is not None and "syn_config" in gen_sig:
        stream = voice.synthesize(text, syn_config=syn_cfg)
    elif "length_scale" in gen_sig:
        stream = voice.synthesize(text, length_scale=length_scale)
    else:
        stream = voice.synthesize(text)
    for item in stream:
        raw = item.audio_int16_bytes if hasattr(item, "audio_int16_bytes") else bytes(item)
        if hasattr(item, "sample_rate"):
            sr = int(item.sample_rate)
        pieces.append(np_mod.frombuffer(raw, dtype=np_mod.int16).astype(np_mod.float32) / 32768.0)
    if not pieces:
        return np_mod.zeros(0, dtype=np_mod.float32), sr
    return np_mod.concatenate(pieces), sr


def run_generate(args: argparse.Namespace) -> None:
    import numpy as np
    import soundfile as sf

    t_start = time.time()
    text = Path(args.text_file).read_text(encoding="utf-8").strip()
    segments = split_script_segments(text, base_pause_ms=int(args.pause_ms))
    if not segments:
        raise RuntimeError("Input script is empty after cleanup.")

    backend = args.backend
    req_device = (args.device or "auto").strip().lower()
    threads = max(1, int(args.threads))
    speed = float(args.speed)
    model = None
    sample_rate = 24000
    actual_device = "cpu"

    try:
        if backend == "kokoro":
            emit("progress", stage="loading", percent=10.0, detail=f"Loading Kokoro ONNX ({req_device.upper()})...")
            model, actual_device = _load_kokoro(args.model_file, args.voices_file, threads, req_device)
        else:
            import onnxruntime as ort

            has_cuda = "CUDAExecutionProvider" in list(ort.get_available_providers())
            want_cuda = req_device == "cuda" or (req_device == "auto" and has_cuda)
            if req_device == "cuda" and not has_cuda:
                raise RuntimeError("GPU ONNX runtime is not installed. Click 'Enable GPU' or switch to CPU.")
            emit("progress", stage="loading", percent=10.0, detail=f"Loading Piper ONNX ({'GPU' if want_cuda else f'CPU · {threads}T'})...")
            try:
                from piper import PiperVoice
            except ImportError:
                from piper.voice import PiperVoice  # type: ignore

            cfg_path = args.config_file or f"{args.model_file}.json"
            load_sig = set(inspect.signature(PiperVoice.load).parameters.keys())
            load_kw: dict = {}
            if "config_path" in load_sig and Path(cfg_path).is_file():
                load_kw["config_path"] = cfg_path
            if want_cuda and "use_cuda" in load_sig:
                _prepare_cuda_dlls(ort)
                try:
                    model = PiperVoice.load(args.model_file, use_cuda=True, **load_kw)
                    actual_device = "cuda"
                except Exception as exc:
                    if req_device == "cuda":
                        raise RuntimeError(f"Piper CUDA init failed: {exc}") from exc
                    emit("progress", stage="loading", percent=13.0, detail="Piper CUDA init failed — falling back to CPU...")
                    model = PiperVoice.load(args.model_file, use_cuda=False, **load_kw)
                    actual_device = "cpu"
            else:
                model = PiperVoice.load(args.model_file, **load_kw)
                actual_device = "cpu"

        dev_label = "GPU" if actual_device == "cuda" else f"CPU · {threads}T"
        audio_parts: list[np.ndarray] = []
        total = len(segments)
        for idx, seg in enumerate(segments, start=1):
            pct = 18.0 + ((idx - 1) / total) * 74.0
            emit(
                "progress",
                stage="generating",
                percent=round(pct, 1),
                detail=f"Chunk {idx}/{total} · Synthesizing ({dev_label})...",
                chunk_index=idx,
                chunk_total=total,
            )
            if backend == "kokoro":
                samples, sr = model.create(seg["text"], voice=args.voice, speed=speed, lang=args.lang)
                sample_rate = int(sr)
                arr = np.asarray(samples, dtype=np.float32)
            else:
                arr, sr = _synth_piper_chunk(model, seg["text"], speed, np)
                sample_rate = int(sr)

            arr = np.squeeze(arr)
            if arr.ndim > 1:
                arr = arr[0]
            arr = np.nan_to_num(arr, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)
            if arr.size == 0:
                continue

            fade_n = max(1, int(sample_rate * 0.010))
            if arr.size > fade_n * 2:
                ramp = np.linspace(0.0, 1.0, fade_n, dtype=np.float32)
                arr[:fade_n] *= ramp
                arr[-fade_n:] *= ramp[::-1]
            audio_parts.append(arr)

            pause_ms = int(seg.get("pause_after_ms", 0))
            if pause_ms > 0:
                gap_n = int(round(sample_rate * (pause_ms / 1000.0)))
                if gap_n > 0:
                    audio_parts.append(np.zeros(gap_n, dtype=np.float32))

        if not audio_parts:
            raise RuntimeError("No audio samples were generated from the input script.")

        emit("progress", stage="mastering", percent=93.0, detail="Stitching chunks...")
        full_audio = np.concatenate(audio_parts) if len(audio_parts) > 1 else audio_parts[0]
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(out_path), full_audio, sample_rate, subtype="PCM_16")

        duration_sec = round(float(full_audio.size) / float(sample_rate), 2)
        elapsed_sec = round(time.time() - t_start, 1)
        emit(
            "done",
            output=str(out_path),
            sample_rate=sample_rate,
            duration=duration_sec,
            chunks=total,
            elapsed_sec=elapsed_sec,
            threads=threads,
            device=actual_device,
        )
    finally:
        if model is not None:
            del model
        gc.collect()


def main() -> None:
    parser = argparse.ArgumentParser(description="Fstudio Voice Studio Lite (CPU ONNX) Worker")
    parser.add_argument("--backend", choices=["kokoro", "piper"], required=True)
    parser.add_argument("--model-file", required=True)
    parser.add_argument("--voices-file", default="")
    parser.add_argument("--config-file", default="")
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--text-file", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--pause-ms", type=int, default=420)
    parser.add_argument("--speed", type=float, default=0.98)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--device", choices=["auto", "cuda", "cpu"], default="auto")
    parser.add_argument("--low-priority", action="store_true")
    args = parser.parse_args()

    t_str = str(max(1, int(args.threads)))
    for var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "ORT_NUM_THREADS"):
        os.environ[var] = t_str
    if args.device == "cpu":
        os.environ["ONNX_PROVIDER"] = "CPUExecutionProvider"
        if args.low_priority:
            _apply_low_priority()

    try:
        run_generate(args)
    except Exception as exc:
        emit("error", message=str(exc))
        sys.exit(1)


if __name__ == "__main__":
    main()
