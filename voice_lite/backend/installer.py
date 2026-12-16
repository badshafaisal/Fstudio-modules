import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Any
import urllib.parse
import urllib.request
from backend.app.core.config import settings
from backend.app.core.database import get_app_setting
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env
from backend.app.shared.gpu_detect import probe_nvidia_gpu
from backend.app.shared.model_resolver import (
    ensure_model_category_dirs,
    get_category_dir,
    resolve_voice_model_dir,
)
from .voices_catalog import LITE_ENGINES, LITE_ENGINES_BY_ID

VENV_NAME = "venv-tts-cpu"
MARKER_FILENAME = ".fstudio_tts_cpu_ready.json"
WORKER_SCRIPT = Path(__file__).resolve().with_name("worker.py")
LITE_PACKAGES = [
    "onnxruntime",
    "kokoro-onnx",
    "espeakng-loader",
    "piper-tts",
    "soundfile",
    "numpy",
]
ONNX_GPU_SPEC = "onnxruntime-gpu>=1.21.0,<1.27.0"
GPU_CUDA_ABI = "cu12"
CUDA12_SUB_PACKAGES = [
    ("cublas", "nvidia-cublas-cu12"),
    ("cudnn", "nvidia-cudnn-cu12==9.*"),
    ("cuda_runtime", "nvidia-cuda-runtime-cu12"),
    ("cuda_nvrtc", "nvidia-cuda-nvrtc-cu12"),
    ("cufft", "nvidia-cufft-cu12"),
    ("curand", "nvidia-curand-cu12"),
    ("nvjitlink", "nvidia-nvjitlink-cu12"),
]


def get_lite_venv_dir() -> Path:
    return settings.resolved_runtime_dir / VENV_NAME


def get_lite_python_bin() -> Path:
    return settings.resolve_venv_python(VENV_NAME)


def get_lite_marker_path() -> Path:
    return get_lite_venv_dir() / MARKER_FILENAME


def is_lite_runtime_installed() -> bool:
    return get_lite_python_bin().is_file() and get_lite_marker_path().is_file()


def _site_packages_dir(venv_dir: Path) -> Path | None:
    if os.name == "nt":
        cand = venv_dir / "Lib" / "site-packages"
        return cand if cand.is_dir() else None
    lib_dir = venv_dir / "lib"
    if lib_dir.is_dir():
        for py_dir in sorted(lib_dir.glob("python3.*")):
            cand = py_dir / "site-packages"
            if cand.is_dir():
                return cand
    return None


def _discover_cuda_lib_dirs() -> list[str]:
    """Locate portable NVIDIA CUDA/cuDNN shared library folders in venv-tts-cpu and core venv."""
    dirs: list[str] = []
    seen: set[str] = set()
    for venv_dir in (get_lite_venv_dir(), settings.resolved_runtime_dir / "venv"):
        sp = _site_packages_dir(venv_dir)
        nv = (sp / "nvidia") if sp else None
        if not nv or not nv.is_dir():
            continue
        for sub in sorted(nv.iterdir(), key=lambda p: p.name):
            if not sub.is_dir():
                continue
            for leaf in ("bin", "lib"):
                cand = sub / leaf
                if cand.is_dir():
                    key = str(cand.resolve())
                    if key not in seen:
                        seen.add(key)
                        dirs.append(str(cand))
    return dirs


def _missing_cuda12_packages() -> list[str]:
    """Return only the CUDA 12 wheel packages not already provided by venv-tts-cpu or core venv."""
    present: set[str] = set()
    for venv_dir in (get_lite_venv_dir(), settings.resolved_runtime_dir / "venv"):
        sp = _site_packages_dir(venv_dir)
        nv = (sp / "nvidia") if sp else None
        if not nv or not nv.is_dir():
            continue
        for sub_name, _ in CUDA12_SUB_PACKAGES:
            sub = nv / sub_name
            if (sub / "lib").is_dir() or (sub / "bin").is_dir():
                present.add(sub_name)
    return [pkg for sub_name, pkg in CUDA12_SUB_PACKAGES if sub_name not in present]


