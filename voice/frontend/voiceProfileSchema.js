export const VOICE_PROFILE_SCHEMA = 'fstudio.voice_profile.v1'

export const VOICE_BODY_OPTIONS = [
  { id: 'deep', label: 'Deep / Heavy', hint: 'Thicker chest resonance + subtle low warmth' },
  { id: 'warm', label: 'Warm', hint: 'Smooth documentary low-end warmth' },
  { id: 'natural', label: 'Natural', hint: 'Clean neutral studio voice' },
  { id: 'light', label: 'Light / Thin', hint: 'Lighter, slightly thinner vocal weight' },
  { id: 'crisp', label: 'Crisp / Bright', hint: 'Clean high-end broadcast clarity' },
]

const VALID_BODIES = new Set(VOICE_BODY_OPTIONS.map((o) => o.id))

function clampNum(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, num))
}

function round2(num) {
  return Math.round(num * 100) / 100
}

export function buildProfileObject(settings, meta = {}) {
  return {
    schema: VOICE_PROFILE_SCHEMA,
    name: String(meta.name || settings.name || 'Custom Voice Profile').trim() || 'Custom Voice Profile',
    description: String(meta.description ?? settings.description ?? '').trim(),
    exaggeration: round2(clampNum(settings.exaggeration, 0.2, 1.0, 0.5)),
    cfg_weight: round2(clampNum(settings.cfg_weight, 0.1, 0.8, 0.45)),
    temperature: round2(clampNum(settings.temperature, 0.5, 0.98, 0.8)),
    repetition_penalty: round2(clampNum(settings.repetition_penalty, 1.0, 2.0, 1.2)),
    pause_ms: Math.round(clampNum(settings.pause_ms, 150, 1200, 450)),
    speed: round2(clampNum(settings.speed, 0.85, 1.15, 0.95)),
    pitch_semitones: round2(clampNum(settings.pitch_semitones, -4.0, 4.0, 0.0)),
    voice_body: VALID_BODIES.has(String(settings.voice_body || '').toLowerCase())
      ? String(settings.voice_body).toLowerCase()
      : 'natural',
    output_format: String(settings.output_format || 'wav').toLowerCase() === 'mp3' ? 'mp3' : 'wav',
  }
}

export function stringifyProfileJson(settings, meta = {}) {
  return JSON.stringify(buildProfileObject(settings, meta), null, 2)
}

/**
 * Forgiving parser for user- or AI-generated Voice Studio Pro JSON presets.
 * Strips ```json fences and accepts friendly aliases (emotion, pacing, pitch, body/tone, pause, format).
 */
