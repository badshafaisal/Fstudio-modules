/**
 * Real-time Web Audio API Keyboard & Master Sound FX Preview Engine.
 * Supports:
 *   1. Built-in procedural synths (mech_thock, mech_click, typewriter, soft_tap, pop_tick)
 *   2. Uploaded global master sound files from data/sound_effects/ ("custom:<filename>")
 *   3. Custom Sound Packs ("pack:<pack_id>") cycling smoothly with zero consecutive repeats
 */

import { API_URL } from '@fstudio/sdk'

let sharedAudioCtx = null
let noiseBuffer = null
const decodedBufferCache = new Map() // filename -> { buffer, trimStartSec }
const inflightLoads = new Map() // filename -> Promise
const lastPackIdxMap = new Map() // packId -> last index

function getCtx() {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || window.webkitAudioContext
  if (!Ctor) return null
  if (!sharedAudioCtx) sharedAudioCtx = new Ctor()
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {})
  }
  return sharedAudioCtx
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer
  const len = Math.floor(ctx.sampleRate * 0.12)
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
  noiseBuffer = buf
  return buf
}

function computeTrimStartSec(audioBuffer) {
  const ch = audioBuffer.getChannelData(0)
  let peak = 0
  for (let i = 0; i < ch.length; i++) {
    const a = Math.abs(ch[i])
    if (a > peak) peak = a
  }
  if (peak <= 1e-5) return 0
  const thresh = peak * 0.035
  for (let i = 0; i < ch.length; i++) {
    if (Math.abs(ch[i]) >= thresh) {
      return Math.max(0, i / audioBuffer.sampleRate - 0.002)
    }
  }
  return 0
}

export async function loadCustomSfxBuffer(filename) {
  const clean = String(filename || '').replace(/^(custom:|master:)/, '').trim()
  if (!clean) return null
  if (decodedBufferCache.has(clean)) return decodedBufferCache.get(clean)
  if (inflightLoads.has(clean)) return inflightLoads.get(clean)

  const ctx = getCtx()
  if (!ctx) return null

  const prom = (async () => {
    try {
      const res = await fetch(`${API_URL}/api/subtitles/sfx/file/${encodeURIComponent(clean)}`)
      if (!res.ok) return null
      const arrBuf = await res.arrayBuffer()
      const decoded = await ctx.decodeAudioData(arrBuf.slice(0))
      const entry = { buffer: decoded, trimStartSec: computeTrimStartSec(decoded) }
      decodedBufferCache.set(clean, entry)
      return entry
    } catch {
      return null
    } finally {
      inflightLoads.delete(clean)
    }
  })()

  inflightLoads.set(clean, prom)
  return prom
}

export function evictCustomSfxBuffer(filename) {
  const clean = String(filename || '').replace(/^(custom:|master:)/, '').trim()
  if (clean) decodedBufferCache.delete(clean)
}

export function preloadSfxSelection(preset, sfxLibrary = null) {
  const id = String(preset || '').trim()
  if (!id) return
  if (id.startsWith('custom:') || id.startsWith('master:')) {
    loadCustomSfxBuffer(id)
    return
  }
  if (id.startsWith('pack:') && sfxLibrary?.packs) {
    const pkId = id.slice(5)
    const pk = sfxLibrary.packs.find((p) => p.id === pkId)
    for (const item of pk?.items || []) {
      if (item.startsWith('custom:') || item.startsWith('master:')) {
        loadCustomSfxBuffer(item)
      }
    }
  }
}

function playDecodedClip(ctx, entry, { volume, mult, maxSec = 0.55, delaySec = 0 }) {
  const startAt = ctx.currentTime + Math.max(0, delaySec)
  const src = ctx.createBufferSource()
  src.buffer = entry.buffer
  src.playbackRate.setValueAtTime(Math.max(0.65, Math.min(1.45, mult)), startAt)

  const gain = ctx.createGain()
  const vol = Math.max(0.05, Math.min(1.0, Number(volume || 0.55))) * 0.72
  const avail = Math.max(0.03, entry.buffer.duration - entry.trimStartSec)
  const playDur = Math.min(avail, maxSec)
  gain.gain.setValueAtTime(vol, startAt)
  if (playDur > 0.04) {
    gain.gain.setValueAtTime(vol, startAt + playDur - 0.02)
    gain.gain.linearRampToValueAtTime(0.001, startAt + playDur)
  }

  src.connect(gain).connect(ctx.destination)
  src.start(startAt, entry.trimStartSec, playDur)
}

