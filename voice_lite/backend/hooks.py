from .installer import is_lite_runtime_installed, run_install_lite_runtime_job


def install_runtime(job_id: str, hf_token: str = "", proxy: str = "") -> None:
    """Install isolated CPU ONNX TTS runtime (venv-tts-cpu) inside Studio Manager's install flow."""
    if is_lite_runtime_installed():
        return
    run_install_lite_runtime_job(
        job_id,
        proxy=proxy,
        manage_job_state=False,
    )
