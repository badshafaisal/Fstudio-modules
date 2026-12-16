from dataclasses import dataclass, field, replace
import os
from pathlib import Path
from typing import Any
from fastapi import HTTPException
from .schemas import VideoProcessOptions

DECIMAL_MB = 1_000_000
CONTAINER_OVERHEAD = 0.03
MIN_VIDEO_KBPS = 120
NULL_SINK = "NUL" if os.name == "nt" else "/dev/null"

CONTAINER_VIDEO_CODECS: dict[str, set[str]] = {
    "mp4": {"h264", "h265"},
    "mov": {"h264", "h265", "dnxhr_lb", "dnxhr_sq", "dnxhr_hq", "qtrle", "png", "prores_4444_compact"},
    "mkv": {"h264", "h265", "vp9", "dnxhr_lb", "dnxhr_sq", "dnxhr_hq", "qtrle", "png", "prores_4444_compact"},
    "webm": {"vp9"},
}

CONTAINER_AUDIO_CODECS: dict[str, set[str]] = {
    "mp4": {"aac"},
    "mov": {"aac", "pcm_s16le"},
    "mkv": {"aac", "libopus", "pcm_s16le"},
    "webm": {"libopus"},
}

ALPHA_CODECS = {"qtrle", "png", "prores_4444_compact"}
DNXHR_CODECS = {"dnxhr_lb", "dnxhr_sq", "dnxhr_hq"}
STANDARD_CODECS = {"h264", "h265", "vp9"}
RES_SHORT_SIDE = {"1080p": 1080, "720p": 720, "480p": 480}


@dataclass
class EncodePlan:
    mode: str
    container: str
    ext: str
    suffix: str
    codec: str
    ffmpeg_video_encoder: str
    is_remux: bool
    is_two_pass: bool
    is_nvenc: bool
    is_lossy_compress: bool
    input_pre_args: list[str]
    map_args: list[str]
    vf_filter: str
    audio_args: list[str]
    mux_args: list[str]
    video_kbps: int | None
    audio_kbps_per_track: int
    kept_audio_tracks: int
    expected_alpha: bool
    target_bytes: int | None
    estimated_bytes: int
    sample_10s: bool
    sample_start_sec: float
    expected_duration: float
    allow_larger: bool
    quality_label: str
    warnings: list[str] = field(default_factory=list)


def _pick_auto_audio_kbps(total_kbps: float, tracks: int, codec_name: str) -> int:
    if tracks <= 0:
        return 0
    if codec_name == "pcm_s16le":
        return 1536
    # Keep at least ~75% of budget for video on tight targets
    for cand in (128, 96, 64, 48):
        if total_kbps - (cand * tracks) >= max(MIN_VIDEO_KBPS, total_kbps * 0.65):
            return cand
    return 48


def _rate_quality(video_kbps: int | None, width: int, height: int, codec: str) -> str:
    if video_kbps is None:
        return "Lossless / Mezzanine"
    pixels = max(1, width * height)
    eff_kbps = video_kbps * (1.35 if codec in {"h265", "vp9"} else 1.0)
    bpp_score = (eff_kbps * 1000.0) / (pixels * 30.0)
    if bpp_score >= 0.14:
        return "High"
    if bpp_score >= 0.08:
        return "Good"
    if bpp_score >= 0.045:
        return "Low (consider 720p)"
    return "Very tight (may look blocky)"