def is_lite_gpu_runtime_installed() -> bool:
    if not is_lite_runtime_installed():
        return False
    try:
        data = json.loads(get_lite_marker_path().read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return bool(data.get("gpu_enabled")) and data.get("gpu_cuda_abi") == GPU_CUDA_ABI
    except Exception:
        pass
    return False


def resolve_engine_model_dir(engine_id: str) -> Path | None:
    spec = LITE_ENGINES_BY_ID.get(engine_id)
    if not spec:
        return None
    return resolve_voice_model_dir(spec["folder_name"], spec["required_files"])


def is_engine_model_installed(engine_id: str) -> bool:
    return resolve_engine_model_dir(engine_id) is not None


def _dir_size_mb(path: Path) -> float:
    if not path.is_dir():
        return 0.0
    total = 0
    try:
        for root, _, files in os.walk(path):
            for name in files:
                try:
                    total += (Path(root) / name).stat().st_size
                except OSError:
                    pass
    except OSError:
        return 0.0
    return round(total / (1024 * 1024), 1)


def get_lite_disk_usage_mb() -> dict[str, float]:
    runtime_mb = _dir_size_mb(get_lite_venv_dir())
    models_mb = 0.0
    seen: set[Path] = set()
    for spec in LITE_ENGINES:
        mdir = resolve_engine_model_dir(spec["id"])
        if mdir is not None and mdir.resolve() not in seen:
            seen.add(mdir.resolve())
            models_mb += _dir_size_mb(mdir)
    return {
        "runtime_mb": runtime_mb,
        "models_mb": round(models_mb, 1),
        "total_mb": round(runtime_mb + models_mb, 1),
    }


def _resolve_proxy(override: str = "") -> str:
    if override and override.strip():
        return override.strip()
    saved = get_app_setting("download_proxy", "").strip()
    return saved or settings.download_proxy.strip()


def build_lite_env(proxy: str = "") -> dict[str, str]:
    env = get_portable_env()
    uv_dir = settings.resolved_cache_dir / "uv"
    py_dir = settings.resolved_runtime_dir / "python"
    uv_dir.mkdir(parents=True, exist_ok=True)
    ensure_model_category_dirs()
    env["UV_CACHE_DIR"] = str(uv_dir)
    env["UV_PYTHON_INSTALL_DIR"] = str(py_dir)
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    cuda_dirs = _discover_cuda_lib_dirs()
    if cuda_dirs:
        env["STUDIO_CUDA_LIB_DIRS"] = os.pathsep.join(cuda_dirs)
        path_var = "PATH" if os.name == "nt" else "LD_LIBRARY_PATH"
        existing = env.get(path_var, "")
        joined = os.pathsep.join(cuda_dirs)
        env[path_var] = f"{joined}{os.pathsep}{existing}" if existing else joined
    if proxy:
        env["HTTP_PROXY"] = proxy
        env["HTTPS_PROXY"] = proxy
    return env


def _run_step(
    job_id: str,
    cmd: list[str],
    env: dict[str, str],
    start_pct: float,
    end_pct: float,
    detail: str,
) -> tuple[int, str]:
    job_queue.update(job_id, status="installing", percent=start_pct, detail=detail)
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
    )
    job_queue.set_proc(job_id, proc)
    tail: list[str] = []
    pct = start_pct
    try:
        assert proc.stdout is not None
        for raw in proc.stdout:
            if job_queue.is_cancelled(job_id):
                terminate_subprocess(proc)
                return -1, "Cancelled by user."
            line = raw.strip()
            if not line:
                continue
            tail.append(line)
            if len(tail) > 25:
                tail.pop(0)
            if pct < end_pct - 1.5:
                pct = min(end_pct - 1.5, pct + 1.2)
                job_queue.update(job_id, percent=round(pct, 1), detail=line[:96])
        return proc.wait(), "\n".join(tail[-8:])
    finally:
        job_queue.set_proc(job_id, None)


