export const DECIMAL_MB = 1_000_000
export const CONTAINER_OVERHEAD = 0.03
export const MIN_VIDEO_KBPS = 120

export const ACTIVE_JOB_STATUSES = new Set([
  'queued',
  'waiting',
  'compressing',
  'converting',
  'verifying',
])

export const CONTAINER_OPTIONS = [
  { value: 'mp4', label: 'MP4 (.mp4)' },
  { value: 'mov', label: 'MOV (.mov)' },
  { value: 'mkv', label: 'MKV (.mkv)' },
  { value: 'webm', label: 'WebM (.webm)' },
]

export const CONTAINER_VIDEO_CODECS = {
  mp4: ['h264', 'h265'],
  mov: ['h264', 'h265', 'qtrle', 'png', 'prores_4444_compact', 'dnxhr_lb', 'dnxhr_sq', 'dnxhr_hq'],
  mkv: ['h264', 'h265', 'vp9', 'qtrle', 'png', 'prores_4444_compact', 'dnxhr_lb', 'dnxhr_sq', 'dnxhr_hq'],
  webm: ['vp9'],
}

export const ALPHA_VIDEO_CODECS = new Set(['qtrle', 'png', 'prores_4444_compact', 'vp9'])
export const STANDARD_VIDEO_CODECS = new Set(['h264', 'h265', 'vp9'])

export const CODEC_LABELS = {
  h264: 'H.264 (Best compatibility)',
  h265: 'H.265 / HEVC (Better at small MB)',
  vp9: 'VP9 (WebM / MKV)',
  qtrle: 'QuickTime RLE Alpha (.mov · Lossless)',
  png: 'PNG RGBA Alpha (.mov · Lossless)',
  prores_4444_compact: 'ProRes 4444 8-bit Alpha (.mov · Compact)',
  dnxhr_lb: 'DNxHR LB (Resolve Proxy · Large)',
  dnxhr_sq: 'DNxHR SQ (Resolve Standard · Large)',
  dnxhr_hq: 'DNxHR HQ (Resolve High · Very Large)',
}

export const CONVERT_PRESETS = [
  { value: 'remux', label: 'Instant Lossless Remux (0% loss)', hint: 'Changes container without re-encoding' },
  { value: 'reencode', label: 'Smart Re-encode', hint: 'Standard H.264 / H.265 / VP9 encode' },
  { value: 'davinci_free', label: 'DaVinci Resolve Free (DNxHR .mov + PCM)', hint: 'Large editing file — Linux Free does not decode H.264/AAC' },
  { value: 'davinci_studio', label: 'DaVinci Studio (PCM 48kHz Audio)', hint: 'Use .mov or .mkv (PCM not allowed in .mp4)' },
  { value: 'alpha_qtrle', label: 'Alpha: QuickTime RLE (.mov · Lossless)', hint: 'Transparency-safe; size depends on content' },
  { value: 'alpha_png', label: 'Alpha: PNG RGBA (.mov · Lossless)', hint: 'Transparency-safe lossless PNG frames' },
  { value: 'alpha_prores_compact', label: 'Alpha: ProRes 4444 8-bit (.mov · Compact)', hint: 'Smaller than 16-bit master ProRes 4444' },
  { value: 'alpha_vp9_webm', label: 'Alpha: VP9 (.webm · Web/Archival only)', hint: 'Not for DaVinci Resolve (Resolve lists VP9 in .mov/.mp4)' },
]

export function allowedAudioModes(container) {
  const base = [
    { value: 'auto', label: 'Auto' },
    { value: '192k', label: '192 kbps' },
    { value: '128k', label: '128 kbps' },
    { value: '96k', label: '96 kbps' },
    { value: '64k', label: '64 kbps' },
    { value: 'copy', label: 'Copy original' },
    { value: 'none', label: 'Remove audio' },
  ]
  if (container === 'mov' || container === 'mkv') {
    base.splice(5, 0, { value: 'pcm_48k', label: 'PCM 48kHz (DaVinci)' })
  }
  return base
}