def _compute_scale_filter(width: int, height: int, resolution: str, chroma_subsampled: bool) -> tuple[str, int, int]:
    short_side = min(width, height)
    target_short = RES_SHORT_SIDE.get(resolution)
    if target_short and short_side > target_short:
        if width >= height:
            out_h = target_short - (target_short % 2)
            out_w = max(2, int(round((width * out_h) / max(1, height))))
            if out_w % 2 != 0:
                out_w -= 1
            return f"scale=-2:{out_h}:flags=lanczos", out_w, out_h
        out_w = target_short - (target_short % 2)
        out_h = max(2, int(round((height * out_w) / max(1, width))))
        if out_h % 2 != 0:
            out_h -= 1
        return f"scale={out_w}:-2:flags=lanczos", out_w, out_h

    if chroma_subsampled and (width % 2 != 0 or height % 2 != 0):
        return "scale=trunc(iw/2)*2:trunc(ih/2)*2", width - (width % 2), height - (height % 2)
    return "", width, height


def _check_encoder(name: str, caps: dict[str, Any]) -> None:
    if not (caps.get("encoders") or {}).get(name, False):
        raise HTTPException(
            status_code=400,
            detail=f"Encoder '{name}' is not available in your bundled portable FFmpeg.",
        )


def build_encode_plan(
    req: VideoProcessOptions,
    meta: dict[str, Any],
    caps: dict[str, Any],
    *,
    force_cpu: bool = False,
) -> EncodePlan:
    if not meta.get("has_video"):
        raise HTTPException(status_code=400, detail="Input file does not contain a readable video stream.")

    duration = float(meta.get("duration") or 0.0)
    size_bytes = int(meta.get("size_bytes") or 0)
    width = int(meta.get("width") or 0)
    height = int(meta.get("height") or 0)
    src_audio_count = int(meta.get("audio_count") or 0)
    src_has_alpha = bool(meta.get("has_alpha"))
    warnings: list[str] = []

    container = req.container
    codec = req.codec
    audio_mode = req.audio_mode
    preserve_alpha = bool(req.preserve_alpha and src_has_alpha)
    is_remux = False
    suffix = "_compressed" if req.mode == "compress" else "_converted"

    # Apply explicit Convert presets
    if req.mode == "convert":
        preset = req.convert_preset
        if preset == "remux":
            if req.target_mb is not None:
                raise HTTPException(status_code=400, detail="Lossless remux cannot target a specific MB. Choose Re-encode or Compress.")
            if not (meta.get("can_remux_to") or {}).get(container, False):
                raise HTTPException(
                    status_code=400,
                    detail=f"Cannot losslessly remux {meta.get('video_codec') or 'video'} into .{container}. Choose Smart Re-encode instead.",
                )
            is_remux = True
            suffix = "_remux"
        elif preset == "davinci_free":
            container = "mov"
            if codec not in DNXHR_CODECS:
                codec = "dnxhr_sq"
            audio_mode = "pcm_48k" if src_audio_count > 0 else "none"
            suffix = "_davinci_dnxhr"
            warnings.append("DNxHR is an editing mezzanine format for DaVinci Resolve Free (Linux) — output file is typically MUCH larger than input.")
        elif preset == "davinci_studio":
            if container == "mp4":
                raise HTTPException(status_code=400, detail="PCM 48kHz audio is not supported in .mp4. Choose .mov or .mkv.")
            audio_mode = "pcm_48k" if src_audio_count > 0 else "none"
            suffix = "_davinci"
        elif preset == "alpha_qtrle":
            container, codec, preserve_alpha, suffix = "mov", "qtrle", True, "_alpha_qtrle"
        elif preset == "alpha_png":
            container, codec, preserve_alpha, suffix = "mov", "png", True, "_alpha_png"
        elif preset == "alpha_prores_compact":
            container, codec, preserve_alpha, suffix = "mov", "prores_4444_compact", True, "_alpha_prores"
        elif preset == "alpha_vp9_webm":
            container, codec, preserve_alpha, suffix = "webm", "vp9", True, "_alpha_vp9"
            warnings.append("VP9 alpha .webm is for web/archival use — DaVinci Resolve lists VP9 in .mov/.mp4, not .webm.")

    # Alpha safety guard on Compress / Re-encode
    if not is_remux and src_has_alpha:
        if preserve_alpha and codec in {"h264", "h265"}:
            raise HTTPException(
                status_code=400,
                detail="This video has a transparent alpha channel. H.264/H.265 strips transparency and turns the background black. Pick an Alpha-safe codec (qtrle/png/prores_4444_compact in .mov or vp9 in .webm), or uncheck Preserve Alpha to flatten it.",
            )
        if not preserve_alpha and codec in {"h264", "h265"}:
            warnings.append("Transparency (alpha channel) will be flattened to a solid black background.")

    # Strict container <-> video codec compatibility
    if not is_remux and codec not in CONTAINER_VIDEO_CODECS[container]:
        allowed = ", ".join(sorted(CONTAINER_VIDEO_CODECS[container]))
        raise HTTPException(
            status_code=400,
            detail=f"Codec '{codec}' cannot be stored in .{container}. Allowed codecs for .{container}: {allowed}.",
        )

    # Stream mapping (preserve ALL OBS audio tracks by default)
    if src_audio_count == 0 or req.audio_tracks == "none" or audio_mode == "none":
        map_args = ["-map", "0:v:0", "-an", "-dn"]
        kept_audio_tracks = 0
    elif req.audio_tracks == "first":
        map_args = ["-map", "0:v:0", "-map", "0:a:0", "-dn"]
        kept_audio_tracks = 1
        if src_audio_count > 1:
            warnings.append(f"Only track 1 of {src_audio_count} audio tracks will be kept.")
    else:
        map_args = ["-map", "0:v:0", "-map", "0:a?", "-dn"]
        kept_audio_tracks = src_audio_count

    input_pre_args: list[str] = []
    if meta.get("needs_libvpx_decoder"):
        input_pre_args = ["-c:v", "libvpx-vp9" if meta.get("video_codec") == "vp9" else "libvpx"]

    mux_args = ["-movflags", "+faststart"] if container in {"mp4", "mov"} else []
    ext = f".{container}"

    # Sample 10s preview geometry
    sample_10s = bool(req.sample_10s and not is_remux)
    sample_start = 0.0
    expected_duration = duration
    if sample_10s:
        suffix = f"{suffix}_sample10s"
        if duration > 12.0:
            default_start = round(duration * 0.2, 2)
            sample_start = req.sample_start_sec if req.sample_start_sec is not None else default_start
            sample_start = max(0.0, min(sample_start, max(0.0, duration - 2.0)))
            expected_duration = min(10.0, duration - sample_start)
        else:
            sample_start = 0.0
            expected_duration = max(0.2, duration)

    if is_remux:
        audio_args = ["-c:a", "copy"] if kept_audio_tracks > 0 else []
        return EncodePlan(
            mode=req.mode,
            container=container,
            ext=ext,
            suffix=suffix,
            codec=str(meta.get("video_codec") or "copy"),
            ffmpeg_video_encoder="copy",
            is_remux=True,
            is_two_pass=False,
            is_nvenc=False,
            is_lossy_compress=False,
            input_pre_args=[],
            map_args=map_args,
            vf_filter="",
            audio_args=audio_args,
            mux_args=mux_args,
            video_kbps=None,
            audio_kbps_per_track=0,
            kept_audio_tracks=kept_audio_tracks,
            expected_alpha=src_has_alpha,
            target_bytes=None,
            estimated_bytes=int(size_bytes * 1.04),
            sample_10s=False,
            sample_start_sec=0.0,
            expected_duration=duration,
            allow_larger=True,
            quality_label="Lossless Remux (0% loss)",
            warnings=warnings,
        )

    # Resolve audio encoder & container check
    audio_encoder = ""
    if kept_audio_tracks > 0:
        if audio_mode == "pcm_48k":
            audio_encoder = "pcm_s16le"
        elif audio_mode == "copy":
            audio_encoder = "copy"
        elif container == "webm":
            audio_encoder = "libopus"
        else:
            audio_encoder = "aac"

        if audio_encoder != "copy" and audio_encoder not in CONTAINER_AUDIO_CODECS[container]:
            allowed_a = ", ".join(sorted(CONTAINER_AUDIO_CODECS[container]))
            raise HTTPException(
                status_code=400,
                detail=f"Audio codec '{audio_encoder}' is not supported in .{container} (allowed: {allowed_a}).",
            )
        if audio_encoder != "copy":
            _check_encoder(audio_encoder, caps)

    # Resolve target bytes & bitrate when target_mb is provided
    is_target_sized = req.target_mb is not None and codec in STANDARD_CODECS
    if req.target_mb is not None and codec not in STANDARD_CODECS:
        warnings.append(f"Codec '{codec}' uses fixed/lossless bitrate — exact target MB does not apply.")

    target_bytes: int | None = None
    video_kbps: int | None = None
    audio_kbps = 0

    if kept_audio_tracks > 0:
        if audio_encoder == "pcm_s16le":
            audio_kbps = 1536
        elif audio_mode in {"192k", "128k", "96k", "64k"}:
            audio_kbps = int(audio_mode[:-1])
        elif audio_encoder == "copy":
            avg_br = sum(int(a.get("bit_rate") or 128000) for a in (meta.get("audio_streams") or [])[:kept_audio_tracks])
            audio_kbps = max(64, int(round(avg_br / (1000 * kept_audio_tracks))))
        else:
            audio_kbps = 128

    if is_target_sized:
        if duration <= 0.05:
            raise HTTPException(status_code=400, detail="Cannot calculate target MB bitrate because video duration is 0.")
        target_bytes = int(round(float(req.target_mb) * DECIMAL_MB))
        total_kbps = (target_bytes * 8.0 * (1.0 - CONTAINER_OVERHEAD)) / (duration * 1000.0)
        if kept_audio_tracks > 0 and audio_mode == "auto":
            audio_kbps = _pick_auto_audio_kbps(total_kbps, kept_audio_tracks, audio_encoder)
        total_audio_kbps = audio_kbps * kept_audio_tracks
        v_kbps_float = total_kbps - total_audio_kbps
        if v_kbps_float < MIN_VIDEO_KBPS:
            min_audio_each = 48 if (audio_mode == "auto" and kept_audio_tracks > 0) else audio_kbps
            min_total_kbps = MIN_VIDEO_KBPS + (min_audio_each * kept_audio_tracks)
            min_mb = (min_total_kbps * 1000.0 * duration) / (8.0 * (1.0 - CONTAINER_OVERHEAD) * DECIMAL_MB)
            raise HTTPException(
                status_code=400,
                detail=f"Target {req.target_mb:g} MB is too small for {duration:.1f}s with {kept_audio_tracks} audio track(s). Minimum is ~{min_mb:.2f} MB (or mute/reduce audio tracks).",
            )
        video_kbps = int(round(v_kbps_float))

    # Build audio args
    if kept_audio_tracks == 0:
        audio_args = []
    elif audio_encoder == "copy":
        audio_args = ["-c:a", "copy"]
    elif audio_encoder == "pcm_s16le":
        audio_args = ["-c:a", "pcm_s16le", "-ar", "48000"]
    else:
        audio_args = ["-c:a", audio_encoder, "-b:a", f"{audio_kbps}k", "-ar", "48000"]

    # Choose concrete FFmpeg video encoder
    encoders = caps.get("encoders") or {}
    nvenc_ok = bool(caps.get("nvenc_available", False))
    nvenc_working_set = set(caps.get("nvenc_encoders") or [])
    nvenc_reason = str(caps.get("nvenc_reason") or "").strip()
    use_nvenc = False
    is_two_pass = False
    if codec == "h264":
        h264_gpu_ok = nvenc_ok and ("h264_nvenc" in nvenc_working_set if nvenc_working_set else bool(encoders.get("h264_nvenc")))
        want_gpu = (not force_cpu) and req.engine in {"auto", "gpu_nvenc"} and h264_gpu_ok
        if req.engine == "gpu_nvenc" and not force_cpu and not h264_gpu_ok:
            why = f" ({nvenc_reason})" if nvenc_reason else ""
            raise HTTPException(status_code=400, detail=f"GPU NVENC (h264_nvenc) is not usable{why}. Switch Engine to CPU 2-Pass or update your NVIDIA driver / FFmpeg build.")
        use_nvenc = want_gpu
        ff_enc = "h264_nvenc" if use_nvenc else "libx264"
        is_two_pass = (not use_nvenc) and (video_kbps is not None) and (not sample_10s)
    elif codec == "h265":
        hevc_gpu_ok = nvenc_ok and ("hevc_nvenc" in nvenc_working_set if nvenc_working_set else bool(encoders.get("hevc_nvenc")))
        want_gpu = (not force_cpu) and req.engine in {"auto", "gpu_nvenc"} and hevc_gpu_ok
        if req.engine == "gpu_nvenc" and not force_cpu and not hevc_gpu_ok:
            why = f" ({nvenc_reason})" if nvenc_reason else ""
            raise HTTPException(status_code=400, detail=f"GPU NVENC (hevc_nvenc) is not usable{why}. Switch Engine to CPU 2-Pass or update your NVIDIA driver / FFmpeg build.")
        use_nvenc = want_gpu
        ff_enc = "hevc_nvenc" if use_nvenc else "libx265"
        is_two_pass = (not use_nvenc) and (video_kbps is not None) and (not sample_10s)
    elif codec == "vp9":
        ff_enc = "libvpx-vp9"
        is_two_pass = (video_kbps is not None) and (not sample_10s)
    elif codec in DNXHR_CODECS:
        ff_enc = "dnxhd"
    elif codec == "qtrle":
        ff_enc = "qtrle"
    elif codec == "png":
        ff_enc = "png"
    else:
        ff_enc = "prores_ks"

    if not use_nvenc:
        _check_encoder(ff_enc, caps)

    expected_alpha = bool(
        (codec in ALPHA_CODECS and src_has_alpha)
        or (codec == "vp9" and preserve_alpha and src_has_alpha)
        or (codec in ALPHA_CODECS and req.mode == "convert")
    )
    chroma_subsampled = codec in {"h264", "h265", "vp9", *DNXHR_CODECS, "prores_4444_compact"}
    vf_filter, out_w, out_h = _compute_scale_filter(width, height, req.resolution, chroma_subsampled)
    if meta.get("odd_dimensions") and chroma_subsampled and req.resolution == "original":
        warnings.append(f"Odd dimensions ({width}×{height}) will be rounded to even ({out_w}×{out_h}) for compatibility.")

    if codec in STANDARD_CODECS and (meta.get("is_10bit") or meta.get("is_hdr")):
        warnings.append("10-bit/HDR input will be converted to 8-bit yuv420p SDR for compatibility — keep a backup if you need original range.")

    # Estimate bytes for free disk space pre-check
    if target_bytes is not None:
        ratio = (expected_duration / max(0.1, duration)) if sample_10s else 1.0
        estimated_bytes = int(target_bytes * ratio)
    elif codec in DNXHR_CODECS:
        estimated_bytes = int(max(size_bytes * 2.5, expected_duration * 18_000_000))
    elif codec == "prores_4444_compact":
        estimated_bytes = int(max(size_bytes * 0.65, expected_duration * 12_000_000))
    else:
        estimated_bytes = int(max(size_bytes * 0.9, 5_000_000))

    return EncodePlan(
        mode=req.mode,
        container=container,
        ext=ext,
        suffix=suffix,
        codec=codec,
        ffmpeg_video_encoder=ff_enc,
        is_remux=False,
        is_two_pass=is_two_pass,
        is_nvenc=use_nvenc,
        is_lossy_compress=bool(req.mode == "compress" or is_target_sized),
        input_pre_args=input_pre_args,
        map_args=map_args,
        vf_filter=vf_filter,
        audio_args=audio_args,
        mux_args=mux_args,
        video_kbps=video_kbps,
        audio_kbps_per_track=audio_kbps,
        kept_audio_tracks=kept_audio_tracks,
        expected_alpha=expected_alpha,
        target_bytes=None if sample_10s else target_bytes,
        estimated_bytes=estimated_bytes,
        sample_10s=sample_10s,
        sample_start_sec=sample_start,
        expected_duration=expected_duration,
        allow_larger=bool(req.allow_larger or sample_10s or req.mode == "convert"),
        quality_label=_rate_quality(video_kbps, out_w, out_h, codec),
        warnings=warnings,
    )


