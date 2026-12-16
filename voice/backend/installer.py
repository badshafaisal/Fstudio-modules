import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from backend.app.core.config import ROOT_DIR, settings
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env
from backend.app.shared.gpu_detect import probe_nvidia_gpu
from backend.app.shared.model_resolver import (
    ensure_model_category_dirs,
    get_chatterbox_target_dir,
    get_chatterbox_turbo_target_dir,
    list_installed_chatterbox_models,
)

MAIN_REPO_ID = "ResembleAI/chatterbox"
PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"
MARKER_FILENAME = ".fstudio_tts_ready.json"
WORKER_SCRIPT = Path(__file__).resolve().with_name("worker.py")
REQUIRED_MAIN_FILES = (
    "ve.safetensors",
    "t3_cfg.safetensors",
    "s3gen.safetensors",
    "tokenizer.json",
    "conds.pt",
)

MODULE_TO_PACKAGE = {
    "perth": "resemble-perth",
    "yaml": "pyyaml",
    "PIL": "pillow",
    "cv2": "opencv-python-headless",
    "sklearn": "scikit-learn",
    "scipy": "scipy",
    "einops": "einops",
    "tqdm": "tqdm",
    "pykakasi": "pykakasi==2.3.0",
    "spacy_pkuseg": "spacy-pkuseg",
}


def get_tts_marker_path() -> Path:
    return settings.venv_tts_dir / MARKER_FILENAME


def get_model_cache_dir() -> Path:
    return settings.resolved_cache_dir / "hf" / "hub" / "models--ResembleAI--chatterbox"


def is_engine_installed() -> bool:
    return settings.venv_tts_python_bin.is_file() and get_tts_marker_path().is_file()


def is_main_model_cached() -> bool:
    return len(list_installed_chatterbox_models()) > 0


def _dir_size_mb(path: Path, follow_symlinks: bool = False) -> float:
    if not path.is_dir():
        return 0.0
    total = 0
    seen_real: set[Path] = set()
    try:
        for root, _, files in os.walk(path):
            for name in files:
                fp = Path(root) / name
                try:
                    target = fp.resolve() if follow_symlinks else fp
                    if follow_symlinks:
                        if target in seen_real:
                            continue
                        seen_real.add(target)
                    total += target.stat().st_size
                except OSError:
                    pass
    except OSError:
        return 0.0
    return round(total / (1024 * 1024), 1)


def get_disk_usage_mb() -> dict:
    engine_mb = _dir_size_mb(settings.venv_tts_dir, follow_symlinks=False)
    model_mb = 0.0
    seen: set[Path] = set()
    for m in list_installed_chatterbox_models():
        p = Path(m["path"]).resolve()
        if p not in seen:
            seen.add(p)
            model_mb += _dir_size_mb(p, follow_symlinks=True)
    return {
        "engine_mb": engine_mb,
        "model_mb": round(model_mb, 1),
        "total_mb": round(engine_mb + model_mb, 1),
    }


def build_tts_env(hf_token: str = "") -> dict[str, str]:
    env = get_portable_env()
    hf_dir = settings.resolved_cache_dir / "hf"
    uv_dir = settings.resolved_cache_dir / "uv"
    py_dir = settings.resolved_runtime_dir / "python"
    models_root = ensure_model_category_dirs()
    hf_dir.mkdir(parents=True, exist_ok=True)
    uv_dir.mkdir(parents=True, exist_ok=True)

    env["STUDIO_MODELS_DIR"] = str(models_root)
    env["STUDIO_CHATTERBOX_DIR"] = str(get_chatterbox_target_dir())
    env["HF_HOME"] = str(hf_dir)
    env["UV_CACHE_DIR"] = str(uv_dir)
    env["UV_PYTHON_INSTALL_DIR"] = str(py_dir)
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if hf_token:
        env["HF_TOKEN"] = hf_token
    return env


def _run_step(
    job_id: str,
    cmd: list[str],
    env: dict[str, str],
    stage: str,
    start_pct: float,
    end_pct: float,
    detail: str,
) -> tuple[int, str]:
    job_queue.update(job_id, status="installing", stage=stage, percent=start_pct, detail=detail)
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
    tail_lines: list[str] = []
    step_pct = start_pct
    try:
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            if job_queue.is_cancelled(job_id):
                terminate_subprocess(proc)
                return -1, "Cancelled by user."
            line = raw_line.strip()
            if not line:
                continue
            tail_lines.append(line)
            if len(tail_lines) > 30:
                tail_lines.pop(0)

            if line.startswith("{") and line.endswith("}"):
                try:
                    ev = json.loads(line)
                    if ev.get("event") == "progress":
                        sub_pct = float(ev.get("percent", 0.0))
                        mapped = start_pct + (end_pct - start_pct) * (sub_pct / 100.0)
                        job_queue.update(
                            job_id,
                            percent=round(min(end_pct, mapped), 1),
                            detail=ev.get("detail") or detail,
                        )
                        continue
                    if ev.get("event") == "error":
                        tail_lines.append(str(ev.get("message", "")))
                        continue
                except json.JSONDecodeError:
                    pass

            if step_pct < end_pct - 1.5:
                step_pct = min(end_pct - 1.5, step_pct + 0.6)
                short_line = line[:96]
                job_queue.update(job_id, percent=round(step_pct, 1), detail=short_line)

        rc = proc.wait()
        return rc, "\n".join(tail_lines[-8:])
    finally:
        job_queue.set_proc(job_id, None)