function playSynthHit(ctx, preset, { volume, mult, delaySec = 0 }) {
  const now = ctx.currentTime + Math.max(0, delaySec)
  const vol = Math.max(0.05, Math.min(1.0, Number(volume || 0.55))) * 0.45

  const master = ctx.createGain()
  master.gain.setValueAtTime(vol, now)
  master.connect(ctx.destination)

  if (preset === 'pop_tick') {
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(560 * mult, now)
    osc.frequency.exponentialRampToValueAtTime(190 * mult, now + 0.032)
    g.gain.setValueAtTime(0.001, now)
    g.gain.linearRampToValueAtTime(1.0, now + 0.003)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.036)
    osc.connect(g).connect(master)
    osc.start(now)
    osc.stop(now + 0.04)
    return
  }

  const src = ctx.createBufferSource()
  src.buffer = getNoiseBuffer(ctx)
  const filt = ctx.createBiquadFilter()
  const ng = ctx.createGain()

  if (preset === 'mech_click') {
    filt.type = 'highpass'
    filt.frequency.setValueAtTime(2200 * mult, now)
    ng.gain.setValueAtTime(0.95, now)
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.025)
  } else if (preset === 'typewriter') {
    filt.type = 'bandpass'
    filt.frequency.setValueAtTime(2100 * mult, now)
    filt.Q.setValueAtTime(1.6, now)
    ng.gain.setValueAtTime(1.0, now)
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045)
  } else if (preset === 'soft_tap') {
    filt.type = 'lowpass'
    filt.frequency.setValueAtTime(2200 * mult, now)
    ng.gain.setValueAtTime(0.65, now)
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.022)
  } else {
    filt.type = 'lowpass'
    filt.frequency.setValueAtTime(2400 * mult, now)
    ng.gain.setValueAtTime(0.75, now)
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.028)
  }
  src.connect(filt).connect(ng).connect(master)
  src.start(now)
  src.stop(now + 0.055)

  const osc = ctx.createOscillator()
  const og = ctx.createGain()
  osc.type = 'triangle'
  const fStart = preset === 'mech_click' ? 320 : preset === 'soft_tap' ? 360 : preset === 'typewriter' ? 220 : 175
  const fEnd = preset === 'mech_thock' ? 68 : 110
  osc.frequency.setValueAtTime(fStart * mult, now)
  osc.frequency.exponentialRampToValueAtTime(fEnd * mult, now + 0.038)
  og.gain.setValueAtTime(preset === 'mech_thock' ? 0.9 : 0.45, now)
  og.gain.exponentialRampToValueAtTime(0.001, now + 0.044)
  osc.connect(og).connect(master)
  osc.start(now)
  osc.stop(now + 0.05)
}

function resolvePackChoice(packPresetId, sfxLibrary) {
  const pkId = String(packPresetId || '').slice(5)
  const pk = (sfxLibrary?.packs || []).find((p) => p.id === pkId)
  const items = pk?.items || []
  if (!items.length) return 'mech_thock'
  if (items.length === 1) return items[0]
  const prev = lastPackIdxMap.get(pkId) ?? -1
  let nextIdx = Math.floor(Math.random() * items.length)
  if (nextIdx === prev) nextIdx = (nextIdx + 1) % items.length
  lastPackIdxMap.set(pkId, nextIdx)
  return items[nextIdx]
}

export function playKeyboardPreviewHit(
  preset = 'mech_thock',
  volume = 0.55,
  pitchVariance = 0.08,
  sfxLibrary = null,
  delaySec = 0
) {
  const ctx = getCtx()
  if (!ctx) return

  let target = String(preset || 'mech_thock').trim()
  if (target.startsWith('pack:')) {
    target = resolvePackChoice(target, sfxLibrary)
  }

  const pVar = Math.max(0, Math.min(0.28, Number(pitchVariance ?? 0.08)))
  const mult = 1 + (Math.random() * 2 - 1) * pVar

  if (target.startsWith('custom:') || target.startsWith('master:')) {
    const clean = target.replace(/^(custom:|master:)/, '').trim()
    const cached = decodedBufferCache.get(clean)
    if (cached) {
      playDecodedClip(ctx, cached, { volume, mult, delaySec })
    } else {
      loadCustomSfxBuffer(clean).then((entry) => {
        if (entry) playDecodedClip(ctx, entry, { volume, mult, delaySec: 0 })
      })
    }
    return
  }

  playSynthHit(ctx, target, { volume, mult, delaySec })
}