def _install_onnx_gpu_overlay(job_id: str, uv_bin: Path, py_bin: Path, env: dict[str, str], start_pct: float, end_pct: float) -> bool:
    """Swap CPU onnxruntime for onnxruntime-gpu + any missing CUDA 12 wheel libraries."""
    span = max(5.0, end_pct - start_pct)
    _run_step(
        job_id,
        [str(uv_bin), "pip", "uninstall", "--python", str(py_bin), "onnxruntime", "onnxruntime-gpu"],
        env,
        start_pct,
        start_pct + span * 0.15,
        "Clearing previous ONNX Runtime packages...",
    )
    gpu_pkgs = [ONNX_GPU_SPEC, *_missing_cuda12_packages()]
    rc, out = _run_step(
        job_id,
        [str(uv_bin), "pip", "install", "--no-cache", "--python", str(py_bin), *gpu_pkgs],
        env,
        start_pct + span * 0.16,
        end_pct - span * 0.15,
        f"Installing ONNX Runtime GPU (CUDA 12, {len(gpu_pkgs)} pkg)...",
    )
    if rc != 0:
        raise RuntimeError(f"ONNX Runtime GPU install failed: {out}")

    verify_env = build_lite_env(env.get("HTTPS_PROXY", ""))
    verify_py = (
        "import ctypes, os, pathlib, onnxruntime as ort; "
        "[os.add_dll_directory(p) for p in os.environ.get('STUDIO_CUDA_LIB_DIRS','').split(os.pathsep) if p and os.path.isdir(p) and os.name=='nt' and hasattr(os,'add_dll_directory')]; "
        "ort.preload_dlls(cuda=True, cudnn=True, msvc=(os.name=='nt')) if hasattr(ort,'preload_dlls') else None; "
        "prov = ort.get_available_providers(); print('ORT', ort.__version__, prov); "
        "assert 'CUDAExecutionProvider' in prov, f'Missing CUDAExecutionProvider: {prov}'; "
        "capi = pathlib.Path(ort.__file__).parent / 'capi'; "
        "lib = capi / ('onnxruntime_providers_cuda.dll' if os.name=='nt' else 'libonnxruntime_providers_cuda.so'); "
        "ctypes.CDLL(str(lib)) if lib.is_file() else None; print('CUDA_LIB_OK')"
    )
    rc, out = _run_step(
        job_id,
        [str(py_bin), "-c", verify_py],
        verify_env,
        end_pct - span * 0.12,
        end_pct,
        "Verifying ONNX CUDA 12 provider library...",
    )
    if rc != 0:
        raise RuntimeError(f"ONNX GPU verification failed: {out}")
    return True


