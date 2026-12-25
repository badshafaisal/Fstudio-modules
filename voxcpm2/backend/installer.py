"""Isolated runtime (runtime/venv-voxcpm/) & portable model installer for VoxCPM2 Studio."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from backend.app.core.config import settings
from backend.app.core.job_queue import job_queue, terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env
from backend.app.shared.gpu_detect import has_physical_nvidia_gpu, probe_nvidia_gpu
from backend.app.shared.model_resolver import (
    ensure_model_category_dirs,
    get_voxcpm_target_dir,
    list_installed_voxcpm_models,
)

VOXCPM2_REPO_ID = "openbmb/VoxCPM2"
VOXCPM15_REPO_ID = "openbmb/VoxCPM1.5"
PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"
PYTORCH_CPU_INDEX = "https://download.pytorch.org/whl/cpu"
MARKER_FILENAME = ".fstudio_voxcpm_ready.json"
WORKER_SCRIPT = Path(__file__).resolve().with_name("worker.py")
REQUIREMENTS_FILE = Path(__file__).resolve().with_name("requirements-voxcpm.txt")


def get_marker_path() -> Path:
    return settings.venv_voxcpm_dir / MARKER_FILENAME


def get_installed_voxcpm_version() -> str:
    sp = _site_packages_dir(settings.venv_voxcpm_dir)
    if not sp:
        return ""
    for d in sorted(sp.glob("voxcpm-*.dist-info")):
        name = d.name.removesuffix(".dist-info")
        if name.startswith("voxcpm-"):
            return name.split("voxcpm-", 1)[1]
    return ""


def is_voxcpm_v2_installed() -> bool:
    ver = get_installed_voxcpm_version()
    if not ver:
        return False
    try:
        return int(ver.split(".", 1)[0]) >= 2
    except ValueError:
        return False


def is_engine_installed() -> bool:
    return settings.venv_voxcpm_python_bin.is_file() and get_marker_path().is_file() and is_voxcpm_v2_installed()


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
    engine_mb = _dir_size_mb(settings.venv_voxcpm_dir, follow_symlinks=False)
    model_mb = 0.0
    seen: set[Path] = set()
    for m in list_installed_voxcpm_models():
        p = Path(m["path"]).resolve()
        if p not in seen:
            seen.add(p)
            model_mb += _dir_size_mb(p, follow_symlinks=True)
    return {
        "engine_mb": engine_mb,
        "model_mb": round(model_mb, 1),
        "total_mb": round(engine_mb + model_mb, 1),
    }


def build_voxcpm_env(hf_token: str = "", variant: str = "voxcpm2") -> dict[str, str]:
    env = get_portable_env()
    hf_dir = settings.resolved_cache_dir / "hf"
    uv_dir = settings.resolved_cache_dir / "uv"
    py_dir = settings.resolved_runtime_dir / "python"
    models_root = ensure_model_category_dirs()
    hf_dir.mkdir(parents=True, exist_ok=True)
    uv_dir.mkdir(parents=True, exist_ok=True)

    env["STUDIO_MODELS_DIR"] = str(models_root)
    env["STUDIO_VOXCPM_DIR"] = str(get_voxcpm_target_dir(variant))
    env["HF_HOME"] = str(hf_dir)
    env["UV_CACHE_DIR"] = str(uv_dir)
    env["UV_PYTHON_INSTALL_DIR"] = str(py_dir)
    # Prevent pypi.nvidia.com timeouts & I/O extraction errors on slower links / NTFS drives
    env["UV_HTTP_TIMEOUT"] = "300"
    env["UV_CONCURRENT_DOWNLOADS"] = "2"
    env["UV_CONCURRENT_INSTALLS"] = "2"
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if hf_token:
        env["HF_TOKEN"] = hf_token
    return env


def _cleanup_stale_uv_tmps() -> None:
    uv_dir = settings.resolved_cache_dir / "uv"
    if not uv_dir.is_dir():
        return
    for child in uv_dir.iterdir():
        if child.is_dir() and child.name.startswith(".tmp"):
            shutil.rmtree(child, ignore_errors=True)


def _site_packages_dir(venv_dir: Path) -> Path | None:
    if os.name == "nt":
        p = venv_dir / "Lib" / "site-packages"
        return p if p.is_dir() else None
    lib_dir = venv_dir / "lib"
    if not lib_dir.is_dir():
        return None
    for child in sorted(lib_dir.iterdir()):
        sp = child / "site-packages"
        if child.name.startswith("python") and sp.is_dir():
            return sp
    return None


def _hardlink_tree(src: Path, dst: Path) -> None:
    if src.is_dir() and not src.is_symlink():
        dst.mkdir(parents=True, exist_ok=True)
        for item in src.iterdir():
            _hardlink_tree(item, dst / item.name)
    else:
        if dst.exists() or dst.is_symlink():
            return
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.is_symlink():
            os.symlink(os.readlink(src), dst)
        else:
            os.link(src, dst)


_TORCH_REUSE_PREFIXES = (
    "torch",
    "torchaudio",
    "torio",
    "torchgen",
    "triton",
    "nvidia",
    "cusparselt",
    "functorch",
    "sympy",
    "mpmath",
    "networkx",
    "jinja2",
    "markupsafe",
    "filelock",
    "typing_extensions",
    "packaging",
)


def _try_reuse_existing_cuda_torch(target_venv: Path, target_py: Path, env: dict[str, str]) -> bool:
    """Zero-download, zero-extra-disk hardlink of torch+CUDA+triton from existing venv-tts (stays 100% isolated!)."""
    src_sp = _site_packages_dir(settings.venv_tts_dir)
    dst_sp = _site_packages_dir(target_venv)
    if not src_sp or not dst_sp:
        return False
    if not ((src_sp / "torch").is_dir() and (src_sp / "torchaudio").is_dir() and (src_sp / "nvidia").is_dir()):
        return False
    try:
        for entry in src_sp.iterdir():
            low = entry.name.lower()
            if any(low == p or low.startswith(f"{p}-") or low.startswith(f"{p}_") or low.startswith(f"{p}.") for p in _TORCH_REUSE_PREFIXES):
                _hardlink_tree(entry, dst_sp / entry.name)
        res = subprocess.run(
            [str(target_py), "-c", "import torch, torchaudio; assert torch.cuda.is_available(); print(torch.__version__)"],
            capture_output=True,
            text=True,
            env=env,
            timeout=30,
        )
        return res.returncode == 0
    except OSError:
        return False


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
                step_pct = min(end_pct - 1.5, step_pct + 0.5)
                job_queue.update(job_id, percent=round(step_pct, 1), detail=line[:96])

        rc = proc.wait()
        return rc, "\n".join(tail_lines[-10:])
    finally:
        job_queue.set_proc(job_id, None)


def run_install_engine_job(
    job_id: str,
    hf_token: str = "",
    *,
    download_model: bool = True,
    manage_job_state: bool = True,
    model_variant: str = "voxcpm2",
) -> None:
    """Install isolated PyTorch + voxcpm into runtime/venv-voxcpm/ and optional VoxCPM2/1.5 weights."""
    variant = "voxcpm1.5" if str(model_variant).strip().lower() in {"voxcpm1.5", "1.5", "v1.5"} else "voxcpm2"
    v_label = "VoxCPM 1.5 (800M)" if variant == "voxcpm1.5" else "VoxCPM2 (2B · 48kHz)"
    try:
        uv_bin = settings.uv_bin
        if not uv_bin.is_file():
            raise RuntimeError("Portable uv binary not found in runtime/bin. Run install.sh / install.bat first.")
        if not REQUIREMENTS_FILE.is_file():
            raise RuntimeError("requirements-voxcpm.txt is missing.")

        gpu = probe_nvidia_gpu()
        use_cuda_torch = bool(gpu.get("eligible") or has_physical_nvidia_gpu())
        torch_index = PYTORCH_CU124_INDEX if use_cuda_torch else PYTORCH_CPU_INDEX

        _cleanup_stale_uv_tmps()
        env = build_voxcpm_env(hf_token, variant=variant)
        venv_dir = settings.venv_voxcpm_dir
        py_bin = settings.venv_voxcpm_python_bin
        was_installed = is_engine_installed()

        if not was_installed:
            # Step 1: Create isolated Python 3.12 venv
            if not py_bin.is_file():
                rc, out = _run_step(
                    job_id,
                    [str(uv_bin), "venv", str(venv_dir), "--python", "3.12", "--relocatable"],
                    env,
                    stage="venv",
                    start_pct=2.0,
                    end_pct=10.0,
                    detail="Creating isolated Python 3.12 VoxCPM2 environment...",
                )
                if rc != 0:
                    raise RuntimeError(out or "Failed to create runtime/venv-voxcpm.")

            # Step 2: Reuse existing PyTorch 2.6 CUDA via zero-copy hardlink (saves 2.6 GB download + 5.5 GB disk!)
            reused_torch = False
            if use_cuda_torch:
                job_queue.update(
                    job_id,
                    status="installing",
                    stage="torch",
                    percent=14.0,
                    detail="Checking existing PyTorch CUDA runtime for instant zero-copy reuse...",
                )
                reused_torch = _try_reuse_existing_cuda_torch(venv_dir, py_bin, env)
                if reused_torch:
                    job_queue.update(
                        job_id,
                        percent=48.0,
                        detail="Reused local PyTorch 2.6 CUDA (saved 2.6 GB download & 5.5 GB disk)!",
                    )

            if not reused_torch:
                rc, out = _run_step(
                    job_id,
                    [
                        str(uv_bin),
                        "pip",
                        "install",
                        "--python",
                        str(py_bin),
                        "--index-url",
                        torch_index,
                        "torch==2.6.0",
                        "torchaudio==2.6.0",
                    ],
                    env,
                    stage="torch",
                    start_pct=10.0,
                    end_pct=48.0,
                    detail=f"Installing PyTorch 2.6 ({'CUDA 12.4' if use_cuda_torch else 'CPU'})...",
                )
                if rc != 0:
                    raise RuntimeError(out or "Failed to install PyTorch in venv-voxcpm.")

            # Step 3: Install voxcpm>=2.0.0 + audio dependencies (pin ONLY torch/torchaudio so fsspec/datasets resolve freely!)
            constraints_file = venv_dir / ".fstudio_torch_constraints.txt"
            pip_cmd = [
                str(uv_bin),
                "pip",
                "install",
                "--python",
                str(py_bin),
                "--upgrade-package",
                "voxcpm",
            ]
            if use_cuda_torch:
                pip_cmd.extend([
                    "--extra-index-url",
                    PYTORCH_CU124_INDEX,
                    "--index-strategy",
                    "unsafe-best-match",
                ])
                if reused_torch:
                    constraints_file.write_text("torch==2.6.0+cu124\ntorchaudio==2.6.0+cu124\n", encoding="utf-8")
                    pip_cmd.extend(["-c", str(constraints_file)])
            pip_cmd.extend(["-r", str(REQUIREMENTS_FILE)])
            rc, out = _run_step(
                job_id,
                pip_cmd,
                env,
                stage="voxcpm",
                start_pct=48.0,
                end_pct=68.0 if download_model else 96.0,
                detail="Installing OpenBMB voxcpm>=2.0.0 engine & dependencies...",
            )
            if rc != 0:
                raise RuntimeError(out or "Failed to install voxcpm>=2.0.0 package.")

            # Quick import & version sanity verify (MUST be voxcpm >= 2.0.0!)
            rc, out = _run_step(
                job_id,
                [
                    str(py_bin),
                    "-c",
                    "import importlib.metadata, torch, voxcpm, soundfile; "
                    "v = importlib.metadata.version('voxcpm'); "
                    "assert int(v.split('.')[0]) >= 2, f'Expected voxcpm>=2.0.0, got {v}'; "
                    "print('VOXCPM_READY', v, torch.__version__)",
                ],
                env,
                stage="verify",
                start_pct=68.0 if download_model else 96.0,
                end_pct=70.0 if download_model else 99.0,
                detail="Verifying VoxCPM 2.x runtime imports...",
            )
            if rc != 0:
                raise RuntimeError(out or "VoxCPM runtime import verification failed.")

            marker_data = {
                "engine": "voxcpm2",
                "installed_at": time.time(),
                "cuda_build": use_cuda_torch,
                "gpu_name": gpu.get("gpu_name", ""),
                "vram_mb": gpu.get("vram_mb", 0),
                "pytorch_index": torch_index,
            }
            get_marker_path().write_text(json.dumps(marker_data, indent=2), encoding="utf-8")

        if download_model:
            start_dl = 10.0 if was_installed else 70.0
            rc, out = _run_step(
                job_id,
                [str(py_bin), str(WORKER_SCRIPT), "--action", "download", "--variant", variant],
                env,
                stage="model",
                start_pct=start_dl,
                end_pct=99.0,
                detail=f"Downloading {v_label} weights into models/voice/...",
            )
            if rc != 0:
                raise RuntimeError(out or f"Failed to download {v_label} weights.")

        if manage_job_state:
            job_queue.update(
                job_id,
                status="completed",
                stage="ready",
                percent=100.0,
                detail=f"{v_label} Studio Engine is ready!",
            )
    except Exception as exc:
        if manage_job_state:
            status = "cancelled" if job_queue.is_cancelled(job_id) else "error"
            job_queue.update(job_id, status=status, stage=status, error=str(exc), detail=str(exc))
        else:
            raise
    finally:
        if manage_job_state:
            job_queue.finish_cleanup(job_id)


def uninstall_voxcpm_engine(*, remove_models: bool = True) -> dict:
    freed_mb = get_disk_usage_mb()["total_mb"] if remove_models else get_disk_usage_mb()["engine_mb"]
    if settings.venv_voxcpm_dir.exists():
        shutil.rmtree(settings.venv_voxcpm_dir, ignore_errors=True)
    if remove_models:
        for m in list_installed_voxcpm_models():
            p = Path(m["path"])
            if p.is_dir() and not m.get("is_custom"):
                shutil.rmtree(p, ignore_errors=True)
    return {"freed_mb": round(freed_mb, 1)}
