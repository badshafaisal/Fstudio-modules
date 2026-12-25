import { useRef, useState } from 'react'
import { AlignJustify, ArrowDownToLine, Check, Eye, EyeOff, Flame, Pencil, Plus, Trash2 } from 'lucide-react'
import { Badge, Button, IconButton, Input, Select } from '@fstudio/sdk'
import { autoContrastTextColor } from './paragraphLayout.js'
import { formatTs, isCueRenderedInRanges } from './subtitleUtils.js'
import WordMarkerBar from './WordMarkerBar.jsx'

export default function SegmentEditor({
  studioMode = 'standard',
  maxWords = 4,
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
  onRegroupParagraphs,
  onRegroupWordCount,
  onMergeWithNext,
  onUpdateSegmentText,
  onCycleWordStyle,
  onPaintWordMarker,
  onDeleteSegment,
}) {
  const [editingId, setEditingId] = useState('')
  const [editValue, setEditValue] = useState('')
  const [paintMode, setPaintMode] = useState(false)
  const [markerColor, setMarkerColor] = useState('#FACC15')
  const [markerTextColor, setMarkerTextColor] = useState('')
  const [markerStyle, setMarkerStyle] = useState('box')
  const lastMarkedRef = useRef({ cueId: '', wordIndex: -1 })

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
    <div className="flex flex-col gap-2 min-w-0">
      {/* Compact Header Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-ink-muted px-0.5">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-ink">
            Lines ({enabledCount}/{segments.length} rendered)
          </span>
          <span className="hidden xl:inline">· Click word: Normal → Pop → Accent → Marker</span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {studioMode === 'paragraph' && onRegroupParagraphs ? (
            <Button
              variant="subtle"
              size="xs"
              icon={AlignJustify}
              onClick={onRegroupParagraphs}
              title="Re-group lines into Full-Screen Paragraph blocks (preserves every word timestamp & markers)"
            >
              Group Paragraphs
            </Button>
          ) : onRegroupWordCount ? (
            <Select
              size="xs"
              value={String(Math.min(10, Math.max(1, Number(maxWords || 4))))}
              onChange={(e) => onRegroupWordCount(parseInt(e.target.value, 10))}
              title="Instantly re-split all subtitle lines to 1–10 words/cue without re-running Whisper"
              className="w-[106px]"
            >
              <option value="1">Split: 1 word</option>
              <option value="2">Split: 2 words</option>
              <option value="3">Split: 3 words</option>
              <option value="4">Split: 4 words</option>
              <option value="5">Split: 5 words</option>
              <option value="6">Split: 6 words</option>
              <option value="8">Split: 8 words</option>
              <option value="10">Split: 10 words</option>
            </Select>
          ) : null}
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

      {/* Custom Per-Word Marker Paintbar */}
      <WordMarkerBar
        paintMode={paintMode}
        setPaintMode={setPaintMode}
        markerColor={markerColor}
        setMarkerColor={setMarkerColor}
        markerTextColor={markerTextColor}
        setMarkerTextColor={setMarkerTextColor}
        markerStyle={markerStyle}
        setMarkerStyle={setMarkerStyle}
      />

      {/* Full-View Line Cards (no inner scrollbox — page scrolls smoothly top-to-bottom) */}
      <div className="space-y-1.5">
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
                  {onMergeWithNext && idx < segments.length - 1 && (
                    <IconButton
                      variant="ghost"
                      size="xs"
                      onClick={() => onMergeWithNext(seg.id)}
                      title="Merge this line with the next line into one paragraph"
                    >
                      <ArrowDownToLine className="w-2.5 h-2.5" />
                    </IconButton>
                  )}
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
                  {seg.words.map((w, wIdx) => {
                    const customBg = w.marker && w.marker_color ? w.marker_color : ''
                    const customStyle = customBg
                      ? w.marker_style === 'text'
                        ? { color: customBg, borderColor: customBg }
                        : w.marker_style === 'underline'
                        ? { borderBottomWidth: '2.5px', borderBottomColor: customBg }
                        : {
                            backgroundColor: customBg,
                            color: w.marker_text_color || autoContrastTextColor(customBg),
                            borderColor: customBg,
                          }
                      : undefined
                    return (
                      <button
                        key={`${seg.id}-w-${wIdx}`}
                        type="button"
                        style={customStyle}
                        onClick={(e) => {
                          if (paintMode && onPaintWordMarker) {
                            const prev = lastMarkedRef.current
                            const rangeStart =
                              e.shiftKey && prev.cueId === seg.id && prev.wordIndex >= 0
                                ? prev.wordIndex
                                : wIdx
                            onPaintWordMarker(
                              seg.id,
                              rangeStart,
                              wIdx,
                              {
                                marker_color: markerColor,
                                marker_text_color: markerTextColor,
                                marker_style: markerStyle,
                              }
                            )
                            lastMarkedRef.current = { cueId: seg.id, wordIndex: wIdx }
                          } else {
                            onCycleWordStyle?.(seg.id, wIdx)
                          }
                        }}
                        title={
                          paintMode
                            ? `Paint marker (${markerColor} · ${markerStyle}) · Shift+Click for phrase`
                            : 'Click to cycle: Normal → Pop → Accent Emphasis → Marker'
                        }
                        className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] border text-[11px] cursor-pointer transition-colors ${
                          customBg
                            ? 'font-semibold'
                            : w.marker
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
                    )
                  })}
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