def build_retry_plan(plan: EncodePlan, actual_bytes: int) -> EncodePlan | None:
    if not plan.target_bytes or not plan.video_kbps or actual_bytes <= plan.target_bytes:
        return None
    scaled = int(plan.video_kbps * (plan.target_bytes / actual_bytes) * 0.96)
    if scaled < MIN_VIDEO_KBPS:
        return None
    return replace(plan, video_kbps=scaled, warnings=[*plan.warnings, f"Retried at {scaled} kbps to fit target size."])


def build_ffmpeg_commands(
    ffmpeg_exe: str,
    src_path: Path,
    tmp_out: Path,
    plan: EncodePlan,
    passlog_prefix: Path,
) -> list[tuple[str, list[str]]]:
    """Return 1 or 2 (label, argv) FFmpeg commands for the given EncodePlan."""
    seek_args: list[str] = []
    if plan.sample_10s:
        seek_args = ["-ss", f"{plan.sample_start_sec:.3f}", "-t", f"{plan.expected_duration:.3f}"]

    base_in = [ffmpeg_exe, "-y", "-hide_banner", "-nostats", "-loglevel", "error", "-progress", "pipe:1", *plan.input_pre_args, *seek_args, "-i", str(src_path)]

    if plan.is_remux:
        return [("Remuxing", [*base_in, *plan.map_args, "-c:v", "copy", *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    vf_args = ["-vf", plan.vf_filter] if plan.vf_filter else []
    enc = plan.ffmpeg_video_encoder
    kbps = plan.video_kbps

    if enc == "libx264":
        common = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium"]
        if plan.is_two_pass and kbps:
            p1 = [*base_in, "-map", "0:v:0", *vf_args, *common, "-b:v", f"{kbps}k", "-pass:v", "1", "-passlogfile:v", str(passlog_prefix), "-an", "-f", "null", NULL_SINK]
            p2 = [*base_in, *plan.map_args, *vf_args, *common, "-b:v", f"{kbps}k", "-pass:v", "2", "-passlogfile:v", str(passlog_prefix), *plan.audio_args, *plan.mux_args, str(tmp_out)]
            return [("Pass 1/2 (Analyzing)", p1), ("Pass 2/2 (Encoding)", p2)]
        rate = ["-b:v", f"{kbps}k", "-maxrate", f"{int(kbps * 1.15)}k", "-bufsize", f"{int(kbps * 2)}k"] if kbps else ["-crf", "22"]
        return [("Encoding", [*base_in, *plan.map_args, *vf_args, *common, *rate, *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    if enc == "libx265":
        common = ["-c:v", "libx265", "-pix_fmt", "yuv420p", "-preset", "medium", "-tag:v", "hvc1"]
        # Use relative stats filename (executed with cwd=passlog_prefix.parent) so Windows drive ':' never splits x265-params
        stats = f"{passlog_prefix.name}.x265.log"
        if plan.is_two_pass and kbps:
            p1 = [*base_in, "-map", "0:v:0", *vf_args, *common, "-b:v", f"{kbps}k", "-x265-params", f"pass=1:stats={stats}:log-level=error", "-an", "-f", "null", NULL_SINK]
            p2 = [*base_in, *plan.map_args, *vf_args, *common, "-b:v", f"{kbps}k", "-x265-params", f"pass=2:stats={stats}:log-level=error", *plan.audio_args, *plan.mux_args, str(tmp_out)]
            return [("Pass 1/2 (Analyzing)", p1), ("Pass 2/2 (Encoding)", p2)]
        rate = ["-b:v", f"{kbps}k", "-x265-params", "log-level=error"] if kbps else ["-crf", "26", "-x265-params", "log-level=error"]
        return [("Encoding", [*base_in, *plan.map_args, *vf_args, *common, *rate, *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    if enc in {"h264_nvenc", "hevc_nvenc"}:
        tag = ["-tag:v", "hvc1"] if enc == "hevc_nvenc" else []
        common = ["-c:v", enc, "-pix_fmt", "yuv420p", "-preset", "p5", "-rc", "vbr", "-multipass", "fullres", *tag]
        rate = ["-b:v", f"{kbps}k", "-maxrate", f"{int(kbps * 1.2)}k", "-bufsize", f"{int(kbps * 2)}k"] if kbps else ["-cq", "23", "-b:v", "0"]
        return [("Encoding (GPU NVENC)", [*base_in, *plan.map_args, *vf_args, *common, *rate, *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    if enc == "libvpx-vp9":
        pix = "yuva420p" if plan.expected_alpha else "yuv420p"
        alpha_extra = ["-auto-alt-ref", "0"] if plan.expected_alpha else []
        common = ["-c:v", "libvpx-vp9", "-pix_fmt", pix, "-row-mt", "1", "-deadline", "good", "-cpu-used", "2", *alpha_extra]
        if plan.is_two_pass and kbps:
            p1 = [*base_in, "-map", "0:v:0", *vf_args, *common, "-b:v", f"{kbps}k", "-pass:v", "1", "-passlogfile:v", str(passlog_prefix), "-an", "-f", "null", NULL_SINK]
            p2 = [*base_in, *plan.map_args, *vf_args, *common, "-b:v", f"{kbps}k", "-pass:v", "2", "-passlogfile:v", str(passlog_prefix), *plan.audio_args, str(tmp_out)]
            return [("Pass 1/2 (Analyzing)", p1), ("Pass 2/2 (Encoding)", p2)]
        rate = ["-b:v", f"{kbps}k"] if kbps else ["-crf", "30", "-b:v", "0"]
        return [("Encoding (VP9)", [*base_in, *plan.map_args, *vf_args, *common, *rate, *plan.audio_args, str(tmp_out)])]

    if enc == "dnxhd":
        return [("Encoding (DNxHR)", [*base_in, *plan.map_args, *vf_args, "-c:v", "dnxhd", "-profile:v", plan.codec, "-pix_fmt", "yuv422p", *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    if enc == "qtrle":
        return [("Encoding (QuickTime RLE Alpha)", [*base_in, *plan.map_args, *vf_args, "-c:v", "qtrle", "-pix_fmt", "argb", *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    if enc == "png":
        return [("Encoding (PNG Alpha)", [*base_in, *plan.map_args, *vf_args, "-c:v", "png", "-pix_fmt", "rgba", "-compression_level", "6", *plan.audio_args, *plan.mux_args, str(tmp_out)])]

    # prores_4444_compact
    return [("Encoding (ProRes 4444 8-bit)", [*base_in, *plan.map_args, *vf_args, "-c:v", "prores_ks", "-profile:v", "4444", "-alpha_bits", "8", "-vendor", "apl0", "-qscale:v", "11", "-pix_fmt", "yuva444p10le", *plan.audio_args, *plan.mux_args, str(tmp_out)])]
