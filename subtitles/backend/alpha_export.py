from functools import lru_cache
from pathlib import Path
import shutil
import subprocess
from typing import Callable
from backend.app.core.config import settings
from backend.app.core.job_queue import terminate_subprocess
from backend.app.shared.ffmpeg_client import get_portable_env, probe_media_info, resolve_ffmpeg_exe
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
        if any(getattr(w, "marker_color", "") or getattr(w, "marker_style", "") for w in (seg.words or [])):
            return "rgba_pro"
        st = resolve_effective_cue_style(draft.style, seg, presets_by_id)
        if style_triggers_rgba_engine(st.model_dump()):
            return "rgba_pro"
    return "ass_fast"


def _move_or_copy(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.move(str(src), str(dst))
    except OSError:
        shutil.copyfile(str(src), str(dst))
        src.unlink(missing_ok=True)


def _render_via_rgba_pipe(
    draft: SubtitleDraft,
    dest_mov: Path,
    work_dir: Path,
    alpha_codec: AlphaCodec,
    presets_by_id: dict[int, SubtitleStyleConfig] | None,
    sfx_wav: Path | None,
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

    has_sfx = sfx_wav is not None and sfx_wav.is_file()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "rawvideo",
        "-pixel_format", "rgba",
        "-video_size", f"{w}x{h}",
        "-framerate", str(fps),
        "-i", "pipe:0",
    ]
    if has_sfx:
        cmd.extend(["-i", str(sfx_wav), "-map", "0:v:0", "-map", "1:a:0"])
    cmd.extend([
        *vf_args,
        *_codec_args(alpha_codec),
        "-r", str(fps),
    ])
    if has_sfx:
        # Uncompressed PCM 48kHz stereo ensures 100% DaVinci Resolve Linux Free + Studio audio compatibility!
        cmd.extend(["-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-shortest"])
    cmd.extend([
        "-movflags", "+faststart",
        "-loglevel", "error",
        str(tmp_mov),
    ])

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
        try:
            for frame_bytes in iter_rgba_frames(
                draft,
                presets_by_id=presets_by_id,
                on_progress=on_progress,
                is_cancelled=is_cancelled,
            ):
                proc.stdin.write(frame_bytes)
            proc.stdin.close()
        except BrokenPipeError:
            try:
                proc.stdin.close()
            except OSError:
                pass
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
        _move_or_copy(tmp_mov, dest_mov)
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
    sfx_wav: Path | None,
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

    has_sfx = sfx_wav is not None and sfx_wav.is_file()
    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "lavfi",
        "-i", f"color=c=black@0.0:s={w}x{h}:r={fps}:d={duration:.3f},format=rgba",
    ]
    if has_sfx:
        cmd.extend(["-i", str(sfx_wav), "-map", "0:v:0", "-map", "1:a:0"])
    cmd.extend([
        "-vf", vf_chain,
        *_codec_args(alpha_codec),
        "-r", str(fps),
    ])
    if has_sfx:
        cmd.extend(["-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-shortest"])
    cmd.extend([
        "-movflags", "+faststart",
        "-progress", "pipe:1",
        "-nostats",
        "-loglevel", "error",
        str(tmp_mov),
    ])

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

        _move_or_copy(tmp_mov, dest_mov)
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
    sfx_wav: Path | None = None,
    on_progress: Callable[[float], None] | None = None,
    on_proc: Callable[[subprocess.Popen | None], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> str:
    """
    Render Straight-Alpha transparent .mov (with optional PCM 48kHz keyboard SFX track).
    Returns the engine name actually used ('rgba_pro' or 'ass_fast').
    """
    work_dir.mkdir(parents=True, exist_ok=True)
    chosen = select_render_engine(draft, presets_by_id=presets_by_id, requested=render_engine)
    if chosen == "rgba_pro":
        _render_via_rgba_pipe(
            draft, dest_mov, work_dir, alpha_codec, presets_by_id, sfx_wav, on_progress, on_proc, is_cancelled
        )
    else:
        _render_via_libass(
            draft, dest_mov, work_dir, alpha_codec, presets_by_id, sfx_wav, on_progress, on_proc, is_cancelled
        )
    return chosen


def render_burned_mp4(
    draft: SubtitleDraft,
    source_media: Path,
    dest_mp4: Path,
    work_dir: Path,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
    sfx_wav: Path | None = None,
    on_progress: Callable[[float], None] | None = None,
    on_proc: Callable[[subprocess.Popen | None], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> str:
    """
    Composite pixel-exact RGBA subtitles directly over imported .mp4/.mov video (or dark canvas for audio-only),
    optionally mixing the original voice audio + synced keyboard SFX cleanly into an H.264/AAC .mp4.
    """
    work_dir.mkdir(parents=True, exist_ok=True)
    _, trim_offset, out_duration = filter_active_segments(draft)
    w = max(360, int(draft.canvas_width) - (int(draft.canvas_width) % 2))
    h = max(360, int(draft.canvas_height) - (int(draft.canvas_height) % 2))
    fps = max(15, int(draft.fps or 30))
    ffmpeg_exe = resolve_ffmpeg_exe()
    tmp_mp4 = work_dir / f"{dest_mp4.stem}.tmp.mp4"

    info = probe_media_info(source_media) if source_media.is_file() else {}
    has_src_video = bool(info.get("width") and info.get("height") and info.get("video_codec"))
    has_src_audio = bool(info.get("audio_codec"))
    has_sfx = sfx_wav is not None and sfx_wav.is_file()

    cmd = [ffmpeg_exe, "-y"]
    # Input 0: background video (or dark studio canvas for audio-only sources)
    if has_src_video:
        if trim_offset > 0.01:
            cmd.extend(["-ss", f"{trim_offset:.3f}"])
        cmd.extend(["-i", str(source_media)])
    else:
        cmd.extend(["-f", "lavfi", "-i", f"color=c=0x09090B:s={w}x{h}:r={fps}:d={out_duration:.3f}"])

    # Input 1: raw RGBA subtitle overlay pipe
    cmd.extend([
        "-f", "rawvideo", "-pixel_format", "rgba",
        "-video_size", f"{draft.canvas_width}x{draft.canvas_height}",
        "-framerate", str(fps), "-i", "pipe:0",
    ])

    next_idx = 2
    src_audio_idx: int | None = 0 if (has_src_video and has_src_audio) else None
    if (not has_src_video) and has_src_audio and source_media.is_file():
        if trim_offset > 0.01:
            cmd.extend(["-ss", f"{trim_offset:.3f}"])
        cmd.extend(["-i", str(source_media)])
        src_audio_idx = next_idx
        next_idx += 1

    sfx_idx: int | None = None
    if has_sfx:
        cmd.extend(["-i", str(sfx_wav)])
        sfx_idx = next_idx
        next_idx += 1

    fc_parts = [f"[0:v]scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,format=yuv420p[bg]",
                f"[1:v]scale={w}:{h}[sub]",
                "[bg][sub]overlay=0:0:shortest=1:format=auto[vout]"]
    audio_map: list[str] = []
    if src_audio_idx is not None and sfx_idx is not None:
        fc_parts.append(f"[{src_audio_idx}:a][{sfx_idx}:a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]")
        audio_map = ["-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    elif src_audio_idx is not None:
        audio_map = ["-map", f"{src_audio_idx}:a:0", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    elif sfx_idx is not None:
        audio_map = ["-map", f"{sfx_idx}:a:0", "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]

    cmd.extend([
        "-filter_complex", ";".join(fc_parts),
        "-map", "[vout]",
        *audio_map,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-r", str(fps), "-t", f"{out_duration:.3f}",
        "-movflags", "+faststart", "-loglevel", "error",
        str(tmp_mp4),
    ])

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
        try:
            for frame_bytes in iter_rgba_frames(
                draft,
                presets_by_id=presets_by_id,
                on_progress=on_progress,
                is_cancelled=is_cancelled,
            ):
                proc.stdin.write(frame_bytes)
            proc.stdin.close()
        except BrokenPipeError:
            try:
                proc.stdin.close()
            except OSError:
                pass
        stderr_out = (proc.stderr.read().decode("utf-8", errors="ignore").strip()) if proc.stderr else ""
        rc = proc.wait()
        if is_cancelled and is_cancelled():
            tmp_mp4.unlink(missing_ok=True)
            raise RuntimeError("MP4 subtitle render cancelled by user.")
        if rc != 0 or not tmp_mp4.is_file():
            tmp_mp4.unlink(missing_ok=True)
            raise RuntimeError(f"Burned-in .mp4 render failed: {stderr_out or f'FFmpeg exit {rc}'}")
        if on_progress:
            on_progress(100.0)
        _move_or_copy(tmp_mp4, dest_mp4)
    except Exception:
        terminate_subprocess(proc)
        tmp_mp4.unlink(missing_ok=True)
        raise
    finally:
        if on_proc:
            on_proc(None)
    return "rgba_pro"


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
