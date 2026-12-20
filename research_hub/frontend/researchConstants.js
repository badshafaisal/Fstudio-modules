export const CATEGORY_META = {
  youtube: { id: 'youtube', label: 'YouTube', tone: 'danger' },
  wikipedia: { id: 'wikipedia', label: 'Wikipedia', tone: 'info' },
  archives: { id: 'archives', label: 'Archives', tone: 'warning' },
  social: { id: 'social', label: 'Social & Clips', tone: 'purple' },
  ai_chat: { id: 'ai_chat', label: 'AI Chats', tone: 'accent' },
  website: { id: 'website', label: 'Websites', tone: 'neutral' },
}

export const CATEGORY_OPTIONS = [
  { id: 'all', label: 'All Categories' },
  { id: 'youtube', label: 'YouTube (Videos & Shorts)' },
  { id: 'wikipedia', label: 'Wikipedia & Wikimedia' },
  { id: 'archives', label: 'Archives & History' },
  { id: 'social', label: 'Social & Clips' },
  { id: 'ai_chat', label: 'AI Chats' },
  { id: 'website', label: 'Websites & Docs' },
]

export const STAGE_META = {
  inbox: { id: 'inbox', label: 'Inbox', tone: 'neutral' },
  shortlisted: { id: 'shortlisted', label: 'Shortlisted', tone: 'accent' },
  used: { id: 'used', label: 'Used in Video', tone: 'info' },
  archived: { id: 'archived', label: 'Archived', tone: 'warning' },
}

export const STAGE_OPTIONS = [
  { id: 'all', label: 'All Stages' },
  { id: 'inbox', label: 'Inbox' },
  { id: 'shortlisted', label: 'Shortlisted' },
  { id: 'used', label: 'Used in Video' },
  { id: 'archived', label: 'Archived' },
]

export const CREATOR_TAGS = [
  'Hook Idea',
  'B-Roll Ref',
  'Fact / Source',
  'Editing Style',
  'Voice / Pacing',
  'Script Ref',
]

export function formatSeconds(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  const p = (n) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${p(m)}:${p(rem)}` : `${p(m)}:${p(rem)}`
}

export function parseClockToSeconds(raw) {
  const s = String(raw || '').trim()
  if (!s) return 0
  if (/^\d+$/.test(s)) return Number(s)
  const parts = s.split(':').map((x) => Number(x))
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return 0
}

export function buildEmbedSrc(item, jumpSec = null) {
  const base = String(item?.embed_url || '').trim()
  if (!base) return ''
  if (!base.includes('youtube-nocookie.com/embed/')) return base
  try {
    const u = new URL(base)
    const sec = jumpSec !== null && jumpSec !== undefined ? Number(jumpSec) : Number(item?.start_sec || 0)
    if (sec > 0) u.searchParams.set('start', String(Math.floor(sec)))
    else u.searchParams.delete('start')
    u.searchParams.set('rel', '0')
    if (jumpSec !== null && jumpSec !== undefined) u.searchParams.set('autoplay', '1')
    return u.toString()
  } catch {
    return base
  }
}

export function buildYouTubeSourcesText(items) {
  const preferred = (items || []).filter((it) => it.stage === 'used')
  const pool = preferred.length > 0 ? preferred : (items || []).filter((it) => it.stage !== 'archived')
  if (pool.length === 0) return { text: '', count: 0 }

  const lines = ['SOURCES & FURTHER READING:', '']
  for (const it of pool) {
    const label = it.title || it.domain || it.url
    const by = it.author ? ` (${it.author})` : ''
    lines.push(`- ${label}${by}: ${it.url}`)
  }
  return { text: lines.join('\n'), count: pool.length }
}

export function buildAiResearchBrief(items, projectName = 'Project') {
  const pool = (items || []).filter((it) => it.stage !== 'archived')
  if (pool.length === 0) return { text: '', count: 0 }

  const lines = [`RESEARCH BRIEF — ${projectName}`, '']
  for (const it of pool) {
    const cat = CATEGORY_META[it.source_category]?.label || 'Web'
    const sub = it.media_subtype === 'short' ? ' [Short]' : ''
    lines.push(`## [${cat}${sub}] ${it.title || it.domain}`)
    lines.push(`URL: ${it.url}`)
    if (it.author) lines.push(`Author/Channel: ${it.author}`)
    if (it.summary) lines.push(`Summary: ${it.summary}`)
    if (it.notes) lines.push(`My Notes: ${it.notes}`)
    if (Array.isArray(it.timestamp_notes) && it.timestamp_notes.length > 0) {
      lines.push('Clip Timestamps:')
      for (const tn of it.timestamp_notes) {
        if (tn.text) lines.push(`- ${tn.time || formatSeconds(tn.sec)}: ${tn.text}`)
      }
    }
    lines.push('')
  }
  return { text: lines.join('\n').trim(), count: pool.length }
}
