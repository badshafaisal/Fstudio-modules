import { Crosshair, RotateCcw } from 'lucide-react'
import { Badge, Button, Input, Select } from '@fstudio/sdk'
import { isParagraphPreset } from './paragraphLayout.js'
import { resolveEffectiveCueStyle } from './subtitleUtils.js'

const ALIGN_CELLS = [
  { id: 7, x: 0.12, y: 0.14, label: 'Top Left' },
  { id: 8, x: 0.5, y: 0.14, label: 'Top Center' },
  { id: 9, x: 0.88, y: 0.14, label: 'Top Right' },
  { id: 4, x: 0.12, y: 0.5, label: 'Mid Left' },
  { id: 5, x: 0.5, y: 0.5, label: 'Center' },
  { id: 6, x: 0.88, y: 0.5, label: 'Mid Right' },
  { id: 1, x: 0.12, y: 0.84, label: 'Bottom Left' },
  { id: 2, x: 0.5, y: 0.84, label: 'Bottom Center' },
  { id: 3, x: 0.88, y: 0.84, label: 'Bottom Right' },
]

export default function CueInspectorBar({
  studioMode = 'standard',
  cue,
  baseStyle,
  presets,
  presetsById,
  onUpdateCue,
  onUpdateOverride,
  onApplyPositionToAll,
}) {
  if (!cue) return null

  const modePresets = (presets || []).filter(
    (p) =>
      p.id === cue.preset_id ||
      (studioMode === 'paragraph' ? isParagraphPreset(p) : !isParagraphPreset(p))
  )

  const eff = resolveEffectiveCueStyle(baseStyle, cue, presetsById)
  const posX = Number(eff.layout.pos_x ?? 0.5)
  const posY = Number(eff.layout.pos_y ?? 0.84)
  const align = Number(eff.layout.alignment ?? 2)
  const hasOverride = Boolean(cue.override || cue.preset_id != null)

  return (
    <div className="shrink-0 rounded-[var(--radius-sm)] border border-line-subtle bg-input p-2 space-y-2 text-[10px]">
      {/* Row 1: Role + Per-Cue Preset Override + Emoji + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={cue.role === 'hook' ? 'warning' : 'accent'} size="xxs">
            Selected Line
          </Badge>

          <Select
            size="xs"
            value={cue.role || 'subtitle'}
            onChange={(e) => onUpdateCue?.(cue.id, { role: e.target.value })}
            title="Line role (Subtitle, Video Hook, or Title Card)"
          >
            <option value="subtitle">Subtitle</option>
            <option value="hook">Hook</option>
            <option value="title_card">Title Card</option>
          </Select>

          <Select
            size="xs"
            value={cue.preset_id != null ? String(cue.preset_id) : ''}
            onChange={(e) =>
              onUpdateCue?.(cue.id, {
                preset_id: e.target.value ? parseInt(e.target.value, 10) : null,
              })
            }
            title="Assign a specific preset ONLY to this line (e.g. Viral Hook Slam)"
            className="max-w-[140px]"
          >
            <option value="">Global Style</option>
            {modePresets.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.role === 'hook' ? '🔥 ' : ''}
                {p.name}
              </option>
            ))}
          </Select>

          <Input
            size="xs"
            value={cue.emoji || ''}
            onChange={(e) => onUpdateCue?.(cue.id, { emoji: e.target.value })}
            placeholder="Emoji 🔥"
            className="w-16"
            title="Optional emoji for this line"
          />
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            icon={Crosshair}
            onClick={() => onApplyPositionToAll?.(align, posX, posY)}
            title="Copy this line's X/Y position & alignment to all lines"
          >
            Apply Pos All
          </Button>
          {hasOverride && (
            <Button
              variant="ghost"
              size="xs"
              icon={RotateCcw}
              onClick={() => {
                onUpdateCue?.(cue.id, { preset_id: null })
                onUpdateOverride?.(cue.id, null)
              }}
              title="Reset line back to global style & position"
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Row 2: 9-Point Alignment + Exact X/Y Position Sliders + Start/End Timing */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-line-subtle">
        <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-[var(--radius-xs)] border border-line-subtle bg-surface shrink-0">
          {ALIGN_CELLS.map((cell) => {
            const active = align === cell.id
            return (
              <button
                key={cell.id}
                type="button"
                title={`${cell.label} (ASS \\an${cell.id})`}
                onClick={() =>
                  onUpdateOverride?.(cue.id, {
                    alignment: cell.id,
                    pos_x: cell.x,
                    pos_y: cell.y,
                  })
                }
                className={`w-3.5 h-3.5 rounded-[var(--radius-xs)] flex items-center justify-center cursor-pointer transition-colors ${
                  active ? 'bg-accent-solid' : 'bg-elevated hover:bg-hover'
                }`}
              >
                <span
                  className={`w-1 h-1 rounded-full ${active ? 'bg-stage' : 'bg-ink-muted/60'}`}
                />
              </button>
            )
          })}
        </div>

        <label className="flex-1 min-w-[85px] space-y-0.5 text-ink-2">
          <div className="flex justify-between">
            <span>Pos X</span>
            <span className="font-mono text-ink">{Math.round(posX * 100)}%</span>
          </div>
          <input
            type="range"
            min="0.05"
            max="0.95"
            step="0.01"
            value={posX}
            onChange={(e) => onUpdateOverride?.(cue.id, { pos_x: parseFloat(e.target.value) })}
            className="w-full studio-range"
          />
        </label>

        <label className="flex-1 min-w-[85px] space-y-0.5 text-ink-2">
          <div className="flex justify-between">
            <span>Pos Y</span>
            <span className="font-mono text-ink">{Math.round(posY * 100)}%</span>
          </div>
          <input
            type="range"
            min="0.06"
            max="0.95"
            step="0.01"
            value={posY}
            onChange={(e) => onUpdateOverride?.(cue.id, { pos_y: parseFloat(e.target.value) })}
            className="w-full studio-range"
          />
        </label>

        <div className="flex items-center gap-1 shrink-0">
          <Input
            size="xs"
            type="number"
            step="0.1"
            min="0"
            value={Number(cue.start || 0)}
            onChange={(e) => {
              const v = Math.max(0, parseFloat(e.target.value) || 0)
              onUpdateCue?.(cue.id, { start: v, end: Math.max(v + 0.1, Number(cue.end || 0)) })
            }}
            className="w-16 font-mono"
            title="Line start time (seconds)"
          />
          <span className="text-ink-muted">→</span>
          <Input
            size="xs"
            type="number"
            step="0.1"
            min="0.1"
            value={Number(cue.end || 0)}
            onChange={(e) => {
              const v = Math.max(Number(cue.start || 0) + 0.1, parseFloat(e.target.value) || 0.2)
              onUpdateCue?.(cue.id, { end: v })
            }}
            className="w-16 font-mono"
            title="Line end time (seconds)"
          />
        </div>
      </div>
    </div>
  )
}
