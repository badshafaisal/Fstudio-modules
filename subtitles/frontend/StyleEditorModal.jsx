import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { BookmarkPlus, Flame, Pause, Play, RotateCcw, Save, Scan, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Alert, Badge, Button, IconButton, Input, Modal, Select } from '@fstudio/sdk'
import DynamicStyleTab from './DynamicStyleTab.jsx'
import JsonAiTab from './JsonAiTab.jsx'
import SubtitleStageSurface, { STAGE_BACKGROUNDS } from './SubtitleStageSurface.jsx'
import {
  buildEmptyPresetMeta,
  buildEmptyStyleV3,
  cloneRawStyle,
  formatClock,
  isStyleMostlyEmpty,
  PRESET_SCHEMA_VERSION,
  RATIO_PRESETS,
  stripInternalStyleKeys,
} from './subtitleUtils.js'

function buildSampleDraft(rawText, rawStyle, canvasW, canvasH, { demoEmphasis, demoEmoji }) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) {
    return {
      version: 3,
      canvas_width: canvasW,
      canvas_height: canvasH,
      duration: 2.0,
      render_ranges: [],
      style: rawStyle,
      segments: [],
    }
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  const totalDur = Math.max(2.0, tokens.length * 0.65)
  const step = totalDur / tokens.length
  const emphIdx = demoEmphasis && tokens.length >= 2 ? 1 : -1
  return {
    version: 3,
    canvas_width: canvasW,
    canvas_height: canvasH,
    duration: totalDur,
    render_ranges: [],
    style: rawStyle,
    segments: [
      {
        id: 'sample_preview',
        start: 0.0,
        end: totalDur,
        text: tokens.join(' '),
        enabled: true,
        emoji: demoEmoji ? '🔥' : '',
        words: tokens.map((tok, i) => ({
          text: tok,
          start: Number((i * step).toFixed(3)),
          end: Number(((i + 1) * step).toFixed(3)),
          highlight: false,
          emphasis: i === emphIdx,
          marker: false,
        })),
      },
    ],
  }
}

