"""Sample-accurate 48kHz stereo Keyboard / Word SFX synthesis engine for Subtitle Studio.

Generates royalty-free procedural mechanical keyboard, typewriter, soft laptop tap,
and minimal UI pop sounds (or loads a user's custom .wav/.mp3 clip) synced to every
word's exact timestamp in a SubtitleDraft. Zero external audio dependencies.
"""

import hashlib
import math
from pathlib import Path
import subprocess
import tempfile
import wave
import numpy as np
from backend.app.core.path_guard import resolve_safe_path
from backend.app.shared.ffmpeg_client import get_portable_env, resolve_ffmpeg_exe
from .draft_cache import filter_active_segments, resolve_effective_cue_style
from .schemas import SfxConfig, SubtitleDraft, SubtitleStyleConfig
from .sfx_library import get_sfx_pack_items, resolve_sfx_file_path

SFX_SAMPLE_RATE = 48000


def _resample_linear(sig: np.ndarray, pitch_ratio: float) -> np.ndarray:
    if abs(pitch_ratio - 1.0) < 0.004 or sig.size < 8:
        return sig
    new_len = max(8, int(round(sig.size / pitch_ratio)))
    x_old = np.linspace(0.0, 1.0, sig.size, dtype=np.float32)
    x_new = np.linspace(0.0, 1.0, new_len, dtype=np.float32)
    return np.interp(x_new, x_old, sig).astype(np.float32)


def _one_pole_lowpass(x: np.ndarray, cutoff_hz: float, sr: int = SFX_SAMPLE_RATE) -> np.ndarray:
    alpha = min(0.99, max(0.005, (2.0 * math.pi * cutoff_hz) / (2.0 * math.pi * cutoff_hz + sr)))
    out = np.empty_like(x)
    y = 0.0
    for i in range(x.size):
        y = y + alpha * (float(x[i]) - y)
        out[i] = y
    return out


