export const ACTIVE_JOB_STATUSES = new Set(['queued', 'waiting', 'installing', 'loading', 'generating', 'exporting'])

export const SYNTHESIS_MODES = [
  { id: 'tts', label: 'Standard TTS', hint: 'Direct 48kHz multilingual synthesis (30+ langs)' },
  { id: 'voice_design', label: 'Voice Design', hint: 'Create any voice from text description' },
  { id: 'clone_controllable', label: 'Clone (No Transcript)', hint: 'Clone speaker timbre from ref audio + optional style' },
  { id: 'clone_ultimate', label: 'Ultimate Clone', hint: 'Highest likeness: ref audio + exact transcript' },
]

export const VOICE_DESIGN_PRESETS = [
  { label: 'Documentary Male', prompt: 'A calm, authoritative deep male documentary narrator with clear articulation and measured pacing' },
  { label: 'Mystery Thriller', prompt: 'A low, suspenseful male storyteller voice with dramatic pauses and mysterious undertone' },
  { label: 'Warm Female', prompt: 'A warm, gentle young female narrator with natural conversational intonation and crisp studio voice' },
  { label: 'News Anchor', prompt: 'A crisp, confident broadcast news anchor with steady energetic delivery' },
  { label: 'Calm Whisper', prompt: 'A soft, intimate whispering voice, calm and soothing, close microphone feel' },
]

export const QUALITY_PRESETS = [
  { id: 'fast', label: 'Fast Draft (6 steps)', cfg: 1.8, steps: 6, retry: true },
  { id: 'balanced', label: 'Studio Balanced (10 steps)', cfg: 2.0, steps: 10, retry: true },
  { id: 'hifi', label: 'Ultra Hi-Fi (20 steps)', cfg: 2.2, steps: 20, retry: true },
]

export const DEFAULT_PAUSE_TAGS = ['[pause 0.5s]', '[pause 1s]', '[pause 1.5s]', '[pause 2s]']

export function collectProjectFiles(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file') list.push(child)
    else if (child.type === 'folder' && child.name !== '.fstudio_trash') {
      list.push(...collectProjectFiles(child))
    }
  }
  return list
}

export function collectAudioFolders(project) {
  if (!project) return []
  const rootPath = `${project.path}/03_Audio`
  const audioNode = (project.children || []).find((c) => c.type === 'folder' && c.name === '03_Audio')
  const opts = []
  for (const c of audioNode?.children || []) {
    if (c.type === 'folder') opts.push({ label: `03_Audio/${c.name}`, path: c.path })
  }
  const voIdx = opts.findIndex((o) => o.label.toLowerCase().includes('voiceover'))
  if (voIdx > 0) {
    const [vo] = opts.splice(voIdx, 1)
    opts.unshift(vo)
  }
  if (opts.length === 0) opts.push({ label: '03_Audio/Voiceover', path: `${rootPath}/Voiceover` })
  opts.push({ label: '03_Audio (Root)', path: rootPath })
  return opts
}

export function formatGb(mb) {
  if (!mb) return '0 MB'
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  return `${Math.round(mb)} MB`
}

export function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function estimateDuration(text, speed = 1.0) {
  const cleaned = String(text || '').replace(/\[\s*pause\s+[\d.]+\s*(?:ms|s)?\s*\]/gi, ' ').trim()
  const words = cleaned ? cleaned.split(/\s+/).length : 0
  if (!words) return ''
  const sec = Math.max(1, Math.round(((words / 140) * 60) / Math.max(0.5, speed)))
  return sec < 60 ? `~${sec}s` : `~${Math.floor(sec / 60)}m ${sec % 60}s`
}

export function formatApiError(data, fallback = 'Request failed') {
  const detail = data?.detail
  if (!detail) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail.map((d) => d?.msg || '').filter(Boolean).join(' · ') || fallback
  }
  return fallback
}