def run_install_engine_job(
    job_id: str,
    hf_token: str = "",
    *,
    download_model: bool = True,
    manage_job_state: bool = True,
    model_variant: str = "main",
) -> None:
    """Install isolated PyTorch CUDA 12.4 + Chatterbox into runtime/venv-tts/ and optional Main/Turbo weights."""
    variant = "turbo" if str(model_variant).strip().lower() == "turbo" else "main"
    variant_label = "Chatterbox Turbo (350M)" if variant == "turbo" else "Chatterbox Main (500M)"
    try:
        gpu = probe_nvidia_gpu()
        if not gpu["eligible"]:
            raise RuntimeError(gpu["message"])

        uv_bin = settings.uv_bin
        if not uv_bin.is_file():
            raise RuntimeError("Portable uv binary not found in runtime/bin. Run install.sh / install.bat first.")

        req_local = Path(__file__).resolve().with_name("requirements-tts.txt")
        req_tts = req_local if req_local.is_file() else (ROOT_DIR / "backend" / "requirements-tts.txt")
        if not req_tts.is_file():
            raise RuntimeError("requirements-tts.txt is missing.")

        env = build_tts_env(hf_token)
        if variant == "turbo":
            env["STUDIO_CHATTERBOX_DIR"] = str(get_chatterbox_turbo_target_dir())
        venv_dir = settings.venv_tts_dir
        py_bin = settings.venv_tts_python_bin

        # Fast-resume: if PyTorch + chatterbox-tts are already installed, skip runtime install
        if is_engine_installed():
            if not download_model:
                return
            rc, out = _run_step(
                job_id,
                [str(py_bin), str(WORKER_SCRIPT), "--action", "download", "--variant", variant],
                env,
                stage="model",
                start_pct=10.0,
                end_pct=99.0,
                detail=f"Downloading {variant_label} weights (~3.0 GB)...",
            )
            if rc != 0:
                raise RuntimeError(out or f"Failed to download {variant_label} weights.")
            marker_data = {
                "engine": "chatterbox-main",
                "installed_at": time.time(),
                "gpu_name": gpu["gpu_name"],
                "vram_mb": gpu["vram_mb"],
                "pytorch_index": PYTORCH_CU124_INDEX,
            }
            get_tts_marker_path().write_text(json.dumps(marker_data, indent=2), encoding="utf-8")
            job_queue.update(
                job_id,
                status="completed",
                stage="ready",
                percent=100.0,
                detail="Chatterbox Main (500M) GPU Voice Engine is ready!",
            )
            return

        # Step 1: Create isolated relocatable Python 3.12 venv using existing portable Python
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
                stage="venv",
                start_pct=4.0,
                end_pct=14.0,
                detail="Creating isolated Python 3.12 voice environment (runtime/venv-tts)...",
            )
            if rc != 0:
                raise RuntimeError(f"Failed to create runtime/venv-tts: {out}")

        # Step 2: Install PyTorch 2.6.0 + TorchAudio 2.6.0 CUDA 12.4 with --no-cache
        rc, out = _run_step(
            job_id,
            [
                str(uv_bin),
                "pip",
                "install",
                "--no-cache",
                "--python",
                str(py_bin),
                "torch==2.6.0",
                "torchaudio==2.6.0",
                "--index-url",
                PYTORCH_CU124_INDEX,
            ],
            env,
            stage="pytorch",
            start_pct=15.0,
            end_pct=56.0,
            detail="Installing PyTorch 2.6 + TorchAudio (CUDA 12.4, zero cache bloat)...",
        )
        if rc != 0:
            raise RuntimeError(f"PyTorch CUDA installation failed: {out}")

        # Step 3: Install lean dependencies
        rc, out = _run_step(
            job_id,
            [
                str(uv_bin),
                "pip",
                "install",
                "--no-cache",
                "--python",
                str(py_bin),
                "-r",
                str(req_tts),
            ],
            env,
            stage="deps",
            start_pct=57.0,
            end_pct=72.0,
            detail="Installing lean Chatterbox runtime libraries...",
        )
        if rc != 0:
            raise RuntimeError(f"Voice library installation failed: {out}")

        # Step 4: Install chatterbox-tts without unnecessary Gradio/multilingual extras
        rc, out = _run_step(
            job_id,
            [
                str(uv_bin),
                "pip",
                "install",
                "--no-cache",
                "--no-deps",
                "--python",
                str(py_bin),
                "chatterbox-tts",
            ],
            env,
            stage="chatterbox",
            start_pct=73.0,
            end_pct=79.0,
            detail="Installing chatterbox-tts core package...",
        )
        if rc != 0:
            raise RuntimeError(f"chatterbox-tts install failed: {out}")

        # Step 5: Verify CUDA + ChatterboxTTS Main import
        verify_code = (
            "import torch; "
            "assert torch.cuda.is_available(), 'CUDA unavailable in PyTorch'; "
            "from chatterbox.tts import ChatterboxTTS; "
            "print('OK', torch.__version__, torch.cuda.get_device_name(0))"
        )
        for attempt in range(4):
            rc, out = _run_step(
                job_id,
                [str(py_bin), "-c", verify_code],
                env,
                stage="verify",
                start_pct=80.0,
                end_pct=85.0,
                detail="Verifying PyTorch CUDA & Chatterbox Main...",
            )
            if rc == 0:
                break
            match = re.search(r"No module named ['\"]([^'\"]+)['\"]", out)
            if match and attempt < 3:
                mod = match.group(1).split(".")[0]
                pkg = MODULE_TO_PACKAGE.get(mod, mod)
                rc_fix, out_fix = _run_step(
                    job_id,
                    [str(uv_bin), "pip", "install", "--no-cache", "--python", str(py_bin), pkg],
                    env,
                    stage="verify",
                    start_pct=81.0,
                    end_pct=84.0,
                    detail=f"Installing required helper package: {pkg}...",
                )
                if rc_fix != 0:
                    raise RuntimeError(f"Missing dependency '{pkg}' failed to install: {out_fix}")
                continue
            raise RuntimeError(f"Chatterbox Main verification failed: {out}")

        marker_data = {
            "engine": "chatterbox-main",
            "installed_at": time.time(),
            "gpu_name": gpu["gpu_name"],
            "vram_mb": gpu["vram_mb"],
            "pytorch_index": PYTORCH_CU124_INDEX,
        }
        get_tts_marker_path().write_text(json.dumps(marker_data, indent=2), encoding="utf-8")

        # Step 6: Auto-download Chatterbox Main 500M weights (skipped when Studio Manager handles model checkbox)
        if not download_model:
            return
        rc, out = _run_step(
            job_id,
            [str(py_bin), str(WORKER_SCRIPT), "--action", "download", "--variant", variant],
            env,
            stage="model",
            start_pct=86.0,
            end_pct=99.0,
            detail=f"Downloading {variant_label} weights (~3.0 GB)...",
        )
        if rc != 0:
            raise RuntimeError(out or "Failed to download Chatterbox Main model weights.")

        if manage_job_state:
            job_queue.update(
                job_id,
                status="completed",
                stage="ready",
                percent=100.0,
                detail="Chatterbox Main (500M) GPU Voice Engine is ready!",
            )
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


