"""Modular FFmpeg audio encoding and DSP filter-chain builder.

Designed so future Voice Editing Tools (EQ, de-esser, pitch, splice, etc.)
can compose additional filter stages cleanly on top of the same pipeline.
"""
from dataclasses import dataclass
from pathlib import Path
import subprocess
from backend.app.shared.ffmpeg_client import get_portable_env, resolve_ffmpeg_exe
from .schemas import AudioDspOptions, AudioFormat, BitDepth, ChannelMode, SampleRate

DENOISE_NF = {
    "gentle": -32,
    "medium": -24,
    "strong": -17,
}

FORMAT_EXT: dict[AudioFormat, str] = {
    "wav": ".wav",
    "flac": ".flac",
    "mp3": ".mp3",
    "aac": ".m4a",
    "raw_capture": ".webm",
}


@dataclass(frozen=True)
class CodecSpec:
    ext: str
    codec_args: list[str]
    label: str


def resolve_codec_spec(
    fmt: AudioFormat,
    bit_depth: BitDepth,
    sample_rate: SampleRate,
    channels: ChannelMode,
    src_ext: str = ".webm",
) -> CodecSpec:
    ch = "1" if channels == "mono" else "2"
    sr = str(int(sample_rate))

    if fmt == "raw_capture":
        ext = src_ext if src_ext.startswith(".") else f".{src_ext or 'webm'}"
        return CodecSpec(ext=ext, codec_args=[], label="Raw Capture")

    if fmt == "wav":
        codec = {"16": "pcm_s16le", "24": "pcm_s24le", "32f": "pcm_f32le"}[bit_depth]
        bit_label = {"16": "16-bit", "24": "24-bit", "32f": "32-bit Float"}[bit_depth]
        return CodecSpec(
            ext=".wav",
            codec_args=["-c:a", codec, "-ar", sr, "-ac", ch],
            label=f"WAV {bit_label} · {int(sample_rate) / 1000:g}kHz",
        )

    if fmt == "flac":
        fmt_sample = "s16" if bit_depth == "16" else "s32"
        bit_label = "16-bit" if bit_depth == "16" else "24-bit"
        return CodecSpec(
            ext=".flac",
            codec_args=["-c:a", "flac", "-sample_fmt", fmt_sample, "-compression_level", "5", "-ar", sr, "-ac", ch],
            label=f"FLAC {bit_label} Lossless · {int(sample_rate) / 1000:g}kHz",
        )

    if fmt == "mp3":
        return CodecSpec(
            ext=".mp3",
            codec_args=["-c:a", "libmp3lame", "-b:a", "320k", "-ar", sr, "-ac", ch],
            label=f"MP3 320k · {int(sample_rate) / 1000:g}kHz",
        )

    # aac (.m4a)
    return CodecSpec(
        ext=".m4a",
        codec_args=["-c:a", "aac", "-b:a", "256k", "-ar", sr, "-ac", ch, "-movflags", "+faststart"],
        label=f"AAC 256k · {int(sample_rate) / 1000:g}kHz",
    )


def build_audio_filter_chain(dsp: AudioDspOptions) -> tuple[list[str], list[str]]:
    """Build reusable FFmpeg -af filter stages and summary tags."""
    if dsp.polish_mode == "raw":
        return [], []

    filters: list[str] = []
    tags: list[str] = []

    if dsp.highpass_hz > 0:
        filters.append(f"highpass=f={int(dsp.highpass_hz)}")
        tags.append(f"HP {int(dsp.highpass_hz)}Hz")

    if dsp.denoise:
        nf = DENOISE_NF.get(dsp.denoise_level, -24)
        filters.append(f"afftdn=nf={nf}")
        tags.append(f"Denoise ({dsp.denoise_level})")

    if dsp.trim_silence:
        th = int(dsp.silence_threshold_db)
        # Trim leading silence cleanly, then reverse -> trim trailing -> reverse back
        filters.append(
            f"silenceremove=start_periods=1:start_duration=0.04:start_threshold={th}dB,"
            f"areverse,silenceremove=start_periods=1:start_duration=0.08:start_threshold={th}dB,areverse"
        )
        tags.append("Auto-Trim")

    if dsp.compressor:
        filters.append("acompressor=threshold=-20dB:ratio=3:attack=8:release=140:makeup=2dB")
        tags.append("Comp")

    if dsp.normalize_lufs is not None:
        target_i = float(dsp.normalize_lufs)
        filters.append(f"loudnorm=I={target_i:g}:TP=-1.5:LRA=11")
        tags.append(f"{target_i:g} LUFS")
    elif dsp.compressor:
        filters.append("alimiter=limit=0.95:level=disabled")

    return filters, tags


def extract_ffmpeg_error(stderr: str) -> str:
    lines = [ln.strip() for ln in (stderr or "").splitlines() if ln.strip()]
    if not lines:
        return "FFmpeg audio processing failed."
    return " | ".join(lines[-4:])[:360]


def transcode_audio_file(
    src_file: Path,
    dest_file: Path,
    fmt: AudioFormat,
    bit_depth: BitDepth,
    sample_rate: SampleRate,
    channels: ChannelMode,
    dsp: AudioDspOptions,
) -> tuple[CodecSpec, list[str]]:
    """Run portable FFmpeg to trim, polish, and encode recorded/existing audio."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    env = get_portable_env()
    spec = resolve_codec_spec(fmt, bit_depth, sample_rate, channels, src_ext=src_file.suffix.lower())
    filters, tags = build_audio_filter_chain(dsp)

    cmd: list[str] = [ffmpeg_exe, "-y", "-hide_banner", "-loglevel", "error"]
    if dsp.trim_start_sec > 0.01:
        cmd.extend(["-ss", f"{dsp.trim_start_sec:.3f}"])
    if dsp.trim_end_sec is not None and dsp.trim_end_sec > dsp.trim_start_sec + 0.05:
        cmd.extend(["-to", f"{dsp.trim_end_sec:.3f}"])
    cmd.extend(["-i", str(src_file), "-vn"])

    if filters:
        cmd.extend(["-af", ",".join(filters)])
        cmd.extend(spec.codec_args)
    elif fmt == "raw_capture":
        # Zero re-encoding when raw_capture is requested with no trim/DSP
        has_trim = dsp.trim_start_sec > 0.01 or (dsp.trim_end_sec is not None and dsp.trim_end_sec > dsp.trim_start_sec + 0.05)
        if not has_trim:
            cmd.extend(["-c:a", "copy"])
        else:
            # Re-encode to opus/vorbis or copy when trimming container
            cmd.extend(["-c:a", "copy"])
    else:
        cmd.extend(spec.codec_args)

    cmd.append(str(dest_file))

    res = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=180)
    if res.returncode != 0 or not dest_file.is_file() or dest_file.stat().st_size == 0:
        dest_file.unlink(missing_ok=True)
        raise RuntimeError(extract_ffmpeg_error(res.stderr))

    return spec, tags
