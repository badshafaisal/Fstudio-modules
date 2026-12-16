from functools import lru_cache
import json
import math
from pathlib import Path
import re
import subprocess
from typing import Any
from fastapi import HTTPException
from backend.app.shared.ffmpeg_client import (
    get_portable_env,
    resolve_ffmpeg_exe,
    resolve_ffprobe_exe,
)
from backend.app.shared.ffmpeg_nvenc import detect_nvenc_runtime

ALPHA_PIX_FMT_PREFIXES = ("yuva", "rgba", "bgra", "argb", "abgr", "gbrap", "ya")
TEN_BIT_MARKERS = ("10le", "10be", "12le", "12be", "16le", "16be", "p010", "p210", "p410")
HDR_TRANSFERS = {"smpte2084", "arib-std-b67"}

_REMUX_VIDEO_COMPAT = {
    "mp4": {"h264", "hevc", "mpeg4", "av1", "vp9"},
    "mov": {"h264", "hevc", "mpeg4", "prores", "dnxhd", "qtrle", "png", "mjpeg", "vp9"},
    "mkv": {"h264", "hevc", "mpeg4", "prores", "dnxhd", "qtrle", "png", "vp8", "vp9", "av1", "ffv1", "utvideo"},
    "webm": {"vp8", "vp9", "av1"},
}
_REMUX_AUDIO_COMPAT = {
    "mp4": {"aac", "mp3", "ac3", "eac3", "alac", "opus"},
    "mov": {"aac", "mp3", "alac", "pcm_s16le", "pcm_s16be", "pcm_s24le", "pcm_s24be", "pcm_f32le", "ac3"},
    "mkv": {"aac", "mp3", "opus", "vorbis", "flac", "ac3", "eac3", "pcm_s16le", "pcm_s24le", "alac"},
    "webm": {"opus", "vorbis"},
}

_ENCODER_LINE_RE = re.compile(r"^\s*[VAS\.][F\.][S\.][X\.][B\.][D\.]\s+([A-Za-z0-9_-]+)\s+")


def _format_aspect(w: int, h: int) -> str:
    if w <= 0 or h <= 0:
        return "—"
    g = math.gcd(w, h)
    rw, rh = w // g, h // g
    if rw <= 32 and rh <= 32:
        return f"{rw}:{rh}"
    ratio = w / h
    common = [(16, 9), (9, 16), (4, 3), (3, 4), (4, 5), (5, 4), (1, 1), (21, 9), (18, 9)]
    for cw, ch in common:
        if abs(ratio - cw / ch) <= 0.03:
            return f"{cw}:{ch}"
    return f"{ratio:.2f}:1"


def _parse_fps(raw: str | None) -> float:
    if not raw or raw == "0/0":
        return 0.0
    try:
        if "/" in raw:
            num, den = raw.split("/", 1)
            d = float(den)
            return round(float(num) / d, 3) if d else 0.0
        return round(float(raw), 3)
    except Exception:
        return 0.0


def require_ffprobe() -> str:
    exe = resolve_ffprobe_exe()
    if not exe:
        raise HTTPException(
            status_code=503,
            detail="Portable ffprobe is missing from runtime/ffmpeg. Cannot inspect or verify video files safely.",
        )
    return exe


@lru_cache(maxsize=1)
def detect_capabilities() -> dict[str, Any]:
    ffprobe_exe = resolve_ffprobe_exe()
    ffmpeg_exe = None
    try:
        ffmpeg_exe = resolve_ffmpeg_exe()
    except Exception:
        ffmpeg_exe = None

    found: set[str] = set()
    if ffmpeg_exe:
        try:
            res = subprocess.run(
                [ffmpeg_exe, "-hide_banner", "-encoders"],
                capture_output=True,
                text=True,
                env=get_portable_env(),
                timeout=12,
            )
            for line in (res.stdout or "").splitlines():
                m = _ENCODER_LINE_RE.match(line)
                if m:
                    found.add(m.group(1))
        except Exception:
            pass

    wanted = [
        "libx264", "libx265", "h264_nvenc", "hevc_nvenc",
        "libvpx-vp9", "dnxhd", "qtrle", "png", "prores_ks",
        "aac", "libopus", "pcm_s16le",
    ]
    supported = {name: (name in found) for name in wanted}
    nvenc_compiled = bool(supported["h264_nvenc"] or supported["hevc_nvenc"])
    nv_info = (
        detect_nvenc_runtime(ffmpeg_exe, supported["h264_nvenc"], supported["hevc_nvenc"])
        if (ffmpeg_exe and nvenc_compiled)
        else {
            "nvenc_available": False,
            "nvenc_encoders": [],
            "nvenc_ffmpeg_exe": "",
            "nvenc_source": "",
            "nvenc_reason": "",
        }
    )

    return {
        "ffmpeg_available": bool(ffmpeg_exe),
        "ffprobe_available": bool(ffprobe_exe),
        "encoders": supported,
        "nvenc_compiled": nvenc_compiled,
        **nv_info,
    }