export function parseProfileJson(rawText, fallbackSettings = {}) {
  const text = String(rawText || '').trim()
  if (!text) {
    return { ok: false, error: 'JSON is empty. Paste a Voice Studio Pro JSON preset or click Reset.' }
  }

  let clean = text
  const fenceMatch = clean.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenceMatch?.[1]) {
    clean = fenceMatch[1].trim()
  }

  let parsed
  try {
    parsed = JSON.parse(clean)
  } catch (err) {
    return { ok: false, error: `Invalid JSON syntax: ${err.message}` }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Root value must be a JSON object { ... }.' }
  }

  const pick = (...keys) => {
    for (const k of keys) {
      if (parsed[k] !== undefined && parsed[k] !== null && parsed[k] !== '') return parsed[k]
    }
    return undefined
  }

  const warnings = []
  let recognizedCount = 0

  const rawExag = pick('exaggeration', 'emotion', 'expressiveness')
  if (rawExag !== undefined) recognizedCount += 1

  const rawCfg = pick('cfg_weight', 'pacing', 'cfg')
  if (rawCfg !== undefined) recognizedCount += 1

  const rawTemp = pick('temperature', 'temp')
  if (rawTemp !== undefined) recognizedCount += 1

  const rawRep = pick('repetition_penalty', 'repeat_penalty')
  if (rawRep !== undefined) recognizedCount += 1

  const rawPause = pick('pause_ms', 'pause', 'sentence_pause_ms')
  if (rawPause !== undefined) recognizedCount += 1

  const rawSpeed = pick('speed', 'rate', 'tempo')
  if (rawSpeed !== undefined) recognizedCount += 1

  const rawPitch = pick('pitch_semitones', 'pitch', 'semitones')
  if (rawPitch !== undefined) recognizedCount += 1

  const rawBody = pick('voice_body', 'body', 'tone', 'thickness')
  if (rawBody !== undefined) recognizedCount += 1

  const rawFormat = pick('output_format', 'format')
  if (rawFormat !== undefined) recognizedCount += 1

  const rawName = pick('name', 'profile_name', 'title')
  if (rawName !== undefined) recognizedCount += 1

  const rawDesc = pick('description', 'notes')

  if (recognizedCount === 0) {
    return {
      ok: false,
      error: 'No Voice Studio Pro fields found (expected keys like exaggeration, cfg_weight, speed, pitch_semitones, voice_body, pause_ms).',
    }
  }

  let bodyVal = String(rawBody ?? fallbackSettings.voice_body ?? 'natural').trim().toLowerCase()
  if (bodyVal === 'heavy' || bodyVal === 'thick' || bodyVal === 'bass') bodyVal = 'deep'
  if (bodyVal === 'thin' || bodyVal === 'soft') bodyVal = 'light'
  if (bodyVal === 'bright' || bodyVal === 'clear') bodyVal = 'crisp'
  if (!VALID_BODIES.has(bodyVal)) {
    warnings.push(`Unknown voice_body "${rawBody}" — defaulted to "natural".`)
    bodyVal = 'natural'
  }

  let pauseNum = rawPause !== undefined ? Number(rawPause) : Number(fallbackSettings.pause_ms ?? 450)
  if (Number.isFinite(pauseNum) && pauseNum > 0 && pauseNum <= 5) {
    pauseNum = pauseNum * 1000 // Convert seconds (e.g. 0.5) to ms cleanly
  }

  const profile = buildProfileObject(
    {
      exaggeration: rawExag ?? fallbackSettings.exaggeration ?? 0.5,
      cfg_weight: rawCfg ?? fallbackSettings.cfg_weight ?? 0.45,
      temperature: rawTemp ?? fallbackSettings.temperature ?? 0.8,
      repetition_penalty: rawRep ?? fallbackSettings.repetition_penalty ?? 1.2,
      pause_ms: pauseNum,
      speed: rawSpeed ?? fallbackSettings.speed ?? 0.95,
      pitch_semitones: rawPitch ?? fallbackSettings.pitch_semitones ?? 0.0,
      voice_body: bodyVal,
      output_format: rawFormat ?? fallbackSettings.output_format ?? 'wav',
    },
    {
      name: rawName ?? fallbackSettings.name ?? 'AI Voice Profile',
      description: rawDesc ?? fallbackSettings.description ?? '',
    }
  )

  return { ok: true, profile, recognizedCount, warnings }
}

export function buildAiPromptTemplate(currentSettings) {
  const sample = stringifyProfileJson(currentSettings, {
    name: 'Example Documentary Deep Voice',
    description: 'Calm, slightly deeper storytelling voice',
  })
  return `Generate a JSON preset for Fstudio Voice Studio Pro (Chatterbox) matching the voice mood I describe below.
Return ONLY valid JSON following this exact schema and value limits:
- exaggeration (emotion): 0.20 to 1.00 (0.35 calm, 0.50 natural, 0.75 dramatic)
- cfg_weight (pacing): 0.10 to 0.80 (0.30 slower storytelling, 0.45 natural, 0.60 tighter)
- temperature (Turbo expressiveness): 0.50 to 0.98
- repetition_penalty: 1.00 to 2.00 (default 1.20)
- pause_ms: 150 to 1200 (milliseconds between sentences)
- speed: 0.85 to 1.15 (0.93 documentary, 0.98 natural, 1.05 energetic)
- pitch_semitones: -4.0 to +4.0 (negative = deeper/thicker voice e.g. -1.5; positive = lighter/thinner voice e.g. +1.5; 0 = original)
- voice_body: one of "deep" | "warm" | "natural" | "light" | "crisp"
- output_format: "wav" or "mp3"

Example JSON:
${sample}

Voice style I want: [DESCRIBE YOUR TARGET VOICE HERE]`
}