def run_install_lite_runtime_job(
    job_id: str,
    *,
    proxy: str = "",
    enable_gpu: bool | None = None,
    manage_job_state: bool = True,
) -> None:
    """Create relocatable runtime/venv-tts-cpu/ with ONNX Runtime (GPU on CUDA PCs or CPU-only), Kokoro & Piper."""
    try:
        want_gpu = bool(probe_nvidia_gpu().get("eligible")) if enable_gpu is None else bool(enable_gpu and probe_nvidia_gpu().get("eligible"))
        if is_lite_runtime_installed():
            if want_gpu and not is_lite_gpu_runtime_installed():
                run_enable_lite_gpu_job(job_id, proxy=proxy, manage_job_state=manage_job_state)
                return
            if manage_job_state:
                job_queue.update(job_id, status="completed", percent=100.0, detail="Voice Lite runtime is ready!")
            return

        uv_bin = settings.uv_bin
        if not uv_bin.is_file():
            raise RuntimeError("Portable uv binary not found in runtime/bin. Run install.sh / install.bat first.")

        eff_proxy = _resolve_proxy(proxy)
        env = build_lite_env(eff_proxy)
        venv_dir = get_lite_venv_dir()
        py_bin = get_lite_python_bin()

        if not py_bin.is_file():
            rc, out = _run_step(
                job_id,
                [
                    str(uv_bin),
                    "venv",
                    str(venv_dir),
                    "--python",
                    "3.12",
                    "--python-preference",
                    "only-managed",
                    "--relocatable",
                ],
                env,
                6.0,
                16.0,
                "Creating isolated voice environment (runtime/venv-tts-cpu)...",
            )
            if rc != 0:
                raise RuntimeError(f"Failed to create runtime/{VENV_NAME}: {out}")

        base_end = 56.0 if want_gpu else 84.0
        rc, out = _run_step(
            job_id,
            [
                str(uv_bin),
                "pip",
                "install",
                "--no-cache",
                "--python",
                str(py_bin),
                *LITE_PACKAGES,
            ],
            env,
            18.0,
            base_end,
            "Installing ONNX Runtime, Kokoro & Piper (~120 MB)...",
        )
        if rc != 0:
            raise RuntimeError(f"Voice Lite package install failed: {out}")

        gpu_enabled = False
        if want_gpu:
            try:
                gpu_enabled = _install_onnx_gpu_overlay(job_id, uv_bin, py_bin, env, 58.0, 88.0)
            except Exception:
                # Re-ensure CPU onnxruntime if GPU wheel install failed mid-way
                _run_step(
                    job_id,
                    [str(uv_bin), "pip", "install", "--no-cache", "--python", str(py_bin), "onnxruntime"],
                    env,
                    80.0,
                    86.0,
                    "GPU overlay failed — keeping CPU ONNX Runtime...",
                )
                gpu_enabled = False

        verify_code = (
            "import onnxruntime, numpy, soundfile, kokoro_onnx; "
            "print('OK', onnxruntime.__version__, onnxruntime.get_available_providers())"
        )
        rc, out = _run_step(
            job_id,
            [str(py_bin), "-c", verify_code],
            build_lite_env(eff_proxy),
            89.0,
            96.0,
            "Verifying ONNX & Kokoro imports...",
        )
        if rc != 0:
            raise RuntimeError(f"Voice Lite runtime verification failed: {out}")

        marker = {
            "engine": "voice-lite-onnx",
            "gpu_enabled": gpu_enabled,
            "gpu_cuda_abi": GPU_CUDA_ABI if gpu_enabled else "",
            "installed_at": time.time(),
            "packages": [*LITE_PACKAGES, *([ONNX_GPU_SPEC] if gpu_enabled else [])],
        }
        get_lite_marker_path().write_text(json.dumps(marker, indent=2), encoding="utf-8")

        if manage_job_state:
            lbl = "GPU + CPU" if gpu_enabled else "CPU"
            job_queue.update(job_id, status="completed", percent=100.0, detail=f"Voice Lite ({lbl}) runtime is ready!")
    except Exception as exc:
        if not manage_job_state:
            raise
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Installation cancelled.")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail="Installation failed.")
    finally:
        if manage_job_state:
            job_queue.finish_cleanup(job_id)


def run_enable_lite_gpu_job(job_id: str, *, proxy: str = "", manage_job_state: bool = True) -> None:
    """Upgrade an existing CPU-only venv-tts-cpu to onnxruntime-gpu (keeps all models intact)."""
    try:
        gpu = probe_nvidia_gpu()
        if not gpu.get("eligible"):
            raise RuntimeError(gpu.get("message") or "No active NVIDIA CUDA GPU detected.")
        if not is_lite_runtime_installed():
            raise RuntimeError("Install Voice Lite runtime first.")
        uv_bin = settings.uv_bin
        if not uv_bin.is_file():
            raise RuntimeError("Portable uv binary not found in runtime/bin.")
        eff_proxy = _resolve_proxy(proxy)
        env = build_lite_env(eff_proxy)
        py_bin = get_lite_python_bin()
        try:
            _install_onnx_gpu_overlay(job_id, uv_bin, py_bin, env, 8.0, 96.0)
        except Exception:
            _run_step(job_id, [str(uv_bin), "pip", "install", "--no-cache", "--python", str(py_bin), "onnxruntime"], env, 90.0, 96.0, "Restoring CPU ONNX Runtime...")
            raise
        marker_path = get_lite_marker_path()
        try:
            data = json.loads(marker_path.read_text(encoding="utf-8"))
        except Exception:
            data = {"engine": "voice-lite-onnx"}
        data["gpu_enabled"] = True
        data["gpu_cuda_abi"] = GPU_CUDA_ABI
        data["gpu_enabled_at"] = time.time()
        marker_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
        if manage_job_state:
            job_queue.update(job_id, status="completed", percent=100.0, detail="ONNX GPU acceleration enabled!")
    except Exception as exc:
        if not manage_job_state:
            raise
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail="GPU enable failed")
    finally:
        if manage_job_state:
            job_queue.finish_cleanup(job_id)


