import { useEffect, useState } from 'react'
import {
  Clock,
  Download,
  ExternalLink,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  FormField,
  IconButton,
  Input,
  Modal,
  Panel,
  Select,
  Textarea,
} from '@fstudio/sdk'
import {
  CATEGORY_META,
  CATEGORY_OPTIONS,
  CREATOR_TAGS,
  STAGE_OPTIONS,
  buildEmbedSrc,
  formatSeconds,
  parseClockToSeconds,
} from './researchConstants.js'

export default function ResearchPlayerModal({
  item,
  hasDownloader = false,
  onClose,
  onSave,
  onRefreshMeta,
  onDownload,
  onNotify,
}) {
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('website')
  const [stage, setStage] = useState('inbox')
  const [startClock, setStartClock] = useState('')
  const [tags, setTags] = useState([])
  const [notes, setNotes] = useState('')
  const [tsNotes, setTsNotes] = useState([])
  const [newTsClock, setNewTsClock] = useState('')
  const [newTsText, setNewTsText] = useState('')
  const [jumpSec, setJumpSec] = useState(null)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (!item) return
    setTitle(item.title || '')
    setCategory(item.source_category || 'website')
    setStage(item.stage || 'inbox')
    setStartClock(item.start_sec > 0 ? formatSeconds(item.start_sec) : '')
    setTags(Array.isArray(item.tags) ? item.tags : [])
    setNotes(item.notes || '')
    setTsNotes(Array.isArray(item.timestamp_notes) ? item.timestamp_notes : [])
    setJumpSec(null)
    setNewTsClock('')
    setNewTsText('')
  }, [item])

  if (!item) return null

  const embedSrc = buildEmbedSrc(item, jumpSec)
  const isShort = item.embed_aspect === '9:16' || item.media_subtype === 'short'
  const cat = CATEGORY_META[category] || CATEGORY_META.website
  const canDownload = hasDownloader && (item.source_category === 'youtube' || item.source_category === 'social')

  const toggleTag = (tag) => {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }

  const handleAddTsNote = () => {
    const txt = newTsText.trim()
    if (!txt) return
    const sec = parseClockToSeconds(newTsClock)
    const label = newTsClock.trim() || formatSeconds(sec)
    setTsNotes((prev) => [...prev, { time: label, sec, text: txt }])
    setNewTsClock('')
    setNewTsText('')
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(item.id, {
        title: title.trim(),
        source_category: category,
        stage,
        start_sec: parseClockToSeconds(startClock),
        tags,
        notes,
        timestamp_notes: tsNotes,
      })
      onNotify?.('Saved research notes & settings', 'success')
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await onRefreshMeta(item.id)
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <Modal
      open={Boolean(item)}
      onClose={onClose}
      title={title || item.domain || 'Research Item'}
      subtitle={`· ${cat.label}${isShort ? ' · 9:16 Short' : ''}`}
      icon={Play}
      maxWidth="max-w-5xl"
    >
      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-y-auto max-h-[82vh]">
        {/* Left Pane: Adaptive 9:16 / 16:9 Iframe Player OR Rich Reader Preview */}
        <div className="lg:col-span-7 space-y-2.5 flex flex-col">
          {embedSrc ? (
            <div className="rounded-[var(--radius-md)] border border-line bg-stage overflow-hidden flex items-center justify-center min-h-[340px]">
              <iframe
                key={embedSrc}
                src={embedSrc}
                title={title || 'Embedded research media'}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                className={
                  isShort
                    ? 'w-[280px] sm:w-[310px] h-[520px] border-0 bg-canvas'
                    : 'w-full aspect-video min-h-[340px] border-0 bg-canvas'
                }
              />
            </div>
          ) : (
            <Panel className="p-4 space-y-3 bg-stage min-h-[260px] flex flex-col justify-between">
              <div className="space-y-2.5">
                {item.thumbnail_url && (
                  <img
                    src={item.thumbnail_url}
                    alt={item.title}
                    className="w-full max-h-56 object-contain rounded-[var(--radius-sm)] border border-line bg-canvas"
                  />
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={cat.tone} size="xs">{cat.label}</Badge>
                  {item.author && <Badge tone="neutral" size="xs">{item.author}</Badge>}
                  <Badge tone="neutral" size="xs" mono>{item.domain}</Badge>
                </div>
                {item.summary ? (
                  <p className="text-xs text-ink-2 leading-relaxed">{item.summary}</p>
                ) : (
                  <Alert tone="info" compact>
                    This website blocks inline iframe embedding for security. Use &ldquo;Open in Browser&rdquo; below to read while taking notes here.
                  </Alert>
                )}
              </div>
            </Panel>
          )}

          {/* Player Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-ink-muted truncate max-w-[340px]" title={item.url}>
              {item.url}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="xs" variant="subtle" icon={RefreshCw} loading={refreshing} onClick={handleRefresh}>
                Refresh Info
              </Button>
              {canDownload && (
                <Button size="xs" variant="secondary" icon={Download} onClick={() => onDownload(item)}>
                  Download Video
                </Button>
              )}
              <IconButton size="xs" variant="primary" icon={ExternalLink} href={item.url} label="Open original page in browser" />
            </div>
          </div>

          {/* Timestamped Clip Notes (Click any timestamp to jump YouTube player!) */}
          <Panel className="p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-accent" />
                Clip Timestamp Notes
              </span>
              <span className="text-[10px] text-ink-muted">Click a timestamp to jump player</span>
            </div>

            <div className="grid grid-cols-12 gap-1.5 items-center">
              <Input
                size="xs"
                mono
                value={newTsClock}
                onChange={(e) => setNewTsClock(e.target.value)}
                placeholder="01:24"
                className="col-span-3"
              />
              <Input
                size="xs"
                value={newTsText}
                onChange={(e) => setNewTsText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddTsNote())}
                placeholder="Why this moment matters (hook, B-roll, quote)..."
                className="col-span-7"
              />
              <Button size="xs" variant="secondary" icon={Plus} onClick={handleAddTsNote} className="col-span-2">
                Add
              </Button>
            </div>

            {tsNotes.length > 0 && (
              <div className="space-y-1 max-h-36 overflow-y-auto pt-1">
                {tsNotes.map((tn, idx) => (
                  <div
                    key={`${tn.time}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2 py-1 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => setJumpSec(tn.sec)}
                        className="font-mono font-semibold text-accent hover:underline shrink-0 cursor-pointer"
                        title="Jump player to this timestamp"
                      >
                        {tn.time || formatSeconds(tn.sec)}
                      </button>
                      <span className="text-ink truncate">{tn.text}</span>
                    </div>
                    <IconButton
                      size="xs"
                      variant="ghost"
                      icon={Trash2}
                      label="Remove timestamp note"
                      onClick={() => setTsNotes((prev) => prev.filter((_, i) => i !== idx))}
                    />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        {/* Right Pane: Strict Grid Metadata & Personal Notes */}
        <div className="lg:col-span-5 space-y-2.5 flex flex-col justify-between">
          <div className="space-y-2.5">
            <FormField label="Title">
              <Input size="xs" value={title} onChange={(e) => setTitle(e.target.value)} />
            </FormField>

            <div className="grid grid-cols-2 gap-2 items-start">
              <FormField label="Category">
                <Select size="xs" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Workflow Stage">
                <Select size="xs" value={stage} onChange={(e) => setStage(e.target.value)}>
                  {STAGE_OPTIONS.filter((s) => s.id !== 'all').map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </Select>
              </FormField>
            </div>

            <FormField label="Default Start Time" hint="MM:SS (for YouTube jump)">
              <Input
                size="xs"
                mono
                value={startClock}
                onChange={(e) => setStartClock(e.target.value)}
                placeholder="00:00"
              />
            </FormField>

            <FormField label="Creator Purpose Tags" hint="Click to toggle">
              <ChipGroup
                size="xxs"
                items={CREATOR_TAGS.map((t) => ({ id: t, label: t }))}
                onPick={(id) => toggleTag(id)}
                className="py-0.5"
              />
            </FormField>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {tags.map((t) => (
                  <button key={t} type="button" onClick={() => toggleTag(t)} className="cursor-pointer" title="Remove tag">
                    <Badge tone="accent" size="xs">{t} ×</Badge>
                  </button>
                ))}
              </div>
            )}

            <FormField label="Research Notes">
              <Textarea
                rows={6}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Key facts, script ideas, hook angle, why this video/source fits your project..."
                className="w-full"
              />
            </FormField>
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-line-subtle">
            <Button size="xs" variant="subtle" onClick={onClose}>
              Close
            </Button>
            <Button size="xs" variant="primary" icon={Save} loading={saving} onClick={handleSave}>
              Save Changes
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