/**
 * Compute per-word hit offsets matching backend/sfx_engine.py compute_word_hit_schedule 1:1.
 * Returns array of { offsetSec, velMult } relative to the word's start time.
 */
export function computeWordHitOffsets(
  wordText,
  wordDurationSec,
  { trigger = 'per_word', hitsPerWord = 1, charsPerClick = 2, wordIdx = 0, isMarked = false } = {}
) {
  const trig = String(trigger || 'per_word').trim().toLowerCase()
  if (trig === 'marked_only' && !isMarked) return []
  if (trig === 'every_2nd_word' && wordIdx % 2 === 1 && !isMarked) return []

  const dur = Math.max(0.04, Number(wordDurationSec || 0.25))
  let hits = 1
  if (trig === 'per_alphabet' || trig === 'per_word_burst') {
    const alphaLen = String(wordText || '').replace(/[^a-zA-Z0-9\u0980-\u09FF]/g, '').length
    const div = Math.max(1, Math.min(5, Number(charsPerClick || 2)))
    const desired = alphaLen > 0 ? Math.max(1, Math.floor(alphaLen / div)) : 1
    const maxCrisp = Math.max(1, Math.min(12, Math.floor(dur / 0.038) + 1))
    hits = Math.max(1, Math.min(desired, maxCrisp))
  } else if (trig === 'per_word') {
    hits = Math.max(1, Math.min(5, Number(hitsPerWord || 1)))
  }

  if (hits <= 1) return [{ offsetSec: 0, velMult: 1 }]

  const idealSpan = Math.min(dur * 0.86, Math.max(0.06, (hits - 1) * 0.095))
  const step = idealSpan / Math.max(1, hits - 1)
  const out = []
  for (let i = 0; i < hits; i++) {
    const jitter = i === 0 ? 0 : (Math.random() * 2 - 1) * 0.005
    out.push({
      offsetSec: Math.max(0, i * step + jitter),
      velMult: i === 0 ? 1 : 0.78 + Math.random() * 0.16,
    })
  }
  return out
}

/**
 * Play a realistic typing rhythm sample reflecting the user's selected sound/pack + click density!
 */
export async function auditionSfxPattern(
  preset = 'mech_thock',
  volume = 0.65,
  pitchVariance = 0.08,
  sfxLibrary = null,
  rhythmOpts = null
) {
  const id = String(preset || 'mech_thock').trim()
  if (id.startsWith('custom:') || id.startsWith('master:')) {
    await loadCustomSfxBuffer(id)
  } else if (id.startsWith('pack:') && sfxLibrary?.packs) {
    const pk = sfxLibrary.packs.find((p) => p.id === id.slice(5))
    await Promise.all(
      (pk?.items || [])
        .filter((it) => it.startsWith('custom:') || it.startsWith('master:'))
        .map((it) => loadCustomSfxBuffer(it))
    )
  }

  if (rhythmOpts) {
    // Demo 3 realistic words ("A", "Clark", "disappeared") so user hears exact Fixed vs Letter-divisor cadence!
    const demoWords = [
      { text: 'A', start: 0.0, dur: 0.16, marked: false },
      { text: 'Clark', start: 0.2, dur: 0.28, marked: true },
      { text: 'disappeared', start: 0.54, dur: 0.45, marked: false },
    ]
    demoWords.forEach((dw, idx) => {
      const hits = computeWordHitOffsets(dw.text, dw.dur, {
        trigger: rhythmOpts.trigger,
        hitsPerWord: rhythmOpts.hitsPerWord,
        charsPerClick: rhythmOpts.charsPerClick,
        wordIdx: idx,
        isMarked: dw.marked,
      })
      for (const h of hits) {
        playKeyboardPreviewHit(id, volume * h.velMult, pitchVariance, sfxLibrary, dw.start + h.offsetSec)
      }
    })
    return
  }

  const offsets = [0, 0.125, 0.24, 0.375]
  offsets.forEach((sec) => {
    playKeyboardPreviewHit(id, volume, pitchVariance, sfxLibrary, sec)
  })
}
