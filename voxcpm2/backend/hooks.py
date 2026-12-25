"""Lifecycle hooks for Studio Manager install/uninstall of VoxCPM2 Studio."""
from .installer import is_engine_installed, run_install_engine_job


def install_runtime(job_id: str, hf_token: str = "", proxy: str = "") -> None:
    """Install isolated runtime/venv-voxcpm/ inside Studio Manager's install flow."""
    if is_engine_installed():
        return
    run_install_engine_job(
        job_id,
        hf_token=hf_token,
        download_model=False,
        manage_job_state=False,
    )