def _synth_keystroke(preset: str, rng: np.random.Generator, sr: int = SFX_SAMPLE_RATE) -> np.ndarray:
    """Synthesize a crisp, natural mono float32 keystroke sample for the given preset."""
    if preset == "mech_click":
        n = int(sr * 0.048)
        t = np.arange(n, dtype=np.float32) / sr
        noise = rng.standard_normal(n).astype(np.float32)
        click_env = np.exp(-t * 280.0)
        high_ping = np.sin(2.0 * np.pi * (3650.0 * t)) * np.exp(-t * 210.0) * 0.55
        body = np.sin(2.0 * np.pi * (240.0 * t)) * np.exp(-t * 95.0) * 0.45
        hp_noise = noise - _one_pole_lowpass(noise, 1800.0, sr)
        sig = hp_noise * click_env * 0.72 + high_ping + body
    elif preset == "typewriter":
        n = int(sr * 0.068)
        t = np.arange(n, dtype=np.float32) / sr
        noise = rng.standard_normal(n).astype(np.float32)
        strike = (noise - _one_pole_lowpass(noise, 1100.0, sr)) * np.exp(-t * 170.0) * 0.78
        metal1 = np.sin(2.0 * np.pi * 1950.0 * t) * np.exp(-t * 140.0) * 0.42
        metal2 = np.sin(2.0 * np.pi * 4320.0 * t) * np.exp(-t * 240.0) * 0.28
        wood = np.sin(2.0 * np.pi * (175.0 * np.exp(-t * 18.0)) * t) * np.exp(-t * 70.0) * 0.50
        sig = strike + metal1 + metal2 + wood
    elif preset == "soft_tap":
        n = int(sr * 0.036)
        t = np.arange(n, dtype=np.float32) / sr
        noise = rng.standard_normal(n).astype(np.float32)
        tap = _one_pole_lowpass(noise, 2400.0, sr) * np.exp(-t * 260.0) * 0.55
        body = np.sin(2.0 * np.pi * 340.0 * t) * np.exp(-t * 150.0) * 0.42
        sig = tap + body
    elif preset == "pop_tick":
        n = int(sr * 0.042)
        t = np.arange(n, dtype=np.float32) / sr
        freq = 560.0 * np.exp(-t * 26.0) + 180.0
        phase = np.cumsum(2.0 * np.pi * freq / sr, dtype=np.float32)
        attack = np.minimum(1.0, t / 0.0025)
        sig = np.sin(phase) * attack * np.exp(-t * 115.0) * 0.85
    else:
        # Default: mech_thock (creamy mechanical keyboard downstroke + subtle upstroke)
        n = int(sr * 0.062)
        t = np.arange(n, dtype=np.float32) / sr
        noise = rng.standard_normal(n).astype(np.float32)
        thock_f = 165.0 * np.exp(-t * 28.0) + 68.0
        phase = np.cumsum(2.0 * np.pi * thock_f / sr, dtype=np.float32)
        body = np.sin(phase) * np.exp(-t * 82.0) * 0.78
        transient = _one_pole_lowpass(noise, 2600.0, sr) * np.exp(-t * 240.0) * 0.52
        # Subtle keycap upstroke ~24ms later
        up_idx = int(sr * 0.024)
        up_sig = np.zeros(n, dtype=np.float32)
        if up_idx < n - 10:
            tu = np.arange(n - up_idx, dtype=np.float32) / sr
            up_sig[up_idx:] = (
                _one_pole_lowpass(rng.standard_normal(n - up_idx).astype(np.float32), 3200.0, sr)
                * np.exp(-tu * 320.0)
                * 0.22
            )
        sig = body + transient + up_sig

    peak = float(np.max(np.abs(sig))) if sig.size else 1.0
    if peak > 1e-5:
        sig = sig / peak
    fade_out = min(64, sig.size // 4)
    if fade_out > 4:
        sig[-fade_out:] *= np.linspace(1.0, 0.0, fade_out, dtype=np.float32)
    return sig.astype(np.float32)


def _decode_audio_hit_mono(src: Path, sr: int = SFX_SAMPLE_RATE, max_sec: float = 0.55) -> np.ndarray | None:
    if not src.is_file():
        return None
    ffmpeg_exe = resolve_ffmpeg_exe()
    with tempfile.TemporaryDirectory(prefix="fstudio_sfx_") as td:
        out_wav = Path(td) / "sfx_custom.wav"
        res = subprocess.run(
            [
                ffmpeg_exe, "-y", "-i", str(src),
                "-t", "2.0", "-vn", "-ac", "1", "-ar", str(sr),
                "-c:a", "pcm_s16le", "-loglevel", "error", str(out_wav),
            ],
            capture_output=True,
            text=True,
            env=get_portable_env(),
            timeout=20,
        )
        if res.returncode != 0 or not out_wav.is_file():
            return None
        with wave.open(str(out_wav), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
        if not raw:
            return None
        arr = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        peak = float(np.max(np.abs(arr))) if arr.size else 0.0
        if peak <= 1e-5:
            return None
        arr = arr / peak

        # Auto-trim leading silence (common in Pixabay/Freesound MP3s) so every word hits dead-on!
        above = np.flatnonzero(np.abs(arr) >= 0.035)
        if above.size > 0:
            lead_in = max(0, int(above[0]) - int(sr * 0.002))
            arr = arr[lead_in:]

        max_samples = max(64, int(sr * max_sec))
        if arr.size > max_samples:
            arr = arr[:max_samples]

        # Smooth tail fade-out prevents clicks when capped
        fade_n = min(int(sr * 0.018), arr.size // 4)
        if fade_n > 4:
            arr[-fade_n:] *= np.linspace(1.0, 0.0, fade_n, dtype=np.float32)
        return arr.astype(np.float32)


def _load_custom_sfx_mono(spec: str, sr: int = SFX_SAMPLE_RATE) -> np.ndarray | None:
    rel = (spec or "").strip()
    if not rel:
        return None
    # 1. Global Master Sound Effects folder (data/sound_effects/<filename>)
    if rel.startswith("custom:") or rel.startswith("master:"):
        try:
            src = resolve_sfx_file_path(rel)
            return _decode_audio_hit_mono(src, sr=sr)
        except Exception:
            return None
    # 2. Legacy project-relative audio clip path
    try:
        src = resolve_safe_path(rel, allow_root=False)
        return _decode_audio_hit_mono(src, sr=sr)
    except Exception:
        return None


def compute_word_hit_schedule(
    word_text: str,
    t0: float,
    t1: float,
    trigger: str,
    hits_per_word: int = 1,
    chars_per_click: int = 2,
    word_idx: int = 0,
    is_marked: bool = False,
    seed_str: str = "",
) -> list[tuple[float, float]]:
    """
    Compute realistic (timestamp_sec, velocity_mult) hits for a single spoken word.
      - per_word: exact `hits_per_word` (1..5) hits per word
      - per_alphabet / per_word_burst: `max(1, alpha_len // chars_per_click)` (e.g. 5 letters ÷ 2 -> 2 hits; 10 ÷ 2 -> 5 hits; min 1/word)
      - every_2nd_word: 1 hit on even words + always on marked words (clean for long fast paragraphs)
      - marked_only: only fires on marked / emphasis / highlight words
    """
    trig = str(trigger or "per_word").strip().lower()
    if trig == "marked_only" and not is_marked:
        return []
    if trig == "every_2nd_word" and (word_idx % 2 == 1) and not is_marked:
        return []

    dur = max(0.04, float(t1) - float(t0))
    if trig in {"per_alphabet", "per_word_burst"}:
        alpha_len = len("".join(ch for ch in str(word_text or "") if ch.isalnum()))
        div = max(1, min(5, int(chars_per_click or 2)))
        desired = max(1, alpha_len // div) if alpha_len > 0 else 1
        # Cap hits so fast words stay crisp (min ~38ms between consecutive clicks) and never buzz
        max_crisp = max(1, min(12, int(dur / 0.038) + 1))
        hits = max(1, min(desired, max_crisp))
    elif trig == "per_word":
        hits = max(1, min(5, int(hits_per_word or 1)))
    else:
        hits = 1

    if hits == 1:
        return [(t0, 1.0)]

    # Spread hits naturally across the spoken word duration with subtle human cadence
    h_seed = int(hashlib.md5(f"cadence:{seed_str}".encode("utf-8")).hexdigest()[:8], 16)
    rng = np.random.default_rng(h_seed)
    ideal_span = min(dur * 0.86, max(0.06, (hits - 1) * 0.095))
    step = ideal_span / max(1, hits - 1)

    schedule: list[tuple[float, float]] = []
    for i in range(hits):
        jitter = 0.0 if i == 0 else float(rng.uniform(-0.006, 0.006))
        ht = max(t0, t0 + i * step + jitter)
        vel = 1.0 if i == 0 else float(rng.uniform(0.76, 0.94))
        schedule.append((ht, vel))
    return schedule


def collect_sfx_events(
    draft: SubtitleDraft,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
) -> tuple[list[dict], float]:
    """Collect sorted timeline-relative SFX trigger events (time_sec, preset, volume, pitch_var, custom_path)."""
    active_segs, trim_offset, out_duration = filter_active_segments(draft)
    events: list[dict] = []

    for seg in active_segs:
        st = resolve_effective_cue_style(draft.style, seg, presets_by_id)
        sfx: SfxConfig = st.sfx
        if not sfx.enabled:
            continue

        words = [w for w in (seg.words or []) if (w.text or "").strip()]
        if not words and (seg.text or "").strip():
            toks = seg.text.strip().split()
            step = max(0.08, float(seg.end) - float(seg.start)) / len(toks)
            words = [
                type("W", (), {
                    "text": tk,
                    "start": float(seg.start) + i * step,
                    "end": float(seg.start) + (i + 1) * step,
                    "marker": False,
                    "emphasis": False,
                    "highlight": False,
                })()
                for i, tk in enumerate(toks)
            ]

        for idx, w in enumerate(words):
            is_marked = bool(getattr(w, "marker", False) or getattr(w, "emphasis", False) or getattr(w, "highlight", False))
            t0 = max(0.0, float(w.start) - trim_offset)
            t1 = max(t0 + 0.04, float(w.end) - trim_offset)
            seed_str = f"{seg.id}:{idx}:{w.text}"
            schedule = compute_word_hit_schedule(
                word_text=str(w.text or ""),
                t0=t0,
                t1=t1,
                trigger=sfx.trigger,
                hits_per_word=int(getattr(sfx, "hits_per_word", 1) or 1),
                chars_per_click=int(getattr(sfx, "chars_per_click", 2) or 2),
                word_idx=idx,
                is_marked=is_marked,
                seed_str=seed_str,
            )
            for h_i, (ht, vel_mult) in enumerate(schedule):
                if 0.0 <= ht <= out_duration:
                    events.append({
                        "t": ht,
                        "preset": sfx.preset,
                        "volume": float(sfx.volume) * vel_mult,
                        "pitch_variance": float(sfx.pitch_variance),
                        "custom_path": sfx.custom_path,
                        "seed": f"{seed_str}:{h_i}",
                    })

    events.sort(key=lambda e: e["t"])
    return events, out_duration


def draft_has_sfx_enabled(
    draft: SubtitleDraft,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
) -> bool:
    if draft.style.sfx.enabled:
        return True
    active_segs, _, _ = filter_active_segments(draft)
    for seg in active_segs:
        st = resolve_effective_cue_style(draft.style, seg, presets_by_id)
        if st.sfx.enabled:
            return True
    return False


def render_sfx_wav(
    draft: SubtitleDraft,
    dest_wav: Path,
    presets_by_id: dict[int, SubtitleStyleConfig] | None = None,
    force_enable: bool = False,
) -> dict:
    """
    Render a full-timeline 48kHz stereo 16-bit PCM WAV containing sample-accurate keyboard SFX.
    If force_enable=True (e.g. explicit Export SFX Only), uses draft.style.sfx preset even if toggle is off.
    """
    eff_draft = draft
    if force_enable and not draft_has_sfx_enabled(draft, presets_by_id):
        eff_draft = draft.model_copy(deep=True)
        eff_draft.style.sfx.enabled = True

    events, duration = collect_sfx_events(eff_draft, presets_by_id=presets_by_id)
    total_samples = max(SFX_SAMPLE_RATE, int(math.ceil((duration + 0.15) * SFX_SAMPLE_RATE)))
    stereo = np.zeros((total_samples, 2), dtype=np.float32)

    custom_cache: dict[str, np.ndarray | None] = {}
    pack_cache: dict[str, list[str]] = {}
    last_pack_choice: dict[str, int] = {}

    for ev in events:
        h = int(hashlib.md5(ev["seed"].encode("utf-8")).hexdigest()[:8], 16)
        rng = np.random.default_rng(h)
        preset = str(ev["preset"] or "mech_thock")

        # Resolve Sound Pack ("pack:<id>") into a varied sound per word (never repeating consecutively)
        if preset.startswith("pack:"):
            if preset not in pack_cache:
                pack_cache[preset] = get_sfx_pack_items(preset)
            items = pack_cache[preset]
            if items:
                if len(items) == 1:
                    chosen_idx = 0
                else:
                    prev_idx = last_pack_choice.get(preset, -1)
                    chosen_idx = int(rng.integers(0, len(items)))
                    if chosen_idx == prev_idx:
                        chosen_idx = (chosen_idx + 1) % len(items)
                last_pack_choice[preset] = chosen_idx
                preset = items[chosen_idx]
            else:
                preset = "mech_thock"

        base_sig: np.ndarray | None = None
        if preset.startswith("custom:") or preset.startswith("master:"):
            if preset not in custom_cache:
                custom_cache[preset] = _load_custom_sfx_mono(preset)
            base_sig = custom_cache[preset]
        elif preset == "custom":
            cpath = str(ev.get("custom_path") or "")
            if cpath not in custom_cache:
                custom_cache[cpath] = _load_custom_sfx_mono(cpath)
            base_sig = custom_cache[cpath]
        if base_sig is None:
            base_sig = _synth_keystroke(preset, rng)

        pvar = max(0.0, min(0.35, float(ev["pitch_variance"])))
        ratio = 1.0 + float(rng.uniform(-pvar, pvar)) if pvar > 0.001 else 1.0
        vel = float(ev["volume"]) * float(rng.uniform(0.88, 1.06))
        hit = _resample_linear(base_sig, ratio) * vel

        # Subtle natural stereo typing spread (-10%..+10%)
        pan = float(rng.uniform(-0.12, 0.12))
        l_gain = math.sqrt(0.5 * (1.0 - pan)) * 1.15
        r_gain = math.sqrt(0.5 * (1.0 + pan)) * 1.15

        start_idx = max(0, int(round(float(ev["t"]) * SFX_SAMPLE_RATE)))
        end_idx = min(total_samples, start_idx + hit.size)
        seg_len = end_idx - start_idx
        if seg_len <= 0:
            continue
        stereo[start_idx:end_idx, 0] += hit[:seg_len] * l_gain
        stereo[start_idx:end_idx, 1] += hit[:seg_len] * r_gain

    # Soft limiter prevents any digital clipping on rapid bursts
    stereo = np.tanh(stereo * 0.92).astype(np.float32)
    pcm16 = np.clip(stereo * 32767.0, -32768.0, 32767.0).astype("<i2")

    dest_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dest_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SFX_SAMPLE_RATE)
        wf.writeframes(pcm16.tobytes())

    return {
        "events": len(events),
        "duration": round(total_samples / float(SFX_SAMPLE_RATE), 3),
        "sample_rate": SFX_SAMPLE_RATE,
    }
