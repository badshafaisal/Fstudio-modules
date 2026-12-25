export const LICENSE_PRESETS = [
  'Public Domain (Pre-1931)',
  'Public Domain (PD-USGov / PD NASA)',
  'Public Domain (PD-Harris-Ewing)',
  'Public Domain (LOC · No known restrictions)',
  'Public Domain (NARA · Unrestricted)',
  'CC0 1.0 Public Domain',
  'CC BY 4.0 (Attribution Required)',
  'CC BY 3.0 (Attribution Required)',
  'CC BY-SA 4.0 (ShareAlike — Risky for YouTube)',
  'CC BY-NC 4.0 (NonCommercial — Avoid)',
  'Licensed / Paid Stock',
  'Free Commercial License (Pixabay/Unsplash/Pexels)',
  'AI Generated (Original)',
  'Fair Use / Editorial',
]

export const CHANGE_CHIPS = ['Cropped', 'Color graded', 'Zoom / Ken Burns', 'No changes']

export const STATUS_META = {
  safe_pd: { label: 'Public Domain / CC0', tone: 'accent' },
  attribution: { label: 'Attribution Needed', tone: 'warning' },
  risky: { label: 'Risky / Avoid', tone: 'danger' },
  licensed: { label: 'Licensed', tone: 'info' },
  ai_generated: { label: 'AI Original', tone: 'purple' },
  fair_use: { label: 'Fair Use', tone: 'warning' },
  unverified: { label: 'Unverified', tone: 'neutral' },
}

export const SCOPE_OPTIONS = [
  { id: 'licensed_only', label: 'Licensed Folder Only' },
  { id: 'licensed_and_images', label: 'All Project Images' },
  { id: 'all_media', label: 'Images + Videos' },
]

export function todayIso() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function normalizeWebUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('//')) return `https:${s}`
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:\/|\?|#|$)/i.test(s)) return `https://${s}`
  return s
}

export function isDirectImageLink(rawUrl) {
  const s = normalizeWebUrl(rawUrl).toLowerCase()
  if (!s.startsWith('http://') && !s.startsWith('https://')) return false
  try {
    const u = new URL(s)
    if (u.hostname === 'upload.wikimedia.org') return true
    if (u.hostname.endsWith('wikimedia.org') && u.pathname.includes('/wiki/file:')) return false
    return /\.(jpg|jpeg|png|webp|gif|tif|tiff|bmp|avif)$/.test(u.pathname)
  } catch {
    return false
  }
}

export function parseSingleTimestamp(raw) {
  const m = String(raw || '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/)
  if (!m) return null
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

export function parseVideoTimeRanges(raw) {
  const txt = String(raw || '').trim()
  if (!txt) return []
  const re = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\s*[-–to]+\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2}))?/gi
  const ranges = []
  let m
  while ((m = re.exec(txt)) !== null) {
    const start = Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
    const end =
      m[5] !== undefined && m[6] !== undefined
        ? Math.max(start, Number(m[4] || 0) * 3600 + Number(m[5]) * 60 + Number(m[6]))
        : start
    ranges.push([start, end])
  }
  return ranges
}

export function rowMatchesTimestamp(row, querySec) {
  if (querySec === null) return false
  const ranges = parseVideoTimeRanges(row?.video_time)
  if (ranges.length > 0) {
    return ranges.some(([start, end]) => querySec >= start - 1 && querySec <= end + 1)
  }
  if (row?.start_sec === null || row?.start_sec === undefined) return false
  const start = Number(row.start_sec)
  const end = row.end_sec !== null && row.end_sec !== undefined ? Number(row.end_sec) : start
  return querySec >= start - 1 && querySec <= end + 1
}

export function getCcLicenseUrl(licenseType) {
  const low = String(licenseType || '').toLowerCase()
  if (low.includes('cc0')) return 'https://creativecommons.org/publicdomain/zero/1.0/'
  if (low.includes('by-sa') || low.includes('sharealike')) return 'https://creativecommons.org/licenses/by-sa/4.0/'
  if (low.includes('by-nc') || low.includes('noncommercial')) return 'https://creativecommons.org/licenses/by-nc/4.0/'
  if (low.includes('cc by 3') || low.includes('cc-by 3')) return 'https://creativecommons.org/licenses/by/3.0/'
  if (low.includes('cc by 2') || low.includes('cc-by 2')) return 'https://creativecommons.org/licenses/by/2.0/'
  if (low.includes('cc by') || low.includes('cc-by')) return 'https://creativecommons.org/licenses/by/4.0/'
  return ''
}

export function buildWaybackSaveUrl(rawUrl) {
  const s = normalizeWebUrl(rawUrl)
  if (!s.startsWith('http://') && !s.startsWith('https://')) return ''
  return `https://web.archive.org/save/${s}`
}

export function buildDisputeText(row) {
  const lic = String(row?.license_type || '').trim()
  const status = String(row?.license_status || 'unverified')
  const src = String(row?.original_source || '[Original Source / Archive ID]').trim()
  const url = String(row?.source_page_url || '[Verification Page URL]').trim()
  const dt = String(row?.download_date || todayIso()).trim()

  let opening = 'This image is in the Public Domain and free of known copyright restrictions.'
  if (status === 'attribution') {
    opening = `This image is properly used under a Creative Commons license (${lic || 'CC BY'}) with attribution.`
  } else if (status === 'licensed') {
    opening = `This media is legally licensed for commercial use (${lic || 'Commercial License'}).`
  } else if (status === 'ai_generated') {
    opening = `This image is original AI-generated artwork (${lic || 'AI Generated'}) and does not infringe third-party copyright.`
  }

  return `${opening}\nOriginal Source: ${src}\nVerification URL: ${url}\nLicense verified on ${dt}. Please release this claim.`
}

export function buildCreditText(row) {
  const lic = String(row?.license_type || 'CC BY 4.0').trim()
  const licUrl = getCcLicenseUrl(lic)
  const timeTag = row?.video_time ? `[${row.video_time}] ` : ''
  const title = row?.original_source || row?.file_name || 'Media'
  const parts = [
    `${timeTag}${title}`,
    row?.author ? `by ${row.author}` : '',
    row?.source_page_url ? `Source: ${row.source_page_url}` : '',
    `License: ${lic}${licUrl ? ` (${licUrl})` : ''}`,
    row?.changes_made ? `Changes made: ${row.changes_made}` : '',
  ].filter(Boolean)
  return parts.join(' | ')
}

export function buildAllYouTubeCredits(rows) {
  const eligible = (rows || []).filter(
    (r) => !r.file_missing && (r.license_status === 'attribution' || r.license_status === 'risky')
  )
  if (eligible.length === 0) return { text: '', count: 0, riskyCount: 0 }

  const sorted = [...eligible].sort((a, b) => {
    const sa = a.start_sec ?? Number.MAX_SAFE_INTEGER
    const sb = b.start_sec ?? Number.MAX_SAFE_INTEGER
    if (sa !== sb) return sa - sb
    return String(a.file_name || '').localeCompare(String(b.file_name || ''))
  })

  const lines = ['IMAGE CREDITS & ATTRIBUTION:', '']
  for (const r of sorted) {
    lines.push(`- ${buildCreditText(r)}`)
  }
  const riskyCount = sorted.filter((r) => r.license_status === 'risky').length
  return { text: lines.join('\n'), count: sorted.length, riskyCount }
}