def _find_existing_shared_file(filename: str) -> Path | None:
    """Reuse an already-downloaded voices-v1.0.bin from a sibling Kokoro folder if present."""
    if filename != "voices-v1.0.bin":
        return None
    voice_dir = get_category_dir("voice")
    for folder in ("kokoro-v1", "kokoro-v1-int8"):
        cand = voice_dir / folder / filename
        if cand.is_file() and cand.stat().st_size > 1024 * 1024:
            return cand
    return None


def run_download_engine_model_job(job_id: str, engine_id: str, proxy: str = "") -> None:
    """Download portable real model files for a Voice Lite engine into models/voice/<folder>/."""
    spec = LITE_ENGINES_BY_ID.get(engine_id)
    if not spec:
        job_queue.update(job_id, status="error", error=f"Unknown engine '{engine_id}'.")
        job_queue.finish_cleanup(job_id)
        return

    dest_dir = get_category_dir("voice") / spec["folder_name"]
    tmp_dir = dest_dir.parent / f".{dest_dir.name}.tmp"
    shutil.rmtree(tmp_dir, ignore_errors=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    try:
        eff_proxy = _resolve_proxy(proxy)
        handlers: list[Any] = []
        if eff_proxy:
            handlers.append(urllib.request.ProxyHandler({"http": eff_proxy, "https": eff_proxy}))
        opener = urllib.request.build_opener(*handlers)

        files = spec["files"]
        count = len(files)
        for idx, fspec in enumerate(files):
            fname = str(fspec["filename"])
            url = str(fspec["url"])
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme not in {"http", "https"}:
                raise RuntimeError(f"Unsupported model URL scheme: {url}")
            out_path = tmp_dir / fname
            p0 = 5.0 + (idx / count) * 90.0
            p1 = 5.0 + ((idx + 1) / count) * 90.0

            shared = _find_existing_shared_file(fname)
            if shared is not None and shared.parent.resolve() != dest_dir.resolve():
                job_queue.update(job_id, status="downloading", percent=round(p0, 1), detail=f"Copying local {fname}...")
                shutil.copy2(str(shared), str(out_path))
                continue

            req = urllib.request.Request(url, headers={"User-Agent": f"Fstudio/{settings.core_version}"})
            job_queue.update(job_id, status="downloading", percent=round(p0, 1), detail=f"Downloading {fname}...")
            with opener.open(req, timeout=120) as resp, out_path.open("wb") as out_f:
                total = int(resp.headers.get("Content-Length") or 0)
                done = 0
                span = max(0.5, p1 - p0)
                while True:
                    if job_queue.is_cancelled(job_id):
                        raise RuntimeError("Download cancelled by user.")
                    chunk = resp.read(1024 * 512)
                    if not chunk:
                        break
                    out_f.write(chunk)
                    done += len(chunk)
                    if total > 0:
                        pct = round(p0 + (done / total) * span, 1)
                        job_queue.update(
                            job_id,
                            percent=pct,
                            detail=f"Downloading {fname} ({done // (1024 * 1024)} / {total // (1024 * 1024)} MB)",
                        )

        missing = [rf for rf in spec["required_files"] if not ((tmp_dir / rf).is_file() and (tmp_dir / rf).stat().st_size > 0)]
        if missing:
            raise RuntimeError(f"Missing downloaded file(s): {', '.join(missing)}")

        if dest_dir.exists():
            shutil.rmtree(dest_dir, ignore_errors=True)
        tmp_dir.rename(dest_dir)
        job_queue.update(
            job_id,
            status="completed",
            percent=100.0,
            detail=f"{spec['short_label']} installed in models/voice/{spec['folder_name']}/",
        )
    except Exception as exc:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        if job_queue.is_cancelled(job_id):
            job_queue.update(job_id, status="cancelled", detail="Cancelled")
        else:
            job_queue.update(job_id, status="error", error=str(exc), detail=str(exc))
    finally:
        job_queue.finish_cleanup(job_id)


def uninstall_lite_runtime() -> dict[str, Any]:
    """Remove only runtime/venv-tts-cpu/ (leaves GPU venv-tts and models untouched)."""
    freed_mb = _dir_size_mb(get_lite_venv_dir())
    venv_dir = get_lite_venv_dir()
    if venv_dir.exists():
        shutil.rmtree(venv_dir, ignore_errors=True)
    return {"uninstalled": True, "freed_mb": freed_mb}