export default function StyleEditorModal({
  open,
  initialTab = 'typography',
  isNewMode = false,
  baseStyle,
  activePreset,
  styleSchema,
  fonts,
  canvasWidth = 0,
  canvasHeight = 0,
  onClose,
  onApplyToDraft,
  onSavePreset,
  onImportPresetsJson,
  onRestoreRevision,
  onUploadFont,
}) {
  const schemaTabs = useMemo(() => styleSchema?.tabs || [], [styleSchema])
  const allTabs = useMemo(
    () => [
      ...schemaTabs.map((t) => ({ id: t.id, label: t.label, spec: t })),
      { id: 'json', label: 'JSON / AI', spec: null },
    ],
    [schemaTabs]
  )
  const idPrefix = useId()
  const surfaceRef = useRef(null)
  const tabRefs = useRef({})
  const prevOpenRef = useRef(false)
  const startTsRef = useRef(performance.now())

  const [tab, setTab] = useState(initialTab)
  const [localStyle, setLocalStyle] = useState(() => buildEmptyStyleV3(styleSchema))
  const [meta, setMeta] = useState(buildEmptyPresetMeta)
  const [sampleText, setSampleText] = useState('Sample subtitle text')
  const [demoEmphasis, setDemoEmphasis] = useState(false)
  const [demoEmoji, setDemoEmoji] = useState(false)
  const [stageBg, setStageBg] = useState('checker')
  const [showSafeGuides, setShowSafeGuides] = useState(false)
  const [ratioKey, setRatioKey] = useState('1080x1920')
  const [playing, setPlaying] = useState(true)
  const [previewTime, setPreviewTime] = useState(0)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  // Initialize modal state ONLY on open transition (false -> true) so polling never wipes edits
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current
    prevOpenRef.current = open
    if (!justOpened) return

    const firstTabId = schemaTabs[0]?.id || 'json'
    setTab(initialTab === 'new' ? firstTabId : initialTab || firstTabId)

    if (isNewMode) {
      setLocalStyle(buildEmptyStyleV3(styleSchema))
      setMeta(buildEmptyPresetMeta())
      setSampleText('Sample subtitle text')
      setDemoEmphasis(false)
      setDemoEmoji(false)
    } else {
      // Exact raw authored config (preserves '' / false / [] verbatim; zero default injection)
      const sourceCfg = baseStyle ? cloneRawStyle(baseStyle) : cloneRawStyle(activePreset?.config)
      setLocalStyle(sourceCfg)
      setMeta({
        name: activePreset?.name ?? baseStyle?.preset_name ?? '',
        category: activePreset?.category ?? '',
        role: activePreset?.role ?? '',
        tags: Array.isArray(activePreset?.tags) ? [...activePreset.tags] : [],
        description: activePreset?.description ?? '',
      })
      setDemoEmoji(Boolean(sourceCfg?.decorations?.emoji_enabled))
    }

    // Match active draft canvas ratio (or preset authored reference) for 1:1 studio parity
    const rw = Number(canvasWidth || (!isNewMode && activePreset?.config?.layout?.reference_width) || 1080)
    const rh = Number(canvasHeight || (!isNewMode && activePreset?.config?.layout?.reference_height) || 1920)
    const candidateKey = `${rw}x${rh}`
    setRatioKey(RATIO_PRESETS.some((r) => r.value === candidateKey) ? candidateKey : rw > rh ? '1920x1080' : '1080x1920')

    startTsRef.current = performance.now()
    setPreviewTime(0)
    setPlaying(true)
    setErr('')
  }, [activePreset, baseStyle, canvasHeight, canvasWidth, initialTab, isNewMode, open, schemaTabs, styleSchema])

  const selectedRatio = useMemo(
    () => RATIO_PRESETS.find((r) => r.value === ratioKey) || RATIO_PRESETS[1],
    [ratioKey]
  )
  const previewW = selectedRatio.w
  const previewH = selectedRatio.h
  const aspect = previewW / previewH
  const isVertical = aspect < 0.85
  const isSquare = aspect >= 0.85 && aspect <= 1.2

  const sampleDraft = useMemo(
    () => buildSampleDraft(sampleText, localStyle, previewW, previewH, { demoEmphasis, demoEmoji }),
    [demoEmoji, demoEmphasis, localStyle, previewH, previewW, sampleText]
  )
  const loopDur = Math.max(0.8, Number(sampleDraft.duration || 2.0))
  const emptyStyle = useMemo(() => isStyleMostlyEmpty(localStyle), [localStyle])

  const durRef = useRef(loopDur)
  durRef.current = loopDur
  const uiTickRef = useRef(0)

  // Smooth 60fps loop calling the shared SubtitleStageSurface painter (zero duplicated canvas logic)
  useEffect(() => {
    if (!open || !playing) return
    let rafId = 0
    const tick = (now) => {
      const total = durRef.current + 0.35
      const rawT = ((now - startTsRef.current) / 1000) % total
      const clampedT = Math.min(Math.max(0, rawT), Math.max(0.01, durRef.current - 0.02))
      surfaceRef.current?.paintFrame(clampedT, true)
      if (now - uiTickRef.current >= 60) {
        uiTickRef.current = now
        setPreviewTime(clampedT)
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [open, playing])

  const patchSection = useCallback((section, patch) => {
    if (section === 'motion' && ('enter_type' in patch || 'easing' in patch)) {
      startTsRef.current = performance.now()
    }
    if (section === 'decorations' && 'emoji_enabled' in patch && patch.emoji_enabled === true) {
      setDemoEmoji(true)
    }
    setLocalStyle((prev) => ({
      ...prev,
      [section]: { ...(prev?.[section] || {}), ...patch },
    }))
  }, [])

  const handleStageDrag = useCallback(
    (posX, posY) => {
      patchSection('layout', { pos_x: posX, pos_y: posY })
    },
    [patchSection]
  )

  const handleTogglePlay = useCallback(() => {
    setPlaying((prev) => {
      if (!prev) {
        startTsRef.current = performance.now() - previewTime * 1000
      }
      return !prev
    })
  }, [previewTime])

  const handleReplay = useCallback(() => {
    startTsRef.current = performance.now()
    setPreviewTime(0)
    setPlaying(true)
  }, [])

  const handleTabKeyDown = (e, idx) => {
    let next = idx
    if (e.key === 'ArrowRight') next = (idx + 1) % allTabs.length
    else if (e.key === 'ArrowLeft') next = (idx - 1 + allTabs.length) % allTabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = allTabs.length - 1
    else return
    e.preventDefault()
    const nextId = allTabs[next].id
    setTab(nextId)
    tabRefs.current[nextId]?.focus()
    tabRefs.current[nextId]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const handleSave = async (asNew) => {
    if (!meta.name.trim()) {
      setErr('Preset name is required before saving to the database.')
      return
    }
    setSaving(true)
    setErr('')
    try {
      await onSavePreset(
        {
          schema_version: PRESET_SCHEMA_VERSION,
          name: meta.name.trim(),
          category: (meta.category ?? '').trim(),
          role: (meta.role ?? '').trim(),
          tags: Array.isArray(meta.tags) ? meta.tags : [],
          description: (meta.description ?? '').trim(),
          replace_existing: false,
          config: stripInternalStyleKeys(localStyle),
        },
        asNew ? null : activePreset?.id || null
      )
      onClose()
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  const previewColClass = isVertical
    ? 'lg:w-[320px] xl:w-[360px]'
    : isSquare
    ? 'lg:w-[360px] xl:w-[400px]'
    : 'lg:w-[400px] xl:w-[460px]'

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Subtitle Style & Preset Studio"
      subtitle={
        isNewMode
          ? '· New Blank Preset (all fields empty)'
          : activePreset?.version
          ? `· Shared 1:1 Stage Engine · v${activePreset.version}`
          : '· Shared 1:1 Stage Engine'
      }
      icon={SlidersHorizontal}
      maxWidth="max-w-6xl"
      bodyClassName="h-[min(92vh,880px)]"
    >
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Main Side-by-Side Workspace (Left: Live Shared Stage | Right: Tabs / VS Code JSON) */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left Preview Column */}
          <div
            className={`shrink-0 ${previewColClass} bg-surface border-b lg:border-b-0 lg:border-r border-line-subtle flex flex-col min-w-0`}
          >
            {/* Preview Top Controls */}
            <div className="shrink-0 px-3 py-2 border-b border-line-subtle flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
              <Select
                size="xs"
                value={ratioKey}
                onChange={(e) => setRatioKey(e.target.value)}
                title="Preview canvas ratio (matches Subtitle Studio 1:1)"
                className="min-w-0 max-w-[165px]"
                aria-label="Modal preview aspect ratio"
              >
                {RATIO_PRESETS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>

              <div className="flex items-center gap-1 shrink-0">
                <Select
                  size="xs"
                  value={stageBg}
                  onChange={(e) => setStageBg(e.target.value)}
                  title="Stage backdrop (transparent alpha export is unaffected)"
                  className="w-[74px]"
                  aria-label="Modal stage background"
                >
                  {STAGE_BACKGROUNDS.map((bg) => (
                    <option key={bg.id} value={bg.id}>
                      {bg.label}
                    </option>
                  ))}
                </Select>
                <IconButton
                  variant={showSafeGuides ? 'subtle' : 'ghost'}
                  size="xs"
                  onClick={() => setShowSafeGuides((v) => !v)}
                  className={showSafeGuides ? 'text-accent' : ''}
                  title="Toggle title-safe margin guides"
                  aria-pressed={showSafeGuides}
                >
                  <Scan className="w-3 h-3" />
                </IconButton>
              </div>
            </div>

            {/* Shared Single-Source Stage Surface (drag updates layout.pos_x / pos_y) */}
            <div className="h-[280px] sm:h-[320px] lg:h-auto lg:flex-1 min-h-0 flex flex-col">
              <SubtitleStageSurface
                ref={surfaceRef}
                draft={sampleDraft}
                currentTime={previewTime}
                playing={playing}
                selectedCueId="sample_preview"
                canvasWidth={previewW}
                canvasHeight={previewH}
                bgMode={stageBg}
                showSafeGuides={showSafeGuides}
                onTogglePlay={handleTogglePlay}
                onDragPosition={handleStageDrag}
                emptyHint={emptyStyle ? 'Empty preset — set values to style' : ''}
              />
            </div>

            {/* Pinned Playback Scrubber */}
            <div className="shrink-0 px-3 py-1.5 border-t border-line-subtle bg-surface flex items-center gap-1.5">
              <IconButton
                variant={playing ? 'primary' : 'secondary'}
                size="xs"
                onClick={handleTogglePlay}
                className="shrink-0 w-7 h-7 !rounded-[var(--radius-pill)] flex items-center justify-center"
                title={playing ? 'Pause preview loop' : 'Play preview loop'}
                aria-label={playing ? 'Pause preview' : 'Play preview'}
              >
                {playing ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
                )}
              </IconButton>
              <IconButton
                variant="ghost"
                size="xs"
                onClick={handleReplay}
                className="shrink-0"
                title="Replay enter animation"
                aria-label="Replay animation"
              >
                <RotateCcw className="w-3 h-3" />
              </IconButton>
              <input
                type="range"
                min="0"
                max={loopDur}
                step="0.02"
                value={Math.min(previewTime, loopDur)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value)
                  setPlaying(false)
                  setPreviewTime(val)
                }}
                className="flex-1 min-w-[40px] h-1.5 studio-range"
                aria-label="Sample preview timeline"
              />
              <span className="text-[10px] font-mono text-ink-muted tabular-nums shrink-0">
                {formatClock(previewTime)}
              </span>
            </div>

            {/* Sample Text & Optional Demo Word Toggles */}
            <div className="shrink-0 px-3 py-2 border-t border-line-subtle bg-panel space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Input
                  size="xs"
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  placeholder="Preview text (empty = blank canvas)"
                  className="flex-1 min-w-0"
                  aria-label="Sample preview subtitle text"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={demoEmphasis}
                    onClick={() => setDemoEmphasis((v) => !v)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border cursor-pointer transition-colors ${
                      demoEmphasis
                        ? 'border-warning/40 bg-elevated text-warning'
                        : 'border-line-subtle bg-input text-ink-muted hover:text-ink'
                    }`}
                    title="Mark 2nd word as Emphasis to preview emphasis_color"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>Emphasis</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={demoEmoji}
                    onClick={() => setDemoEmoji((v) => !v)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border cursor-pointer transition-colors ${
                      demoEmoji
                        ? 'border-accent/40 bg-elevated text-accent'
                        : 'border-line-subtle bg-input text-ink-muted hover:text-ink'
                    }`}
                    title="Attach sample emoji to preview decorations.emoji_enabled"
                  >
                    <Flame className="w-2.5 h-2.5" />
                    <span>Emoji</span>
                  </button>
                </div>
                <span className="text-[9px] text-ink-muted">Drag text to set pos</span>
              </div>
            </div>
          </div>

          {/* Right Column: Tabs + Schema Controls / Full-Height VS Code JSON Editor */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-panel">
            <div
              role="tablist"
              aria-label="Subtitle style categories"
              className="px-3 bg-surface border-b border-line-subtle flex items-center justify-between gap-2 shrink-0"
            >
              <div className="flex items-center gap-0.5 overflow-x-auto min-w-0">
                {allTabs.map((t, idx) => {
                  const selected = tab === t.id
                  return (
                    <button
                      key={t.id}
                      ref={(el) => {
                        tabRefs.current[t.id] = el
                      }}
                      id={`${idPrefix}-tab-${t.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      onClick={(e) => {
                        setTab(t.id)
                        e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                      }}
                      className={`relative px-2.5 py-2 text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${
                        selected ? 'text-accent' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {t.label}
                      {selected && (
                        <span className="absolute inset-x-1 bottom-0 border-b-2 border-accent" aria-hidden="true" />
                      )}
                    </button>
                  )
                })}
              </div>
              {emptyStyle && (
                <Badge tone="neutral" size="xxs" className="hidden sm:inline-flex shrink-0">
                  Empty
                </Badge>
              )}
            </div>

            <div
              role="tabpanel"
              aria-labelledby={`${idPrefix}-tab-${tab}`}
              className={
                tab === 'json'
                  ? 'p-3 flex-1 min-h-0 flex flex-col gap-2 overflow-hidden'
                  : 'p-3.5 flex-1 min-h-0 studio-scroll space-y-2'
              }
            >
              {tab === 'json' ? (
                <JsonAiTab
                  presetId={!isNewMode ? activePreset?.id || null : null}
                  revisionCount={!isNewMode ? activePreset?.revision_count || 0 : 0}
                  meta={meta}
                  style={localStyle}
                  styleSchema={styleSchema}
                  onReplaceAllFromJson={({ meta: m, style: st }) => {
                    setMeta(m)
                    setLocalStyle(st)
                  }}
                  onImportToDb={onImportPresetsJson}
                  onRestoreRevision={onRestoreRevision}
                />
              ) : (
                <DynamicStyleTab
                  tabSpec={allTabs.find((t) => t.id === tab)?.spec}
                  style={localStyle}
                  fonts={fonts}
                  onPatch={patchSection}
                  onUploadFont={onUploadFont}
                />
              )}
              {err && (
                <Alert tone="error" compact className="shrink-0">
                  {err}
                </Alert>
              )}
            </div>
          </div>
        </div>

        {/* Footer: Preset Metadata + Save Actions */}
        <div className="px-4 py-2.5 border-t border-line-subtle bg-surface flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
            <Input
              size="xs"
              value={meta.name}
              onChange={(e) => setMeta((m) => ({ ...m, name: e.target.value }))}
              placeholder="Preset name..."
              className="w-44"
              aria-label="Preset name"
            />
            <Input
              size="xs"
              value={meta.category}
              onChange={(e) => setMeta((m) => ({ ...m, category: e.target.value }))}
              placeholder="Category (empty)"
              className="w-32"
              aria-label="Preset category"
            />
            <Select
              size="xs"
              value={meta.role}
              onChange={(e) => setMeta((m) => ({ ...m, role: e.target.value }))}
              aria-label="Preset role"
            >
              <option value="">Role: Empty</option>
              <option value="subtitle">Role: Subtitle</option>
              <option value="hook">Role: Hook</option>
              <option value="title_card">Role: Title Card</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button
              variant="secondary"
              size="xs"
              onClick={() => {
                const payload = stripInternalStyleKeys(localStyle)
                if (!isNewMode && activePreset?.id) payload.preset_id = activePreset.id
                if (meta.name) payload.preset_name = meta.name
                onApplyToDraft(payload)
                onClose()
              }}
            >
              Apply to Draft
            </Button>
            {activePreset?.id && !isNewMode && (
              <Button variant="subtle" size="xs" icon={Save} loading={saving} onClick={() => handleSave(false)}>
                Update Preset
              </Button>
            )}
            <Button variant="primary" size="xs" icon={BookmarkPlus} loading={saving} onClick={() => handleSave(true)}>
              Save as New
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
