import { useMemo, useState } from 'react'
import {
  BookOpen,
  Copy,
  Download,
  LayoutGrid,
  Link2,
  List,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  ConfirmDialog,
  EmptyState,
  FormField,
  IconButton,
  Input,
  Panel,
  PillTabs,
  SearchInput,
  Select,
  ToolDeckShell,
} from '@fstudio/sdk'
import BulkAddModal from './BulkAddModal.jsx'
import ResearchCard from './ResearchCard.jsx'
import ResearchPlayerModal from './ResearchPlayerModal.jsx'
import {
  CATEGORY_OPTIONS,
  STAGE_OPTIONS,
  buildAiResearchBrief,
  buildYouTubeSourcesText,
} from './researchConstants.js'
import { useResearchHub } from './useResearchHub.js'

const LAYOUT_TABS = [
  { id: 'grid', label: 'Grid', icon: LayoutGrid },
  { id: 'list', label: 'List', icon: List },
]

const STAGE_CYCLE = ['inbox', 'shortlisted', 'used', 'archived']

export default function ResearchHubDeck({ currentProject, onClose, onNotify }) {
  const [layout, setLayout] = useState('grid')
  const [category, setCategory] = useState('all')
  const [ytSubFilter, setYtSubFilter] = useState('all') // 'all' | 'short' | 'video'
  const [stageFilter, setStageFilter] = useState('all')
  const [search, setSearch] = useState('')

  // Quick-Add Bar state
  const [quickUrl, setQuickUrl] = useState('')
  const [quickCategory, setQuickCategory] = useState('')
  const [quickNote, setQuickNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [dropActive, setDropActive] = useState(false)

  // Modals
  const [activeItem, setActiveItem] = useState(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)

  const rh = useResearchHub({ currentProject, onNotify })

  // Keep player modal synced when item updates
  const liveActiveItem = useMemo(
    () => (activeItem ? rh.items.find((x) => x.id === activeItem.id) || activeItem : null),
    [activeItem, rh.items]
  )

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rh.items.filter((it) => {
      if (category !== 'all' && it.source_category !== category) return false
      if (category === 'youtube' && ytSubFilter !== 'all') {
        const isShort = it.media_subtype === 'short'
        if (ytSubFilter === 'short' && !isShort) return false
        if (ytSubFilter === 'video' && isShort) return false
      }
      if (stageFilter !== 'all' && it.stage !== stageFilter) return false
      if (q) {
        const hay = `${it.title} ${it.url} ${it.author} ${it.domain} ${it.notes} ${it.summary} ${(it.tags || []).join(' ')}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [category, rh.items, search, stageFilter, ytSubFilter])

  const categoryChips = useMemo(
    () => [
      { id: 'all', label: 'All', count: rh.stats.total },
      { id: 'youtube', label: 'YouTube', count: rh.stats.byCategory.youtube },
      { id: 'wikipedia', label: 'Wikipedia', count: rh.stats.byCategory.wikipedia },
      { id: 'archives', label: 'Archives', count: rh.stats.byCategory.archives },
      { id: 'social', label: 'Social', count: rh.stats.byCategory.social },
      { id: 'ai_chat', label: 'AI Chats', count: rh.stats.byCategory.ai_chat },
      { id: 'website', label: 'Websites', count: rh.stats.byCategory.website },
    ],
    [rh.stats]
  )

  const handleQuickAdd = async (e) => {
    e?.preventDefault?.()
    const clean = quickUrl.trim()
    if (!clean) return
    setAdding(true)
    try {
      await rh.addItem({
        url: clean,
        sourceCategory: quickCategory || null,
        notes: quickNote.trim(),
      })
      setQuickUrl('')
      setQuickNote('')
      setQuickCategory('')
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setAdding(false)
    }
  }

  const handleDeckDrop = async (e) => {
    e.preventDefault()
    setDropActive(false)
    const raw =
      (e.dataTransfer.getData('text/uri-list') || '')
        .split(/\r?\n/)
        .find((l) => l.trim() && !l.trim().startsWith('#')) ||
      e.dataTransfer.getData('text/plain') ||
      ''
    const trimmed = raw.trim()
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return
    setAdding(true)
    try {
      await rh.addItem({ url: trimmed })
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setAdding(false)
    }
  }

  const handleCopyBlock = async (res, emptyMsg, okMsg) => {
    if (res.count === 0) {
      onNotify?.(emptyMsg, 'info')
      return
    }
    try {
      await navigator.clipboard.writeText(res.text)
      onNotify?.(okMsg(res.count), 'success')
    } catch {
      onNotify?.('Clipboard blocked — export Markdown instead', 'error')
    }
  }

  const handleCycleStage = async (item) => {
    const idx = STAGE_CYCLE.indexOf(item.stage || 'inbox')
    const next = STAGE_CYCLE[(idx + 1) % STAGE_CYCLE.length]
    await rh.updateItem(item.id, { stage: next })
  }

  return (
    <>
      <ToolDeckShell
        title="Research Hub"
        subtitle="· Auto-Categorized Links · In-App Video Player · Clip Notes"
        icon={BookOpen}
        iconClassName="text-accent"
        onClose={onClose}
        dropActive={dropActive}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('text/uri-list') || e.dataTransfer?.types?.includes('text/plain')) {
            e.preventDefault()
            setDropActive(true)
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={handleDeckDrop}
        headerExtra={
          <div className="flex flex-wrap items-center gap-1.5">
            <PillTabs segmented options={LAYOUT_TABS} value={layout} onChange={setLayout} />
            <IconButton size="xs" variant="subtle" icon={RefreshCw} label="Refresh Research Hub" onClick={rh.loadItems} />
            <Button size="xs" variant="secondary" icon={Link2} onClick={() => setBulkOpen(true)}>
              Bulk Paste
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={Sparkles}
              onClick={() =>
                handleCopyBlock(
                  buildAiResearchBrief(visibleItems, currentProject?.name),
                  'No research items to build AI brief.',
                  (n) => `Copied AI Research Brief (${n} items) — paste into Gemini/ChatGPT!`
                )
              }
            >
              Copy AI Brief
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={Copy}
              onClick={() =>
                handleCopyBlock(
                  buildYouTubeSourcesText(rh.items),
                  'No research sources to copy yet.',
                  (n) => `Copied ${n} YouTube Description source link(s)!`
                )
              }
            >
              Copy Sources
            </Button>
            <Button size="xs" variant="primary" icon={Download} onClick={() => rh.exportFile('md')}>
              Export .md
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {rh.error && <Alert tone="error" compact>{rh.error}</Alert>}
          {rh.restoredNotice && <Alert tone="info" compact>{rh.restoredNotice}</Alert>}

          {/* 1. Fast Quick-Add Bar (Strict 12-Col Grid, All h-7 Baseline Aligned) */}
          <Panel as="form" onSubmit={handleQuickAdd} className="p-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
              <FormField label="Paste YouTube, Wikipedia, or Any Webpage URL" hint="Auto-categorizes" className="md:col-span-5">
                <Input
                  size="xs"
                  mono
                  value={quickUrl}
                  onChange={(e) => setQuickUrl(e.target.value)}
                  placeholder="https://www.youtube.com/shorts/... or wikipedia.org/..."
                />
              </FormField>

              <FormField label="Quick Note" hint="Optional" className="md:col-span-3">
                <Input
                  size="xs"
                  value={quickNote}
                  onChange={(e) => setQuickNote(e.target.value)}
                  placeholder="e.g. Great hook pacing / B-roll"
                />
              </FormField>

              <FormField label="Category" hint="Auto by default" className="md:col-span-2">
                <Select size="xs" value={quickCategory} onChange={(e) => setQuickCategory(e.target.value)}>
                  <option value="">Auto Detect</option>
                  {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </Select>
              </FormField>

              <div className="md:col-span-2 flex justify-end">
                <Button
                  type="submit"
                  size="xs"
                  variant="primary"
                  icon={Plus}
                  loading={adding}
                  disabled={adding || !quickUrl.trim() || !currentProject}
                  className="w-full"
                >
                  Save Link
                </Button>
              </div>
            </div>
          </Panel>

          {/* 2. Category Dropdown + Live Count Chips + Stage & Search Bar */}
          <Panel className="p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  size="xs"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value)
                    setYtSubFilter('all')
                  }}
                  aria-label="Filter by category"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </Select>
                <ChipGroup
                  items={categoryChips}
                  value={category}
                  onChange={(id) => {
                    setCategory(id)
                    setYtSubFilter('all')
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Select size="xs" value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} aria-label="Filter by stage">
                  {STAGE_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </Select>
                <SearchInput
                  size="xs"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, notes, channel..."
                  className="w-48"
                />
              </div>
            </div>

            {category === 'youtube' && (
              <div className="flex items-center gap-2 pt-1.5 border-t border-line-subtle">
                <span className="text-[10.5px] font-medium text-ink-muted">YouTube Format:</span>
                <ChipGroup
                  size="xxs"
                  value={ytSubFilter}
                  onChange={setYtSubFilter}
                  items={[
                    { id: 'all', label: 'All YouTube', count: rh.stats.byCategory.youtube },
                    { id: 'short', label: 'Shorts (9:16)', count: rh.stats.ytShorts },
                    { id: 'video', label: 'Videos (16:9)', count: rh.stats.ytVideos },
                  ]}
                />
              </div>
            )}
          </Panel>

          {/* 3. Cards Grid / List */}
          {rh.loading && visibleItems.length === 0 ? (
            <Panel className="p-8 text-center text-xs text-ink-muted">Loading project research…</Panel>
          ) : visibleItems.length === 0 ? (
            <EmptyState
              title="No research links in this view yet."
              description="Paste a YouTube Short, video, Wikipedia article, or archive link above — or click '+ Save to Research' (Alt+Shift+S) in Chrome Companion!"
              action={
                category !== 'all' || stageFilter !== 'all' || search ? (
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setCategory('all')
                      setStageFilter('all')
                      setYtSubFilter('all')
                      setSearch('')
                    }}
                  >
                    Show All Saved Links
                  </Button>
                ) : null
              }
            />
          ) : layout === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleItems.map((item) => (
                <ResearchCard
                  key={item.id}
                  item={item}
                  layout="grid"
                  hasDownloader={rh.hasDownloader}
                  onOpenPlayer={setActiveItem}
                  onTogglePin={(it) => rh.updateItem(it.id, { pinned: !it.pinned })}
                  onCycleStage={handleCycleStage}
                  onDownload={(it) => rh.sendToDownloader(it, 'video')}
                  onRequestDelete={setDeleteTarget}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {visibleItems.map((item) => (
                <ResearchCard
                  key={item.id}
                  item={item}
                  layout="list"
                  hasDownloader={rh.hasDownloader}
                  onOpenPlayer={setActiveItem}
                  onTogglePin={(it) => rh.updateItem(it.id, { pinned: !it.pinned })}
                  onCycleStage={handleCycleStage}
                  onDownload={(it) => rh.sendToDownloader(it, 'video')}
                  onRequestDelete={setDeleteTarget}
                />
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted px-0.5">
            <span>
              Hard backup auto-saved to <code className="font-mono text-ink-2">.fstudio_research/research_hub.json</code> &amp;{' '}
              <code className="font-mono text-ink-2">research_sources.md</code> (survives DB delete).
            </span>
            <Badge tone="neutral" size="xxs">
              Tip: Drag any link from Chrome directly onto this page, or press Alt+Shift+S
            </Badge>
          </div>
        </div>
      </ToolDeckShell>

      <ResearchPlayerModal
        item={liveActiveItem}
        hasDownloader={rh.hasDownloader}
        onClose={() => setActiveItem(null)}
        onSave={rh.updateItem}
        onRefreshMeta={rh.refreshItem}
        onDownload={(it) => rh.sendToDownloader(it, 'video')}
        onNotify={onNotify}
      />

      <BulkAddModal open={bulkOpen} onClose={() => setBulkOpen(false)} onBulkAdd={rh.bulkAddUrls} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Research Link?"
        message={deleteTarget ? `Remove "${deleteTarget.title || deleteTarget.url}" from this project's Research Hub?` : ''}
        confirmLabel="Remove"
        tone="danger"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const id = deleteTarget?.id
          setDeleteTarget(null)
          if (id) {
            if (activeItem?.id === id) setActiveItem(null)
            await rh.deleteItem(id)
          }
        }}
      />
    </>
  )
}
