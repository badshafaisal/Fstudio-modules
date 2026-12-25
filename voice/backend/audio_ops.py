"""FFmpeg reference audio preparation & broadcast mastering helpers for Voice Studio Pro."""

import math
from pathlib import Path
import shutil
import subprocess
from backend.app.core.job_queue import job_queue
from backend.app.shared.ffmpeg_client import probe_duration_seconds, resolve_ffmpeg_exe

MIN_REF_SECONDS = 2.5
TURBO_MIN_REF_SECONDS = 5.2
TARGET_EXTENDED_SECONDS = 6.0

_RUBBERBAND_AVAILABLE: bool | None = None

VOICE_BODY_FILTERS: dict[str, list[str]] = {
    "deep": ["bass=g=3.5:f=125:w=0.8", "equalizer=f=210:t=q:w=1.2:g=1.4", "treble=g=-1.2:f=6500"],
    "warm": ["bass=g=2.0:f=140:w=0.8", "treble=g=-0.8:f=6000"],
    "natural": [],
    "light": ["highpass=f=110", "bass=g=-3.0:f=160:w=0.8", "treble=g=2.2:f=4200"],
    "crisp": ["highpass=f=85", "treble=g=3.0:f=5000:w=0.8"],
}


def _has_rubberband_filter(ffmpeg_exe: str, env: dict[str, str]) -> bool:
    global _RUBBERBAND_AVAILABLE
    if _RUBBERBAND_AVAILABLE is not None:
        return _RUBBERBAND_AVAILABLE
    try:
        out = subprocess.check_output(
            [ffmpeg_exe, "-hide_banner", "-filters"],
            env=env,
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        _RUBBERBAND_AVAILABLE = any(" rubberband " in line for line in out.splitlines())
    except Exception:
        _RUBBERBAND_AVAILABLE = False
    return _RUBBERBAND_AVAILABLE


def prepare_clean_reference_wav(
    src_media: Path,
    dest_wav: Path,
    tmp_dir: Path,
    env: dict[str, str],
) -> dict:
    """Extract, clean (highpass 70Hz + loudnorm, 24kHz mono), and auto-extend 2.5s–5.2s clips to ~6.0s."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    orig_dur = probe_duration_seconds(src_media, env)
    if orig_dur <= 0:
        raise RuntimeError("Could not read audio track from the selected reference clip.")
    if orig_dur < MIN_REF_SECONDS:
        raise RuntimeError(f"Clip is {orig_dur:.1f}s — record at least 6–10s for clean cloning.")

    clean_wav = tmp_dir / "ref_clean.wav"
    res = subprocess.run(
        [
            ffmpeg_exe,
            "-y",
            "-i",
            str(src_media),
            "-t",
            "15",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-af",
            "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11",
            "-c:a",
            "pcm_s16le",
            "-loglevel",
            "error",
            str(clean_wav),
        ],
        capture_output=True,
        text=True,
        env=env,
        timeout=45,
    )
    if res.returncode != 0 or not clean_wav.is_file():
        raise RuntimeError(
            f"Could not clean reference voice clip: {res.stderr.strip() or 'FFmpeg error'}"
        )

    actual_dur = probe_duration_seconds(clean_wav, env)
    if actual_dur < MIN_REF_SECONDS:
        raise RuntimeError(f"Clip is {actual_dur:.1f}s — record at least 6–10s for clean cloning.")

    if actual_dur < TURBO_MIN_REF_SECONDS:
        gap_sec = 0.3
        repeats = max(2, min(4, math.ceil((TARGET_EXTENDED_SECONDS + gap_sec) / (actual_dur + gap_sec))))
        sil_wav = tmp_dir / "ref_gap.wav"
        res_sil = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=24000:cl=mono",
                "-t",
                str(gap_sec),
                "-c:a",
                "pcm_s16le",
                "-loglevel",
                "error",
                str(sil_wav),
            ],
            capture_output=True,
            text=True,
            env=env,
            timeout=15,
        )
        if res_sil.returncode != 0 or not sil_wav.is_file():
            raise RuntimeError("Could not build silence padding for short reference clip.")

        cmd = [ffmpeg_exe, "-y", "-i", str(clean_wav), "-i", str(sil_wav)]
        stream_refs: list[str] = []
        for idx in range(repeats):
            stream_refs.append("[0:a]")
            if idx < repeats - 1:
                stream_refs.append("[1:a]")
        filter_complex = f"{''.join(stream_refs)}concat=n={len(stream_refs)}:v=0:a=1[out]"
        cmd.extend(
            [
                "-filter_complex",
                filter_complex,
                "-map",
                "[out]",
                "-t",
                "6.2",
                "-ac",
                "1",
                "-ar",
                "24000",
                "-c:a",
                "pcm_s16le",
                "-loglevel",
                "error",
                str(dest_wav),
            ]
        )
        res_ext = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30)
        if res_ext.returncode != 0 or not dest_wav.is_file():
            raise RuntimeError(
                f"Failed to extend short reference clip: {res_ext.stderr.strip() or 'FFmpeg error'}"
            )
        final_dur = probe_duration_seconds(dest_wav, env)
        return {"extended": True, "original_duration": actual_dur, "final_duration": final_dur}

    shutil.move(str(clean_wav), str(dest_wav))
    return {"extended": False, "original_duration": actual_dur, "final_duration": actual_dur}


def master_voice_output(
    raw_wav: Path,
    dest_file: Path,
    output_format: str,
    speed: float,
    job_id: str,
    env: dict[str, str],
    pitch_semitones: float = 0.0,
    voice_body: str = "natural",
) -> None:
    """Apply studio pitch/formant shaping, voice body EQ, pitch-preserving speed, and EBU R128 loudnorm."""
    ffmpeg_exe = resolve_ffmpeg_exe()
    af_parts: list[str] = []
    body = str(voice_body or "natural").strip().lower()
    semitones = max(-4.0, min(4.0, float(pitch_semitones or 0.0)))

    if abs(semitones) >= 0.05:
        ratio = 2.0 ** (semitones / 12.0)
        if _has_rubberband_filter(ffmpeg_exe, env):
            formant_mode = "shifted" if body in {"deep", "light"} else "preserved"
            af_parts.append(f"rubberband=pitch={ratio:.5f}:formant={formant_mode}")
        else:
            inv_ratio = max(0.5, min(2.0, 1.0 / ratio))
            af_parts.append(f"aresample=48000,asetrate={48000.0 * ratio:.2f},aresample=48000,atempo={inv_ratio:.5f}")

    af_parts.extend(VOICE_BODY_FILTERS.get(body, []))

    if abs(speed - 1.0) >= 0.005:
        af_parts.append(f"atempo={speed:.3f}")
    af_parts.append("loudnorm=I=-16:TP=-1.5:LRA=11")
    af_chain = ",".join(af_parts)

    if output_format == "mp3":
        codec_args = ["-vn", "-af", af_chain, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000"]
    else:
        codec_args = ["-vn", "-af", af_chain, "-c:a", "pcm_s16le", "-ar", "48000"]

    cmd = [ffmpeg_exe, "-y", "-i", str(raw_wav), *codec_args, "-loglevel", "error", str(dest_file)]
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    job_queue.set_proc(job_id, proc)
    try:
        _, stderr_out = proc.communicate()
        if job_queue.is_cancelled(job_id):
            dest_file.unlink(missing_ok=True)
            raise RuntimeError("Cancelled by user.")
        if proc.returncode != 0 or not dest_file.is_file():
            dest_file.unlink(missing_ok=True)
            raise RuntimeError(
                f"Studio mastering failed: {(stderr_out or '').strip() or f'exit code {proc.returncode}'}"
            )
    finally:
        job_queue.set_proc(job_id, None)
