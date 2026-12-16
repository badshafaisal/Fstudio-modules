import { Plus, Scissors, Trash2 } from 'lucide-react'
import { Badge, Button, IconButton } from '@fstudio/sdk'
import { formatClock, isCueRenderedInRanges } from './subtitleUtils.js'

export default function TimelineRangeBar({
  draft,
  currentTime,
  onSeek,
  onSetTimelineMode,
  onAddRange,
  onUpdateRange,
  onRemoveRange,
}) {
  if (!draft) return null
  const totalDur = Math.max(
    1,
    Number(draft.duration || 0),
    ...(draft.segments || []).map((s) => Number(s.end || 0))
  )
  const ranges = draft.render_ranges || []
  const timelineMode = draft.timeline_mode || 'full_sync'

  const handleBarClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    onSeek?.(Number((frac * totalDur).toFixed(2)))
  }

  const handleSetIn = () => {
    const start = Number(Math.max(0, currentTime).toFixed(2))
    if (ranges.length === 0) {
      const end = Number(Math.min(totalDur, Math.max(start + 3.0, totalDur)).toFixed(2))
      onAddRange?.({ id: `rng_${Date.now().toString(36)}`, label: 'Range 1', start, end, enabled: true })
    } else {
      const last = ranges[ranges.length - 1]
      onUpdateRange?.(last.id, { start, end: Math.max(start + 0.3, Number(last.end)) })
    }
  }

  const handleSetOut = () => {
    const end = Number(Math.min(totalDur, Math.max(0.3, currentTime)).toFixed(2))
    if (ranges.length === 0) {
      const start = Number(Math.max(0, end - 4.0).toFixed(2))
      onAddRange?.({ id: `rng_${Date.now().toString(36)}`, label: 'Range 1', start, end, enabled: true })
    } else {
      const last = ranges[ranges.length - 1]
      onUpdateRange?.(last.id, { start: Math.min(Number(last.start), Math.max(0, end - 0.3)), end })
    }
  }

  const handleAddNewRange = () => {
    const start = Number(Math.max(0, currentTime).toFixed(2))
    const end = Number(Math.min(totalDur, start + Math.min(5.0, Math.max(1.5, totalDur * 0.2))).toFixed(2))
    onAddRange?.({
      id: `rng_${Date.now().toString(36)}`,
      label: `Range ${ranges.length + 1}`,
      start,
      end: Math.max(start + 0.5, end),
      enabled: true,
    })
  }

  const playheadPct = Math.max(0, Math.min(100, (currentTime / totalDur) * 100))

  return (
    <div className="@container shrink-0 min-w-0 rounded-[var(--radius-sm)] border border-line-subtle bg-input p-2 space-y-1.5">
      {/* Header Row: Selective Render Controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <div className="flex items-center gap-1.5 text-ink-2">
          <Scissors className="w-3 h-3 text-accent shrink-0" />
          <span className="font-medium text-ink whitespace-nowrap">Render Ranges</span>
          <span className="text-ink-muted hidden @[390px]:inline whitespace-nowrap">
            {ranges.length === 0 ? '(All enabled lines)' : `(${ranges.filter((r) => r.enabled).length} active)`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="xs" onClick={handleSetIn} title="Set active range start to current playhead">
            Set In
          </Button>
          <Button variant="ghost" size="xs" onClick={handleSetOut} title="Set active range end to current playhead">
            Set Out
          </Button>
          <Button variant="subtle" size="xs" icon={Plus} onClick={handleAddNewRange} title="Add another selective render range">
            Range
          </Button>

          <div className="inline-flex rounded-[var(--radius-xs)] border border-line-subtle bg-surface p-0.5">
            <button
              type="button"
              onClick={() => onSetTimelineMode?.('full_sync')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] cursor-pointer transition-colors ${
                timelineMode === 'full_sync'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Full video duration with transparent gaps (drop at 00:00 on DaVinci V2)"
            >
              Full Sync
            </button>
            <button
              type="button"
              onClick={() => onSetTimelineMode?.('trimmed_slice')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] cursor-pointer transition-colors ${
                timelineMode === 'trimmed_slice'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Export ONLY the selected In→Out slice starting at 00:00"
            >
              Trim Slice
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Mini-Timeline Visualization */}
      <div
        onClick={handleBarClick}
        className="relative h-6 rounded-[var(--radius-xs)] border border-line-subtle bg-surface overflow-hidden cursor-pointer"
        title="Click anywhere to seek playhead"
      >
        {/* Active Render Range Highlights */}
        {ranges.map((r) => {
          const left = (Number(r.start) / totalDur) * 100
          const width = Math.max(1, ((Number(r.end) - Number(r.start)) / totalDur) * 100)
          return (
            <div
              key={r.id}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={`absolute inset-y-0 border-x ${
                r.enabled ? 'bg-accent-soft border-accent' : 'bg-elevated/40 border-line-subtle'
              }`}
            />
          )
        })}

        {/* Cue & Hook Blocks */}
        {(draft.segments || []).map((seg) => {
          const left = (Number(seg.start) / totalDur) * 100
          const width = Math.max(0.8, ((Number(seg.end) - Number(seg.start)) / totalDur) * 100)
          const rendered = isCueRenderedInRanges(seg, ranges)
          const isHook = seg.role === 'hook' || seg.role === 'title_card'
          return (
            <div
              key={seg.id}
              style={{ left: `${left}%`, width: `${width}%` }}
              className={`absolute rounded-[var(--radius-xs)] ${
                isHook ? 'top-0.5 h-2' : 'bottom-0.5 h-2'
              } ${
                !rendered
                  ? 'bg-ink-muted/25'
                  : isHook
                  ? 'bg-warning-solid'
                  : 'bg-accent-solid'
              }`}
            />
          )
        })}

        {/* Playhead Marker */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="absolute inset-y-0 w-0.5 bg-ink pointer-events-none"
        />
      </div>

      {/* Active Range Chips */}
      {ranges.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {ranges.map((r) => (
            <div
              key={r.id}
              className="inline-flex items-center gap-1 rounded-[var(--radius-xs)] border border-line-subtle bg-surface px-1.5 py-0.5 text-[10px]"
            >
              <input
                type="checkbox"
                checked={Boolean(r.enabled)}
                onChange={(e) => onUpdateRange?.(r.id, { enabled: e.target.checked })}
                className="accent-current cursor-pointer"
                aria-label={`Toggle ${r.label}`}
              />
              <button
                type="button"
                onClick={() => onSeek?.(Number(r.start))}
                className="font-mono text-ink hover:text-accent cursor-pointer"
              >
                {formatClock(Number(r.start))}–{formatClock(Number(r.end))}
              </button>
              <IconButton
                variant="ghost"
                size="xs"
                onClick={() => onRemoveRange?.(r.id)}
                title="Remove render range"
                className="hover:text-danger"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </IconButton>
            </div>
          ))}
          {timelineMode === 'trimmed_slice' && (
            <Badge tone="warning" size="xxs">
              Trimmed .mov export
            </Badge>
          )}
        </div>
      )}
    </div>
  )
}