def _stream_has_alpha(v_stream: dict[str, Any]) -> bool:
    pix = str(v_stream.get("pix_fmt") or "").lower()
    if any(pix.startswith(p) for p in ALPHA_PIX_FMT_PREFIXES):
        return True
    tags = v_stream.get("tags") or {}
    for k, v in tags.items():
        if str(k).lower() == "alpha_mode" and str(v).strip() == "1":
            return True
    return False


def _stream_is_10bit(v_stream: dict[str, Any]) -> bool:
    pix = str(v_stream.get("pix_fmt") or "").lower()
    if any(tok in pix for tok in TEN_BIT_MARKERS):
        return True
    bprs = v_stream.get("bits_per_raw_sample")
    try:
        return bprs is not None and int(bprs) >= 10
    except Exception:
        return False


def _stream_is_hdr(v_stream: dict[str, Any]) -> bool:
    transfer = str(v_stream.get("color_transfer") or "").lower()
    primaries = str(v_stream.get("color_primaries") or "").lower()
    return transfer in HDR_TRANSFERS or primaries == "bt2020"


def probe_video(path: Path) -> dict[str, Any]:
    """Inspect a video file with ffprobe (alpha, 10-bit/HDR, multi-track audio, remux compatibility)."""
    ffprobe_exe = require_ffprobe()
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {path.name}")

    res = subprocess.run(
        [
            ffprobe_exe,
            "-v", "error",
            "-print_format", "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        capture_output=True,
        text=True,
        env=get_portable_env(),
        timeout=25,
    )
    if res.returncode != 0 or not res.stdout.strip():
        err_msg = (res.stderr or "").strip().splitlines()[-1:] or ["Unreadable media file"]
        raise HTTPException(status_code=400, detail=f"ffprobe failed for {path.name}: {err_msg[0]}")

    try:
        data = json.loads(res.stdout)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid ffprobe output for {path.name}") from exc

    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    v_streams = [
        s for s in streams
        if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")
    ]
    a_streams = [s for s in streams if s.get("codec_type") == "audio"]

    v = v_streams[0] if v_streams else None
    width = int(v.get("width") or 0) if v else 0
    height = int(v.get("height") or 0) if v else 0
    v_codec = str(v.get("codec_name") or "").lower() if v else ""
    pix_fmt = str(v.get("pix_fmt") or "").lower() if v else ""
    has_alpha = _stream_has_alpha(v) if v else False
    needs_libvpx_decoder = has_alpha and v_codec in {"vp8", "vp9"}

    duration = 0.0
    for cand in (fmt.get("duration"), v.get("duration") if v else None):
        if cand is not None:
            try:
                val = float(cand)
                if math.isfinite(val) and val > duration:
                    duration = val
            except Exception:
                pass

    size_bytes = int(path.stat().st_size)
    bit_rate = 0
    try:
        bit_rate = int(fmt.get("bit_rate") or 0)
    except Exception:
        bit_rate = 0
    if bit_rate <= 0 and duration > 0:
        bit_rate = int((size_bytes * 8) / duration)

    audio_list = []
    for idx, a in enumerate(a_streams):
        tags = a.get("tags") or {}
        audio_list.append({
            "track": idx + 1,
            "codec": str(a.get("codec_name") or "").lower(),
            "channels": int(a.get("channels") or 0),
            "sample_rate": int(a.get("sample_rate") or 0),
            "bit_rate": int(a.get("bit_rate") or 0) if str(a.get("bit_rate") or "").isdigit() else 0,
            "language": str(tags.get("language") or ""),
            "title": str(tags.get("title") or ""),
        })

    audio_codecs = {a["codec"] for a in audio_list if a["codec"]}
    can_remux_to = {
        cont: (
            bool(v_codec)
            and v_codec in _REMUX_VIDEO_COMPAT[cont]
            and audio_codecs.issubset(_REMUX_AUDIO_COMPAT[cont])
        )
        for cont in ("mp4", "mov", "mkv", "webm")
    }

    return {
        "name": path.name,
        "size_bytes": size_bytes,
        "size_mb_dec": round(size_bytes / 1_000_000.0, 2),
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "aspect_ratio": _format_aspect(width, height),
        "odd_dimensions": bool((width % 2 != 0) or (height % 2 != 0)),
        "fps": _parse_fps((v.get("avg_frame_rate") or v.get("r_frame_rate")) if v else None),
        "video_codec": v_codec,
        "has_video": bool(v is not None and width > 0 and height > 0),
        "video_count": len(v_streams),
        "pix_fmt": pix_fmt,
        "bit_rate": bit_rate,
        "audio_streams": audio_list,
        "audio_count": len(audio_list),
        "has_alpha": has_alpha,
        "needs_libvpx_decoder": needs_libvpx_decoder,
        "is_10bit": _stream_is_10bit(v) if v else False,
        "is_hdr": _stream_is_hdr(v) if v else False,
        "can_remux_to": can_remux_to,
    }