export function formatBytesDec(bytes) {
  const n = Number(bytes || 0)
  if (n <= 0) return '0 B'
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} GB`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 100_000_000 ? 1 : 2)} MB`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} KB`
  return `${n} B`
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return `${m}:${String(r).padStart(2, '0')}`
}

export function collectVideos(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file' && child.kind === 'video') list.push(child)
    else if (child.type === 'folder' && child.name !== '.fstudio_trash') list.push(...collectVideos(child))
  }
  return list
}

export function collectProjectFolders(project) {
  if (!project) return []
  const opts = [{ label: `${project.name} (Root)`, path: project.path }]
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

export function collectAudioSubfolders(project) {
  if (!project) return []
  const rootPath = `${project.path}/03_Audio`
  const audioNode = (project.children || []).find((c) => c.type === 'folder' && c.name === '03_Audio')
  const opts = []
  for (const c of audioNode?.children || []) {
    if (c.type === 'folder') opts.push({ label: `03_Audio/${c.name}`, path: c.path })
  }
  if (opts.length === 0) opts.push({ label: '03_Audio/Voiceover', path: `${rootPath}/Voiceover` })
  opts.push({ label: '03_Audio (Root)', path: rootPath })
  return opts
}

export function formatApiError(data, fallback = 'Request failed') {
  const detail = data?.detail
  if (!detail) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .slice(0, 3)
      .map((d) => {
        const loc = Array.isArray(d?.loc) ? d.loc.filter((x) => x !== 'body').join('.') : ''
        return loc ? `${loc}: ${d?.msg || ''}` : d?.msg || JSON.stringify(d)
      })
      .join(' · ')
  }
  return detail.message || JSON.stringify(detail)
}

export function estimateTargetBitrate(meta, targetMbRaw, audioMode, audioTracks, codec, resolution) {
  const targetMb = parseFloat(targetMbRaw)
  if (!meta || !meta.duration || !Number.isFinite(targetMb) || targetMb <= 0) return null
  if (!STANDARD_VIDEO_CODECS.has(codec)) return null

  const srcTracks = Number(meta.audio_count || 0)
  const keptTracks =
    srcTracks === 0 || audioTracks === 'none' || audioMode === 'none'
      ? 0
      : audioTracks === 'first'
      ? 1
      : srcTracks

  const targetBytes = targetMb * DECIMAL_MB
  const totalKbps = (targetBytes * 8 * (1 - CONTAINER_OVERHEAD)) / (meta.duration * 1000)

  let audioKbps = 0
  if (keptTracks > 0) {
    if (audioMode === 'pcm_48k') audioKbps = 1536
    else if (/^\d+k$/.test(audioMode)) audioKbps = parseInt(audioMode, 10)
    else if (audioMode === 'copy') audioKbps = 128
    else {
      audioKbps = 48
      for (const cand of [128, 96, 64, 48]) {
        if (totalKbps - cand * keptTracks >= Math.max(MIN_VIDEO_KBPS, totalKbps * 0.65)) {
          audioKbps = cand
          break
        }
      }
    }
  }

  const videoKbps = Math.round(totalKbps - audioKbps * keptTracks)
  if (videoKbps < MIN_VIDEO_KBPS) {
    const minAudio = keptTracks > 0 && audioMode === 'auto' ? 48 : audioKbps
    const minTotal = MIN_VIDEO_KBPS + minAudio * keptTracks
    const minMb = (minTotal * 1000 * meta.duration) / (8 * (1 - CONTAINER_OVERHEAD) * DECIMAL_MB)
    return {
      ok: false,
      minMb: Math.ceil(minMb * 100) / 100,
      keptTracks,
      error: `Too small for ${formatDuration(meta.duration)} (${keptTracks} audio track${keptTracks === 1 ? '' : 's'}) — min ~${(Math.ceil(minMb * 10) / 10).toFixed(1)} MB`,
    }
  }

  let w = meta.width || 1920
  let h = meta.height || 1080
  const cap = { '1080p': 1080, '720p': 720, '480p': 480 }[resolution]
  if (cap && Math.min(w, h) > cap) {
    const scale = cap / Math.min(w, h)
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }
  const eff = videoKbps * (codec === 'h265' || codec === 'vp9' ? 1.35 : 1)
  const bpp = (eff * 1000) / (Math.max(1, w * h) * 30)
  let qualityLabel = 'High'
  let qualityTone = 'accent'
  if (bpp < 0.045) {
    qualityLabel = 'Very tight'
    qualityTone = 'danger'
  } else if (bpp < 0.08) {
    qualityLabel = 'Low (try 720p)'
    qualityTone = 'warning'
  } else if (bpp < 0.14) {
    qualityLabel = 'Good'
    qualityTone = 'info'
  }

  return { ok: true, videoKbps, audioKbps, keptTracks, qualityLabel, qualityTone, outW: w, outH: h }
}
