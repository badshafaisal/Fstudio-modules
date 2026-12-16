import { useMemo, useState } from 'react'
import { Braces, Copy, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Badge, Button, IconButton } from '@fstudio/sdk'

function miniPreviewStyle(preset) {
  const cfg = preset?.config || {}
  const typo = cfg.typography || {}
  const aw = cfg.active_word || {}
  const gl = cfg.glow || {}
  const bp = cfg.backdrop || {}
  const ex = cfg.extrusion_3d || {}

  const bg =
    bp.mode && bp.mode !== 'none'
      ? bp.color || '#18181B'
      : 'transparent'
  const accentCol = aw.mode === 'pill' ? aw.pill_bg_color || '#22D3EE' : aw.text_color || '#FACC15'
  const glowShadow = gl.enabled
    ? `0 0 6px ${gl.color || '#22D3EE'}`
    : ex.enabled
    ? `1.5px 1.5px 0 ${ex.color || '#0E7490'}`
    : 'none'

  return {
    color: typo.fill_mode === 'gradient' ? typo.gradient_colors?.[0] || '#FFFFFF' : typo.primary_color || '#FFFFFF',
    backgroundColor: bg,
    textShadow: glowShadow,
    accentCol,
    hasPill: aw.mode === 'pill',
    hasGlow: Boolean(gl.enabled),
    has3d: Boolean(ex.enabled),
    hasNeumorph: bp.mode === 'neumorph',
  }
}

export default function PresetBar({
  presets,
  activeStyle,
  onApplyPreset,
  onOpenStyleModal,
  onDuplicatePreset,
  onDeletePreset,
}) {
  const [filter, setFilter] = useState('all')

  const categories = useMemo(() => {
    const set = new Set()
    for (const p of presets || []) {
      if (p.category) set.add(p.category)
    }
    return Array.from(set)
  }, [presets])

  const filtered = useMemo(() => {
    if (filter === 'all') return presets || []
    if (filter === 'hook') return (presets || []).filter((p) => p.role === 'hook' || p.role === 'title_card')
    if (filter === 'subtitle') return (presets || []).filter((p) => p.role === 'subtitle')
    return (presets || []).filter((p) => p.category === filter)
  }, [filter, presets])

  return (
    <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-input p-2 space-y-2">
      {/* Header: Role/Category Filters + Studio Editor Modal Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5">
          {[
            { id: 'all', label: `All (${presets?.length || 0})` },
            { id: 'subtitle', label: 'Subtitles' },
            { id: 'hook', label: 'Hooks' },
            ...categories.map((c) => ({ id: c, label: c })),
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2 py-0.5 rounded-[var(--radius-xs)] text-[10px] shrink-0 cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-accent-solid text-stage font-medium'
                  : 'bg-surface text-ink-muted hover:text-ink border border-line-subtle'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="secondary"
            size="xs"
            icon={SlidersHorizontal}
            onClick={() => onOpenStyleModal?.('typography')}
            title="Open full Subtitle Style & Effects Editor"
          >
            Customize
          </Button>
          <Button
            variant="subtle"
            size="xs"
            icon={Braces}
            onClick={() => onOpenStyleModal?.('json')}
            title="Import / Export v3 JSON Presets or copy AI Schema Prompt"
          >
            JSON / AI
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={Plus}
            onClick={() => onOpenStyleModal?.('new')}
            title="Create a new custom DB preset"
          >
            New
          </Button>
        </div>
      </div>

      {/* Horizontal Scrollable Visual Preset Cards */}
      <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1">
        {filtered.map((p) => {
          const isActive =
            (activeStyle?.preset_id && activeStyle.preset_id === p.id) ||
            activeStyle?.preset_name === p.name
          const vis = miniPreviewStyle(p)
          return (
            <div
              key={p.id}
              className={`group shrink-0 w-[132px] rounded-[var(--radius-xs)] border transition-all flex flex-col overflow-hidden ${
                isActive
                  ? 'border-accent bg-elevated ring-1 ring-accent/30'
                  : 'border-line-subtle bg-surface hover:border-line'
              }`}
            >
              <button
                type="button"
                onClick={() => onApplyPreset?.(p)}
                className="flex-1 p-1.5 text-left cursor-pointer space-y-1"
                title={p.description || p.name}
              >
                {/* Live Mini Visual Preview Strip */}
                <div className="h-7 rounded-[var(--radius-xs)] bg-stage flex items-center justify-center gap-1 px-1.5 overflow-hidden border border-line-subtle/60">
                  <span
                    className="text-[10px] font-bold tracking-tight truncate px-1 rounded-[var(--radius-xs)]"
                    style={{
                      color: vis.color,
                      backgroundColor: vis.backgroundColor,
                      textShadow: vis.textShadow,
                    }}
                  >
                    SUB
                  </span>
                  <span
                    className="text-[10px] font-extrabold px-1 rounded-[var(--radius-xs)]"
                    style={{
                      color: vis.hasPill ? '#09090B' : vis.accentCol,
                      backgroundColor: vis.hasPill ? vis.accentCol : 'transparent',
                      textShadow: vis.hasGlow ? `0 0 6px ${vis.accentCol}` : 'none',
                    }}
                  >
                    POP
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-medium text-ink truncate">{p.name}</span>
                  {p.role === 'hook' && (
                    <Badge tone="warning" size="xxs">
                      HOOK
                    </Badge>
                  )}
                </div>
              </button>

              {/* Micro Actions Row */}
              <div className="px-1.5 py-0.5 border-t border-line-subtle/60 bg-input/60 flex items-center justify-between text-[9px] text-ink-muted">
                <span className="truncate">{p.category}</span>
                <div className="flex items-center gap-0.5 shrink-0">
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={() => onDuplicatePreset?.(p.id)}
                    title={`Duplicate "${p.name}"`}
                  >
                    <Copy className="w-2.5 h-2.5" />
                  </IconButton>
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={() => onDeletePreset?.(p.id, p.name)}
                    title={`Delete "${p.name}"`}
                    className="hover:text-danger"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </IconButton>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
