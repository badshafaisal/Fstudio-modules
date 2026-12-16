import { useMemo, useState } from 'react'
import { Braces, Copy, Plus, SlidersHorizontal, Star, Trash2 } from 'lucide-react'
import { Badge, Button, IconButton } from '@fstudio/sdk'
import { SubtitleMiniPreview } from './SubtitleStageSurface.jsx'

export default function PresetBar({
  presets,
  activeStyle,
  onApplyPreset,
  onOpenStyleModal,
  onDuplicatePreset,
  onDeletePreset,
  onToggleFavorite,
}) {
  const [filter, setFilter] = useState('all')

  const favoriteCount = useMemo(
    () => (presets || []).filter((p) => p.is_favorite).length,
    [presets]
  )

  const categories = useMemo(() => {
    const set = new Set()
    for (const p of presets || []) {
      const cat = String(p.category || '').trim()
      if (cat) set.add(cat)
    }
    return Array.from(set)
  }, [presets])

  const filtered = useMemo(() => {
    if (filter === 'all') return presets || []
    if (filter === 'favorites') return (presets || []).filter((p) => p.is_favorite)
    if (filter === 'hook') return (presets || []).filter((p) => p.role === 'hook' || p.role === 'title_card')
    if (filter === 'subtitle') return (presets || []).filter((p) => p.role === 'subtitle')
    return (presets || []).filter((p) => p.category === filter)
  }, [filter, presets])

  const filterTabs = [
    { id: 'all', label: `All (${presets?.length || 0})` },
    ...(favoriteCount > 0 ? [{ id: 'favorites', label: `★ (${favoriteCount})` }] : []),
    { id: 'subtitle', label: 'Subtitles' },
    { id: 'hook', label: 'Hooks' },
    ...categories.map((c) => ({ id: c, label: c })),
  ]

  return (
    <div className="shrink-0 rounded-[var(--radius-sm)] border border-line-subtle bg-input p-2 space-y-2">
      {/* Header: Role/Category Filters + Studio Editor Modal Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-0.5">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2 py-0.5 rounded-[var(--radius-xs)] text-[10px] shrink-0 cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium'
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
            title="Edit/Import v3 JSON Presets or copy AI Schema Prompt"
          >
            JSON / AI
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={Plus}
            onClick={() => onOpenStyleModal?.('new')}
            title="Create a brand-new blank custom DB preset"
          >
            New
          </Button>
        </div>
      </div>

      {/* Horizontal Scrollable Visual Preset Cards (rendered via shared SubtitleMiniPreview) */}
      <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1">
        {filtered.map((p) => {
          const isActive =
            (activeStyle?.preset_id && activeStyle.preset_id === p.id) ||
            (activeStyle?.preset_name && activeStyle.preset_name === p.name)
          return (
            <div
              key={p.id}
              className={`group shrink-0 w-[134px] rounded-[var(--radius-xs)] border transition-all flex flex-col overflow-hidden ${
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
                <SubtitleMiniPreview config={p.config} width={120} height={30} />

                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-medium text-ink truncate">{p.name}</span>
                  {(p.role === 'hook' || p.role === 'title_card') && (
                    <Badge tone="warning" size="xxs">
                      {p.role === 'title_card' ? 'TITLE' : 'HOOK'}
                    </Badge>
                  )}
                </div>
              </button>

              {/* Micro Actions Row */}
              <div className="px-1.5 py-0.5 border-t border-line-subtle/60 bg-input/60 flex items-center justify-between text-[9px] text-ink-muted">
                <span className="truncate">{p.category || '—'}</span>
                <div className="flex items-center gap-0.5 shrink-0">
                  {onToggleFavorite && (
                    <IconButton
                      variant="ghost"
                      size="xs"
                      onClick={() => onToggleFavorite(p.id)}
                      title={p.is_favorite ? `Unpin "${p.name}"` : `Favorite "${p.name}"`}
                      className={p.is_favorite ? 'text-warning' : 'hover:text-warning'}
                    >
                      <Star className={`w-2.5 h-2.5 ${p.is_favorite ? 'fill-current' : ''}`} />
                    </IconButton>
                  )}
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
