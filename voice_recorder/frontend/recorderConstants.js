export const FORMAT_OPTIONS = [
  { id: 'wav', label: 'WAV PCM (Studio / DaVinci)', supportsBitDepth: true, ext: '.wav' },
  { id: 'flac', label: 'FLAC (Lossless Compressed)', supportsBitDepth: true, ext: '.flac' },
  { id: 'mp3', label: 'MP3 (320 kbps)', supportsBitDepth: false, ext: '.mp3' },
  { id: 'aac', label: 'AAC / M4A (256 kbps)', supportsBitDepth: false, ext: '.m4a' },
  { id: 'raw_capture', label: 'Raw Browser Capture (Direct)', supportsBitDepth: false, ext: '.webm' },
]

export const BIT_DEPTH_OPTIONS = [
  { id: '16', label: '16-bit (Standard / DaVinci)' },
  { id: '24', label: '24-bit (Studio Headroom)' },
  { id: '32f', label: '32-bit Float (No Clipping · WAV)' },
]

export const SAMPLE_RATE_OPTIONS = [
  { id: 48000, label: '48 kHz (Video / DaVinci)' },
  { id: 44100, label: '44.1 kHz (Audio / Music)' },
  { id: 96000, label: '96 kHz (Hi-Res)' },
]

export const CHANNEL_OPTIONS = [
  { id: 'mono', label: 'Mono (Voiceover)' },
  { id: 'stereo', label: 'Stereo' },
]

export const DEFAULT_DSP = {
  polish_mode: 'polish',
  highpass_hz: 80,
  denoise: true,
  denoise_level: 'medium',
  compressor: true,
  normalize_lufs: -16,
  trim_silence: true,
  silence_threshold_db: -45,
}

export function sanitizeFilenameStem(raw, fallback = 'voice_take') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned.slice(0, 72)
}

export function extractFirstLineStem(scriptText, fallback = 'voice_take') {
  const lines = String(scriptText || '').split(/\r?\n/)
  for (const raw of lines) {
    // Strip markdown heading/bullet prefixes while keeping English & Bangla letters
    const cleaned = raw
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+>\d.)\]]+\s+/, '')
      .trim()
    if (!cleaned) continue
    // Take up to first 6 words so filenames stay clean
    const words = cleaned.split(/\s+/).slice(0, 6).join(' ')
    return sanitizeFilenameStem(words, fallback)
  }
  return fallback
}

export function deriveScriptTitleStem(scriptFile, scriptText, namingSource = 'auto') {
  const fileStem = scriptFile?.name
    ? sanitizeFilenameStem(scriptFile.name.replace(/\.[^.]+$/, ''), '')
    : ''
  const lineStem = extractFirstLineStem(scriptText, '')

  if (namingSource === 'filename') return fileStem || lineStem || 'voice_take'
  if (namingSource === 'first_line') return lineStem || fileStem || 'voice_take'
  // auto: prefer first line when typed/pasted or meaningful, combined with script filename
  if (fileStem && lineStem && fileStem.toLowerCase() !== lineStem.toLowerCase()) {
    return sanitizeFilenameStem(`${fileStem}_${lineStem}`, fileStem)
  }
  return fileStem || lineStem || 'voice_take'
}

export function collectScriptFiles(project) {
  if (!project?.children) return []
  const list = []
  const walk = (node) => {
    for (const child of node.children || []) {
      if (child.type === 'file' && (child.kind === 'text' || child.kind === 'subtitle')) {
        list.push(child)
      } else if (child.type === 'folder' && child.name !== '.fstudio_trash') {
        walk(child)
      }
    }
  }
  walk(project)
  return list
}

export function collectAudioFiles(project) {
  if (!project?.children) return []
  const list = []
  const walk = (node) => {
    for (const child of node.children || []) {
      if (child.type === 'file' && child.kind === 'audio') {
        list.push(child)
      } else if (child.type === 'folder' && child.name !== '.fstudio_trash') {
        walk(child)
      }
    }
  }
  walk(project)
  return list.sort((a, b) => (b.modified || 0) - (a.modified || 0))
}

export function collectAudioDestinations(project) {
  if (!project) return []
  const rootPath = project.path
  const opts = [{ label: `${project.name} (Root)`, path: rootPath }]
  const walk = (node, prefix = '') => {
    for (const c of node?.children || []) {
      if (c.type !== 'folder' || c.name === '.fstudio_trash') continue
      const label = prefix ? `${prefix}/${c.name}` : c.name
      opts.push({ label, path: c.path })
      walk(c, label)
    }
  }
  walk(project)
  return opts
}

export function findDefaultVoiceFolder(project) {
  if (!project) return ''
  const opts = collectAudioDestinations(project)
  const paths = new Set(opts.map((o) => o.path))
  for (const rel of ['03_Audio/Voiceover', '03_Audio', 'Audio']) {
    const cand = `${project.path}/${rel}`
    if (paths.has(cand)) return cand
  }
  // Allow auto-creating 03_Audio/Voiceover inside project if 03_Audio exists
  if (paths.has(`${project.path}/03_Audio`)) return `${project.path}/03_Audio/Voiceover`
  return project.path
}

export function formatTime(sec) {
  const s = Math.max(0, Number(sec || 0))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)} KB`
  return `${(n / 1_000_000).toFixed(2)} MB`
}

export function pickSupportedRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return ''
  const cands = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  return cands.find((m) => MediaRecorder.isTypeSupported?.(m)) || ''
}
