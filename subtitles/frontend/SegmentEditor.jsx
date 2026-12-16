import { useState } from 'react'
import { Check, Eye, EyeOff, Flame, Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge, Button, IconButton, Input } from '@fstudio/sdk'
import { formatTs, isCueRenderedInRanges } from './subtitleUtils.js'

export default function SegmentEditor({
  segments,
  renderRanges,
  currentTime,
  selectedCueId,
  presetsById,
  onSelectCue,
  onSeek,
  onToggleCueEnabled,
  onBulkToggle,
  onAddHook,
  onUpdateSegmentText,
  onCycleWordStyle,
  onDeleteSegment,
}) {
  const [editingId, setEditingId] = useState('')
  const [editValue, setEditValue] = useState('')

  const startEdit = (seg) => {
    setEditingId(seg.id)
    setEditValue(seg.text || '')
  }

  const commitEdit = (segId) => {
    onUpdateSegmentText(segId, editValue)
    setEditingId('')
    setEditValue('')
  }

  const enabledCount = (segments || []).filter((s) => isCueRenderedInRanges(s, renderRanges)).length

  if (!segments?.length) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-line-subtle bg-input p-4 text-xs text-ink-muted">
        <span>Transcribe a video/audio clip or insert a standalone video hook.</span>
        {onAddHook && (
          <Button variant="subtle" size="xs" icon={Flame} onClick={onAddHook}>
            + Add Hook Title
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-1.5">
      {/* Compact Header Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-ink-muted px-0.5">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-ink">
            Lines ({enabledCount}/{segments.length} rendered)
          </span>
          <span className="hidden xl:inline">· Click word: Normal → Pop → Accent → Marker</span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="subtle"
            size="xs"
            icon={Plus}
            onClick={onAddHook}
            title="Insert a standalone Hook title at the current playhead"
          >
            Add Hook
          </Button>
          <button
            type="button"
            onClick={() => onBulkToggle?.('all')}
            className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-line-subtle bg-surface hover:text-ink cursor-pointer"
            title="Enable all lines for .mov render"
          >
            All
          </button>
          <button
            type="button"
            onClick={() => onBulkToggle?.('mute')}
            className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-line-subtle bg-surface hover:text-ink cursor-pointer"
            title="Mute all lines"
          >
            Mute
          </button>
          <button
            type="button"
            onClick={() => onBulkToggle?.('hooks')}
            className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-line-subtle bg-surface hover:text-ink cursor-pointer"
            title="Enable only Hook lines for .mov render"
          >
            Hooks
          </button>
        </div>
      </div>

      {/* Scrollable Line Cards */}
      <div className="flex-1 min-h-[110px] studio-scroll space-y-1.5 pr-0.5">
        {segments.map((seg, idx) => {
          const isPlayActive =
            currentTime >= Number(seg.start) && currentTime <= Number(seg.end) + 0.04
          const isSelected = selectedCueId === seg.id
          const isEditing = editingId === seg.id
          const isRendered = isCueRenderedInRanges(seg, renderRanges)
          const isHook = seg.role === 'hook' || seg.role === 'title_card'
          const cuePreset = seg.preset_id && presetsById?.has(seg.preset_id) ? presetsById.get(seg.preset_id) : null
          const hasPosOverride = seg.override?.pos_x != null || seg.override?.pos_y != null

          return (
            <div
              key={seg.id}
              onClick={() => {
                onSelectCue?.(seg.id)
                onSeek?.(Number(seg.start))
              }}
              className={`rounded-[var(--radius-xs)] border px-2 py-1.5 space-y-1 cursor-pointer transition-colors ${
                isSelected
                  ? 'border-accent bg-elevated ring-1 ring-accent/25'
                  : isPlayActive
                  ? 'border-line bg-elevated/70'
                  : 'border-line-subtle bg-input hover:border-line'
              } ${!isRendered ? 'opacity-55' : ''}`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleCueEnabled?.(seg.id, !seg.enabled)
                    }}
                    title={seg.enabled ? 'Included in .mov render (click to mute)' : 'Muted from .mov render (click to enable)'}
                    className={seg.enabled ? 'text-accent' : 'text-ink-muted'}
                  >
                    {seg.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  </IconButton>

                  <span className="text-[10px] font-mono text-ink-muted shrink-0">
                    #{idx + 1} · {formatTs(seg.start)}→{formatTs(seg.end)}
                  </span>

                  {isHook && (
                    <Badge tone="warning" size="xxs">
                      {seg.role === 'title_card' ? 'TITLE' : 'HOOK'}
                    </Badge>
                  )}
                  {cuePreset && (
                    <Badge tone="purple" size="xxs" className="truncate max-w-[90px]">
                      {cuePreset.name}
                    </Badge>
                  )}
                  {hasPosOverride && (
                    <Badge tone="info" size="xxs">
                      Pos
                    </Badge>
                  )}
                  {seg.emoji && <span className="text-xs leading-none">{seg.emoji}</span>}
                </div>

                <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  {isEditing ? (
                    <IconButton variant="primary" size="xs" onClick={() => commitEdit(seg.id)} title="Apply">
                      <Check className="w-3 h-3" />
                    </IconButton>
                  ) : (
                    <IconButton variant="ghost" size="xs" onClick={() => startEdit(seg)} title="Edit text">
                      <Pencil className="w-2.5 h-2.5" />
                    </IconButton>
                  )}
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={() => onDeleteSegment?.(seg.id)}
                    title="Delete line"
                    className="hover:text-danger"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </IconButton>
                </div>
              </div>

              {isEditing ? (
                <div onClick={(e) => e.stopPropagation()}>
                  <Input
                    size="xs"
                    autoFocus
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitEdit(seg.id)
                      if (e.key === 'Escape') setEditingId('')
                    }}
                    onBlur={() => commitEdit(seg.id)}
                    className="w-full"
                  />
                </div>
              ) : seg.words?.length > 0 ? (
                <div className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
                  {seg.words.map((w, wIdx) => (
                    <button
                      key={`${seg.id}-w-${wIdx}`}
                      type="button"
                      onClick={() => onCycleWordStyle?.(seg.id, wIdx)}
                      title="Click to cycle: Normal → Pop → Accent Emphasis → Marker"
                      className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] border text-[11px] cursor-pointer transition-colors ${
                        w.marker
                          ? 'studio-badge-danger font-semibold'
                          : w.emphasis
                          ? 'studio-badge-accent font-semibold'
                          : w.highlight
                          ? 'studio-badge-warning font-semibold'
                          : 'border-line-subtle bg-surface text-ink hover:border-line'
                      }`}
                    >
                      {w.text}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink">{seg.text}</p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
