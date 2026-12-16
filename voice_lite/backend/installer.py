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


def get_lite_venv_dir() -> Path:
    return settings.resolved_runtime_dir / VENV_NAME


def get_lite_python_bin() -> Path:
    return settings.resolve_venv_python(VENV_NAME)


def get_lite_marker_path() -> Path:
    return get_lite_venv_dir() / MARKER_FILENAME


def is_lite_runtime_installed() -> bool:
    return get_lite_python_bin().is_file() and get_lite_marker_path().is_file()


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


def run_install_lite_runtime_job(
    job_id: str,
    *,
    proxy: str = "",
    manage_job_state: bool = True,
) -> None:
    """Create relocatable runtime/venv-tts-cpu/ with ONNX Runtime, Kokoro, and Piper."""
    try:
        if is_lite_runtime_installed():
            if manage_job_state:
                job_queue.update(job_id, status="completed", percent=100.0, detail="Voice Lite CPU runtime is ready!")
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
                20.0,
                "Creating isolated CPU voice environment (runtime/venv-tts-cpu)...",
            )
            if rc != 0:
                raise RuntimeError(f"Failed to create runtime/{VENV_NAME}: {out}")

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
            22.0,
            84.0,
            "Installing ONNX Runtime, Kokoro & Piper (~120 MB)...",
        )
        if rc != 0:
            raise RuntimeError(f"Voice Lite package install failed: {out}")

        verify_code = (
            "import onnxruntime, numpy, soundfile, kokoro_onnx; "
            "print('OK', onnxruntime.__version__)"
        )
        rc, out = _run_step(
            job_id,
            [str(py_bin), "-c", verify_code],
            env,
            86.0,
            96.0,
            "Verifying ONNX & Kokoro imports...",
        )
        if rc != 0:
            raise RuntimeError(f"Voice Lite runtime verification failed: {out}")

        marker = {
            "engine": "voice-lite-onnx",
            "installed_at": time.time(),
            "packages": LITE_PACKAGES,
        }
        get_lite_marker_path().write_text(json.dumps(marker, indent=2), encoding="utf-8")

        if manage_job_state:
            job_queue.update(job_id, status="completed", percent=100.0, detail="Voice Lite CPU runtime is ready!")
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