def _remove_model_blobs(model_dir: Path) -> None:
    """Safely remove a model's repo directory AND any linked blob files inside cache/hf/hub/blobs."""
    hub_dir = settings.resolved_cache_dir / "hf" / "hub"
    snapshots = model_dir / "snapshots"
    linked_targets: list[Path] = []
    if snapshots.is_dir():
        for root, _, files in os.walk(snapshots):
            for name in files:
                fp = Path(root) / name
                try:
                    if fp.is_symlink():
                        resolved = fp.resolve()
                        if hub_dir in resolved.parents:
                            linked_targets.append(resolved)
                except OSError:
                    pass
    if model_dir.exists():
        shutil.rmtree(model_dir, ignore_errors=True)
    for blob in linked_targets:
        try:
            if blob.is_file():
                blob.unlink(missing_ok=True)
        except OSError:
            pass


def uninstall_voice_engine() -> dict:
    """Remove runtime/venv-tts and Chatterbox HF cache to reclaim full disk space."""
    freed = get_disk_usage_mb()
    venv_dir = settings.venv_tts_dir
    if venv_dir.exists():
        shutil.rmtree(venv_dir, ignore_errors=True)

    _remove_model_blobs(get_model_cache_dir())
    # Also remove any legacy turbo cache if present
    _remove_model_blobs(settings.resolved_cache_dir / "hf" / "hub" / "models--ResembleAI--chatterbox-turbo")

    return {
        "uninstalled": True,
        "freed_mb": freed["total_mb"],
    }
