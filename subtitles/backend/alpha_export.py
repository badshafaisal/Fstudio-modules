from functools import lru_cache
from pathlib import Path
import shutil
import subprocess
from typing import Callable
from backend.app.core.config import settings
from backend.app.core.job_queue import terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env, resolve_ffmpeg_exe
from .ass_builder import build_ass
from .draft_cache import filter_active_segments, resolve_effective_cue_style
from .fonts_service import stage_custom_fonts_into_dir
from .motion_math import contains_complex_script
from .rgba_renderer import iter_rgba_frames, pillow_supports_raqm
from .schemas import AlphaCodec, RenderEngine, SubtitleDraft, SubtitleStyleConfig
from .style_registry import style_triggers_rgba_engine


@lru_cache(maxsize=1)
def _supports_setparams_alpha_mode() -> bool:
    """Return True if portable FFmpeg supports setparams=alpha_mode (FFmpeg 7.1+)."""
    try:
        ffmpeg_exe = resolve_ffmpeg_exe()
        res = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-h", "filter=setparams"],
            capture_output=True,
            text=True,
            env=get_portable_env(),
            timeout=10,
        )
        return "alpha_mode" in (res.stdout or "")
    except Exception:
        return False


def _codec_args(alpha_codec: AlphaCodec) -> list[str]:
    if alpha_codec == "png_mov":
        return ["-c:v", "png", "-pix_fmt", "rgba", "-compression_level", "6"]
    if alpha_codec == "qtrle_mov":
        return ["-c:v", "qtrle", "-pix_fmt", "argb"]
    if alpha_codec == "prores_4444_compact":
        return [
            "-c:v", "prores_ks",
            "-profile:v", "4444",
            "-alpha_bits", "8",
            "-vendor", "apl0",
            "-qscale:v", "11",
            "-pix_fmt", "yuva444p10le",
        ]
    return [
        "-c:v", "prores_ks",
        "-profile:v", "4444",
        "-alpha_bits", "16",
        "-vendor", "apl0",
        "-qscale:v", "5",
        "-pix_fmt", "yuva444p10le",
    ]


def select_render_engine(
    draft: SubtitleDraft,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
    requested: RenderEngine = "auto",
) -> str:
    """
    Auto-select between 'rgba_pro' (Pillow+NumPy pixel-exact shader engine) and
    'ass_fast' (Multi-layer libass + HarfBuzz).
    """
    if requested in {"rgba_pro", "ass_fast"}:
        return requested

    active_segs, _, _ = filter_active_segments(draft)
    has_complex = any(contains_complex_script(s.text) for s in active_segs)
    if has_complex and not pillow_supports_raqm():
        return "ass_fast"

    for seg in active_segs:
        st = resolve_effective_cue_style(draft.style, seg, presets_by_id)
        if style_triggers_rgba_engine(st.model_dump()):
            return "rgba_pro"
    return "ass_fast"


def _render_via_rgba_pipe(
    draft: SubtitleDraft,
    dest_mov: Path,
    work_dir: Path,
    alpha_codec: AlphaCodec,
    presets_by_id: dict[int, SubtitleStyleConfig] | None,
    on_progress: Callable[[float], None] | None,
    on_proc: Callable[[subprocess.Popen | None], None] | None,
    is_cancelled: Callable[[], bool] | None,
) -> None:
    w = int(draft.canvas_width)
    h = int(draft.canvas_height)
    fps = max(15, int(draft.fps or 30))
    ffmpeg_exe = resolve_ffmpeg_exe()
    tmp_mov = work_dir / f"{dest_mov.stem}.tmp.mov"

    vf_parts = []
    if _supports_setparams_alpha_mode():
        vf_parts.append("setparams=alpha_mode=straight")
    vf_args = ["-vf", ",".join(vf_parts)] if vf_parts else []

    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "rawvideo",
        "-pixel_format", "rgba",
        "-video_size", f"{w}x{h}",
        "-framerate", str(fps),
        "-i", "pipe:0",
        *vf_args,
        *_codec_args(alpha_codec),
        "-r", str(fps),
        "-movflags", "+faststart",
        "-loglevel", "error",
        str(tmp_mov),
    ]

    proc = subprocess.Popen(
        cmd,
        cwd=str(work_dir),
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env=get_portable_env(),
    )
    if on_proc:
        on_proc(proc)
    try:
        assert proc.stdin is not None
        for frame_bytes in iter_rgba_frames(
            draft,
            presets_by_id=presets_by_id,
            on_progress=on_progress,
            is_cancelled=is_cancelled,
        ):
            proc.stdin.write(frame_bytes)
        proc.stdin.close()
        stderr_out = (proc.stderr.read().decode("utf-8", errors="ignore").strip()) if proc.stderr else ""
        rc = proc.wait()
        if is_cancelled and is_cancelled():
            tmp_mov.unlink(missing_ok=True)
            raise RuntimeError("Alpha .mov render cancelled by user.")
        if rc != 0 or not tmp_mov.is_file():
            tmp_mov.unlink(missing_ok=True)
            raise RuntimeError(f"RGBA alpha .mov render failed: {stderr_out or f'FFmpeg exit {rc}'}")

        if on_progress:
            on_progress(100.0)
        dest_mov.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(tmp_mov), str(dest_mov))
    except Exception:
        terminate_subprocess(proc)
        tmp_mov.unlink(missing_ok=True)
        raise
    finally:
        if on_proc:
            on_proc(None)


def _render_via_libass(
    draft: SubtitleDraft,
    dest_mov: Path,
    work_dir: Path,
    alpha_codec: AlphaCodec,
    presets_by_id: dict[int, SubtitleStyleConfig] | None,
    on_progress: Callable[[float], None] | None,
    on_proc: Callable[[subprocess.Popen | None], None] | None,
    is_cancelled: Callable[[], bool] | None,
) -> None:
    ass_path = work_dir / "subs.ass"
    ass_path.write_text(build_ass(draft, presets_by_id=presets_by_id), encoding="utf-8")
    has_custom_fonts = stage_custom_fonts_into_dir(work_dir / "fonts")

    _, _, duration = filter_active_segments(draft)
    w = int(draft.canvas_width)
    h = int(draft.canvas_height)
    fps = max(15, int(draft.fps or 30))
    ffmpeg_exe = resolve_ffmpeg_exe()
    tmp_mov = work_dir / f"{dest_mov.stem}.tmp.mov"

    ass_filter = "ass=subs.ass:alpha=1:fontsdir=fonts" if has_custom_fonts else "ass=subs.ass:alpha=1"
    if _supports_setparams_alpha_mode():
        vf_chain = (
            f"{ass_filter},format=gbrap,"
            "setparams=alpha_mode=premultiplied,unpremultiply=inplace=1,setparams=alpha_mode=straight"
        )
    else:
        vf_chain = f"{ass_filter},format=rgba"

    if alpha_codec == "png_mov" and not vf_chain.endswith("format=rgba"):
        vf_chain = f"{vf_chain},format=rgba"

    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "lavfi",
        "-i", f"color=c=black@0.0:s={w}x{h}:r={fps}:d={duration:.3f},format=rgba",
        "-vf", vf_chain,
        *_codec_args(alpha_codec),
        "-r", str(fps),
        "-movflags", "+faststart",
        "-progress", "pipe:1",
        "-nostats",
        "-loglevel", "error",
        str(tmp_mov),
    ]

    proc = subprocess.Popen(
        cmd,
        cwd=str(work_dir),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=get_portable_env(),
    )
    if on_proc:
        on_proc(proc)
    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            if is_cancelled and is_cancelled():
                terminate_subprocess(proc)
                tmp_mov.unlink(missing_ok=True)
                raise RuntimeError("Alpha .mov render cancelled by user.")
            line = line.strip()
            if line.startswith("out_time_us=") and duration > 0 and on_progress:
                try:
                    us = int(line.split("=", 1)[1])
                    on_progress(round(min(99.5, max(0.0, (us / 1_000_000.0) / duration * 100.0)), 1))
                except ValueError:
                    pass
            elif line == "progress=end" and on_progress:
                on_progress(100.0)

        stderr_out = proc.stderr.read().strip() if proc.stderr else ""
        rc = proc.wait()
        if is_cancelled and is_cancelled():
            tmp_mov.unlink(missing_ok=True)
            raise RuntimeError("Alpha .mov render cancelled by user.")
        if rc != 0 or not tmp_mov.is_file():
            tmp_mov.unlink(missing_ok=True)
            raise RuntimeError(f"Alpha .mov render failed: {stderr_out or f'FFmpeg exit {rc}'}")

        dest_mov.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(tmp_mov), str(dest_mov))
    finally:
        if on_proc:
            on_proc(None)


def render_alpha_mov(
    draft: SubtitleDraft,
    dest_mov: Path,
    work_dir: Path,
    alpha_codec: AlphaCodec = "prores_4444",
    render_engine: RenderEngine = "auto",
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
    on_progress: Callable[[float], None] | None = None,
    on_proc: Callable[[subprocess.Popen | None], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> str:
    """
    Render Straight-Alpha transparent .mov using the unified Dual-Engine pipeline.
    Returns the engine name actually used ('rgba_pro' or 'ass_fast').
    """
    work_dir.mkdir(parents=True, exist_ok=True)
    chosen = select_render_engine(draft, presets_by_id=presets_by_id, requested=render_engine)
    if chosen == "rgba_pro":
        _render_via_rgba_pipe(
            draft, dest_mov, work_dir, alpha_codec, presets_by_id, on_progress, on_proc, is_cancelled
        )
    else:
        _render_via_libass(
            draft, dest_mov, work_dir, alpha_codec, presets_by_id, on_progress, on_proc, is_cancelled
        )
    return chosen


def check_alpha_render_support() -> dict:
    """Inspect portable FFmpeg + Pillow RGBA engine readiness."""
    try:
        ffmpeg_exe = resolve_ffmpeg_exe()
        env = get_portable_env()
        flt = subprocess.run([ffmpeg_exe, "-hide_banner", "-filters"], capture_output=True, text=True, env=env, timeout=10).stdout
        enc = subprocess.run([ffmpeg_exe, "-hide_banner", "-encoders"], capture_output=True, text=True, env=env, timeout=10).stdout
        has_ass = any(" ass " in line for line in flt.splitlines())
        has_prores = any("prores_ks" in line for line in enc.splitlines())
        has_png = any(" png " in line for line in enc.splitlines())
        return {
            "ready": (has_ass or True) and (has_prores or has_png),
            "libass": has_ass,
            "prores_4444": has_prores,
            "png_mov": has_png,
            "rgba_pro": True,
            "raqm": pillow_supports_raqm(),
            "straight_alpha": _supports_setparams_alpha_mode(),
            "cache_dir": str(settings.resolved_cache_dir / "hf" / "whisper"),
        }
    except Exception:
        return {
            "ready": False,
            "libass": False,
            "prores_4444": False,
            "png_mov": False,
            "rgba_pro": False,
            "raqm": False,
            "straight_alpha": False,
            "cache_dir": str(settings.resolved_cache_dir / "hf" / "whisper"),
        }
