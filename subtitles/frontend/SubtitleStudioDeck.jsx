import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignJustify,
  ChevronDown,
  Cpu,
  Download,
  FileAudio,
  ListChecks,
  Loader2,
  Music2,
  Palette,
  Play,
  Save,
  Subtitles,
  Type,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { ToolDeckShell } from '@fstudio/sdk'
import { Alert, Badge, Button, Checkbox, IconButton, Select } from '@fstudio/sdk'
import CueInspectorBar from './CueInspectorBar.jsx'
import PresetBar from './PresetBar.jsx'
import PreviewCanvas from './PreviewCanvas.jsx'
import SegmentEditor from './SegmentEditor.jsx'
import SfxLibraryModal from './SfxLibraryModal.jsx'
import StyleEditorModal from './StyleEditorModal.jsx'
import SubtitleQueue from './SubtitleQueue.jsx'
import TimelineRangeBar from './TimelineRangeBar.jsx'
import TranscribeBar, { ALPHA_CODECS, EXPORT_MODES, RENDER_ENGINES } from './TranscribeBar.jsx'
import { auditionSfxPattern, playKeyboardPreviewHit } from './sfxPreview.js'
import { useSubtitleStudio } from './useSubtitleStudio.js'

const RUNNING_JOB_STATUSES = new Set(['queued', 'waiting', 'extracting', 'transcribing', 'exporting', 'rendering'])
const SPLIT_BREAKPOINT_PX = 760

export default function SubtitleStudioDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const workspaceRef = useRef(null)
  const [dragActive, setDragActive] = useState(false)
  const [styleModal, setStyleModal] = useState({ open: false, tab: 'typography', isNew: false, preset: null })
  const [sfxModalOpen, setSfxModalOpen] = useState(false)
  const [showTranscribe, setShowTranscribe] = useState(false)
  const [showPresets, setShowPresets] = useState(true)
  const [showQueue, setShowQueue] = useState(false)
  const [workspaceWidth, setWorkspaceWidth] = useState(0)

  const studio = useSubtitleStudio({
    currentProject,
    droppedFile,
    onRefreshProjects,
    onNotify,
  })

  const cachedSet = useMemo(() => new Set(studio.status?.cached_models || []), [studio.status])

  const selectedCue = useMemo(
    () => (studio.draft?.segments || []).find((s) => s.id === studio.selectedCueId) || null,
    [studio.draft?.segments, studio.selectedCueId]
  )

  const activePresetObj = useMemo(() => {
    const id = studio.activeStyle?.preset_id || studio.selectedPresetId
    if (id && studio.presetsById.has(id)) return studio.presetsById.get(id)
    return (studio.presets || []).find((p) => p.name === studio.activeStyle?.preset_name) || null
  }, [studio.activeStyle, studio.presets, studio.presetsById, studio.selectedPresetId])

  const hasDraft = Boolean(studio.draft)
  const hasRunningJobs = useMemo(
    () => (studio.jobs || []).some((j) => RUNNING_JOB_STATUSES.has(j.status)),
    [studio.jobs]
  )

  // Auto-open Transcribe panel when a new audio/video file is dropped into the deck externally
  useEffect(() => {
    if (droppedFile && (droppedFile.kind === 'audio' || droppedFile.kind === 'video')) {
      setShowTranscribe(true)
    }
  }, [droppedFile])

  // Measure available workspace width so preview column fits cleanly at ANY window/side-pane width
  useEffect(() => {
    const el = workspaceRef.current
    if (!el || !hasDraft) return
    const update = () => {
      const w = Math.round(el.getBoundingClientRect().width)
      if (w <= 0) return
      setWorkspaceWidth((prev) => (Math.abs(prev - w) >= 2 ? w : prev))
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [hasDraft])

  const canvasW = Math.max(360, Number(studio.draft?.canvas_width || 1920))
  const canvasH = Math.max(360, Number(studio.draft?.canvas_height || 1080))
  const aspect = canvasW / canvasH
  const isVertical = aspect < 0.85
  const isSquare = aspect >= 0.85 && aspect <= 1.2
  const isStacked = workspaceWidth > 0 && workspaceWidth < SPLIT_BREAKPOINT_PX

  const previewColW = useMemo(() => {
    if (!hasDraft || workspaceWidth < SPLIT_BREAKPOINT_PX) return null
    const w = workspaceWidth
    const minEditorW = 340
    const gap = 14
    const idealShare = isVertical ? 0.32 : isSquare ? 0.38 : 0.44
    const maxCap = isVertical ? 380 : isSquare ? 460 : 560
    const minPx = isVertical ? 260 : isSquare ? 300 : 340
    const maxPx = Math.min(w - minEditorW - gap, maxCap)
    if (maxPx <= minPx) return Math.max(240, w - minEditorW - gap)
    return Math.max(minPx, Math.min(maxPx, Math.round(w * idealShare)))
  }, [hasDraft, isSquare, isVertical, workspaceWidth])

  const handleDrop = (e) => {
    setDragActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      if (file.kind === 'audio' || file.kind === 'video') {
        studio.setSourceFile(file)
        studio.setError('')
        setShowTranscribe(true)
      } else if (file.name?.toLowerCase().endsWith('.subdraft.json')) {
        studio.loadDraftByPath(file.path)
      } else {
        studio.setError('Drop a video (.mov, .mp4), audio (.wav, .mp3), or .subdraft.json file.')
      }
    } catch {
      // Ignore invalid drag payload
    }
  }

  return (
    <ToolDeckShell
      title="Subtitle Studio v3"
      subtitle="· Whisper AI · Motion Presets · Hooks · Transparent .mov"
      icon={Subtitles}
      iconClassName="text-accent"
      dropActive={dragActive}
      scrollBody={true}
      bodyClassName="gap-2.5 pb-6"
      onClose={onClose}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-fstudio-file')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDragActive(true)
        }
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      headerExtra={
        <>
          {/* Clear 2-Mode Switcher: Standard (1–10 words) vs Full-Screen Paragraph */}
          <div className="inline-flex items-center rounded-[var(--radius-xs)] border border-line bg-input p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={() => studio.handleSwitchStudioMode('standard')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] cursor-pointer transition-colors ${
                studio.studioMode === 'standard'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Classic 1–10 word subtitles positioned at bottom/custom spot with classic presets"
            >
              <Type className="w-3 h-3" />
              <span>Standard (1–10w)</span>
            </button>
            <button
              type="button"
              onClick={() => studio.handleSwitchStudioMode('paragraph')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] cursor-pointer transition-colors ${
                studio.studioMode === 'paragraph'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Full-Screen Justified Paragraph mode (word-by-word reveal filling whole frame for DaVinci scaling)"
            >
              <AlignJustify className="w-3 h-3" />
              <span>Full-Screen Paragraph</span>
            </button>
          </div>
          {studio.status && (
            <Badge
              tone={studio.status.compute_device === 'cuda' ? 'accent' : 'neutral'}
              mono
              size="xs"
              className="hidden sm:inline-flex"
              title={`faster-whisper ${studio.status.faster_whisper_version} · ${studio.status.compute_device.toUpperCase()} (${studio.status.compute_type})`}
            >
              <Cpu className="w-3 h-3" />
              <span>
                {studio.status.compute_device.toUpperCase()} · {studio.status.compute_type}
              </span>
            </Badge>
          )}
          {studio.draftFiles.length > 0 && (
            <Select
              size="xs"
              value={studio.draftPath}
              onChange={(e) => studio.loadDraftByPath(e.target.value)}
              className="max-w-[165px]"
              title="Open saved subtitle draft"
            >
              <option value="">Open draft...</option>
              {studio.draftFiles.map((d) => (
                <option key={d.path} value={d.path}>
                  {d.name.replace(/\.subdraft\.json$/i, '')}
                </option>
              ))}
            </Select>
          )}
        </>
      }
    >
      {/* Compact Collapsible Drawer Bar when Editing a Draft (Zero duplicate Customize buttons!) */}
      {hasDraft && (
        <div className="shrink-0 min-w-0 flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 rounded-[var(--radius-sm)] border border-line-subtle bg-input">
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            <Button
              variant={showTranscribe ? 'subtle' : 'ghost'}
              size="xs"
              icon={FileAudio}
              aria-expanded={showTranscribe}
              onClick={() => setShowTranscribe((v) => !v)}
              className={showTranscribe ? 'text-accent' : ''}
              title="Toggle Transcribe controls to generate from another clip"
            >
              <span>Transcribe</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${showTranscribe ? 'rotate-180' : ''}`}
              />
            </Button>

            <Button
              variant={showPresets ? 'subtle' : 'ghost'}
              size="xs"
              icon={Palette}
              aria-expanded={showPresets}
              onClick={() => setShowPresets((v) => !v)}
              className={showPresets ? 'text-accent' : ''}
              title="Toggle subtitle style presets"
            >
              <span className="max-w-[160px] truncate">
                {activePresetObj?.name || studio.activeStyle?.preset_name || 'Presets'}
              </span>
              <ChevronDown
                className={`w-3 h-3 shrink-0 transition-transform ${showPresets ? 'rotate-180' : ''}`}
              />
            </Button>

            {studio.jobs.length > 0 && (
              <Button
                variant={showQueue || hasRunningJobs ? 'subtle' : 'ghost'}
                size="xs"
                icon={hasRunningJobs ? Loader2 : ListChecks}
                iconClassName={hasRunningJobs ? 'animate-spin text-accent' : ''}
                aria-expanded={showQueue || hasRunningJobs}
                onClick={() => setShowQueue((v) => !v)}
                className={showQueue || hasRunningJobs ? 'text-accent' : ''}
                title="Toggle subtitle render queue"
              >
                <span>Queue ({studio.jobs.length})</span>
              </Button>
            )}
          </div>

          <span className="text-[10px] text-ink-muted hidden sm:inline">
            Click Customize icon on any preset card to edit it
          </span>
        </div>
      )}

      {/* Top Transcribe Bar */}
      {(!hasDraft || showTranscribe) && (
        <TranscribeBar
          studioMode={studio.studioMode}
          dragActive={dragActive}
          sourceFile={studio.sourceFile}
          onClearSource={() => studio.setSourceFile(null)}
          onSelectSource={(f) => {
            studio.setSourceFile(f)
            studio.setError('')
          }}
          mediaFiles={studio.mediaFiles}
          mediaMeta={studio.mediaMeta}
          probingMeta={studio.probingMeta}
          status={studio.status}
          cachedSet={cachedSet}
          model={studio.model}
          setModel={studio.setModel}
          language={studio.language}
          setLanguage={studio.setLanguage}
          exportMode={studio.exportMode}
          setExportMode={studio.setExportMode}
          alphaCodec={studio.alphaCodec}
          setAlphaCodec={studio.setAlphaCodec}
          renderEngine={studio.renderEngine}
          setRenderEngine={studio.setRenderEngine}
          ratioKey={studio.ratioKey}
          setRatioKey={studio.setRatioKey}
          maxWords={studio.maxWords}
          setMaxWords={studio.setMaxWords}
          targetFolder={studio.targetFolder}
          setTargetFolder={studio.setTargetFolder}
          subtitleFolders={studio.subtitleFolders}
          outputStem={studio.outputStem}
          setOutputStem={studio.setOutputStem}
          submitting={studio.submitting}
          onSubmit={studio.handleTranscribe}
        />
      )}

      {/* Preset Bar (Strictly filtered to active Mode · Per-Card Customize Button) */}
      {(!hasDraft || showPresets) && (
        <PresetBar
          studioMode={studio.studioMode}
          presets={studio.presets}
          activeStyle={studio.activeStyle}
          onApplyPreset={studio.handleApplyPreset}
          onCustomizePreset={(preset) =>
            setStyleModal({ open: true, tab: 'typography', isNew: false, preset })
          }
          onOpenStyleModal={(tab) =>
            setStyleModal({ open: true, tab, isNew: tab === 'new', preset: null })
          }
          onDuplicatePreset={studio.handleDuplicatePreset}
          onDeletePreset={studio.handleDeletePreset}
          onToggleFavorite={studio.handleToggleFavorite}
        />
      )}

      {/* Interactive Responsive Workspace (Sticky Preview Left | Full-View Subtitle Lines Right) */}
      {studio.draft && (
        <div
          ref={workspaceRef}
          style={
            previewColW && !isStacked
              ? { gridTemplateColumns: `${previewColW}px minmax(0, 1fr)` }
              : undefined
          }
          className={`min-w-0 w-full grid gap-3.5 items-start ${
            isStacked ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
          }`}
        >
          <div className={`min-w-0 flex flex-col gap-2 ${!isStacked ? 'sticky top-0 self-start' : ''}`}>
            <PreviewCanvas
              draft={studio.draft}
              presetsById={studio.presetsById}
              sfxLibrary={studio.sfxLibrary}
              sourceItem={studio.matchedDraftSource}
              currentTime={studio.currentTime}
              onTimeChange={studio.setCurrentTime}
              seekTarget={studio.seekTarget}
              selectedCueId={studio.selectedCueId}
              dragScope={studio.dragScope}
              onDragScopeChange={studio.setDragScope}
              onDragPosition={studio.handleCanvasDragPosition}
              onChangeCanvasRatio={(w, h) =>
                studio.mutateDraft((prev) => ({ ...prev, canvas_width: w, canvas_height: h }))
              }
              stacked={true}
            />

            <TimelineRangeBar
              draft={studio.draft}
              currentTime={studio.currentTime}
              onSeek={(t) => studio.setSeekTarget({ time: t, seq: Date.now() })}
              onSetTimelineMode={(mode) =>
                studio.mutateDraft((prev) => ({ ...prev, timeline_mode: mode }))
              }
              onAddRange={(rng) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  render_ranges: [...(prev.render_ranges || []), rng],
                }))
              }
              onUpdateRange={(id, patch) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  render_ranges: (prev.render_ranges || []).map((r) =>
                    r.id === id ? { ...r, ...patch } : r
                  ),
                }))
              }
              onRemoveRange={(id) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  render_ranges: (prev.render_ranges || []).filter((r) => r.id !== id),
                }))
              }
            />
          </div>

          <div
            className={`min-w-0 flex flex-col gap-2.5 ${
              !isStacked && previewColW ? 'border-l border-line-subtle pl-3.5' : ''
            }`}
          >
            <CueInspectorBar
              studioMode={studio.studioMode}
              cue={selectedCue}
              baseStyle={studio.draft.style}
              presets={studio.presets}
              presetsById={studio.presetsById}
              onUpdateCue={studio.updateCue}
              onUpdateOverride={studio.updateCueOverride}
              onApplyPositionToAll={(alignment, pos_x, pos_y) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  style: {
                    ...prev.style,
                    layout: { ...prev.style.layout, alignment, pos_x, pos_y },
                  },
                  segments: prev.segments.map((s) =>
                    s.override
                      ? { ...s, override: { ...s.override, alignment: null, pos_x: null, pos_y: null } }
                      : s
                  ),
                }))
              }
            />

            <SegmentEditor
              studioMode={studio.studioMode}
              maxWords={studio.maxWords}
              segments={studio.draft.segments}
              renderRanges={studio.draft.render_ranges}
              currentTime={studio.currentTime}
              selectedCueId={studio.selectedCueId}
              presetsById={studio.presetsById}
              onSelectCue={studio.setSelectedCueId}
              onSeek={(t) => studio.setSeekTarget({ time: t, seq: Date.now() })}
              onToggleCueEnabled={(id, enabled) => studio.updateCue(id, { enabled })}
              onBulkToggle={(mode) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  segments: prev.segments.map((s) => ({
                    ...s,
                    enabled:
                      mode === 'all'
                        ? true
                        : mode === 'mute'
                        ? false
                        : s.role === 'hook' || s.role === 'title_card',
                  })),
                }))
              }
              onAddHook={studio.handleAddHook}
              onRegroupParagraphs={studio.handleRegroupParagraphs}
              onRegroupWordCount={studio.handleRegroupWordCount}
              onMergeWithNext={studio.handleMergeWithNext}
              onUpdateSegmentText={studio.handleUpdateSegmentText}
              onCycleWordStyle={studio.handleCycleWordStyle}
              onPaintWordMarker={studio.handlePaintWordMarker}
              onDeleteSegment={(id) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  segments: prev.segments.filter((s) => s.id !== id),
                }))
              }
            />
          </div>
        </div>
      )}

      {/* Dedicated Full-Width Bottom Export Section (Completely separated below Preview & Lines) */}
      {studio.draft && (
        <div className="shrink-0 min-w-0 w-full mt-1 rounded-[var(--radius-md)] border border-line bg-surface p-3 space-y-2.5 shadow-[var(--shadow-sm)]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line-subtle">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ink">Export &amp; Keyboard Sound</span>
              <Badge tone={studio.studioMode === 'paragraph' ? 'info' : 'neutral'} size="xxs">
                {studio.studioMode === 'paragraph' ? 'Full-Screen Paragraph' : 'Standard (1–10w)'}
              </Badge>
            </div>

            <Button
              variant="secondary"
              size="xs"
              icon={Save}
              loading={studio.savingDraft}
              disabled={!studio.draftDirty || studio.savingDraft || !studio.draftPath}
              onClick={studio.handleSaveDraft}
            >
              {studio.draftDirty ? 'Save Draft*' : 'Draft Saved'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <Button
                variant={studio.draft.style?.sfx?.enabled ? 'subtle' : 'ghost'}
                size="xs"
                icon={studio.draft.style?.sfx?.enabled ? Volume2 : VolumeX}
                className={studio.draft.style?.sfx?.enabled ? 'text-accent' : 'text-ink-muted'}
                onClick={() => {
                  const willEnable = !studio.draft.style?.sfx?.enabled
                  studio.handleToggleQuickSfx()
                  if (willEnable) {
                    playKeyboardPreviewHit(
                      studio.draft.style?.sfx?.preset || 'mech_thock',
                      studio.draft.style?.sfx?.volume ?? 0.55,
                      studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                      studio.sfxLibrary
                    )
                  }
                }}
                title="Toggle Per-Word Keyboard Sound ON/OFF (completely optional!)"
              >
                {studio.draft.style?.sfx?.enabled ? 'Key SFX: ON' : 'Key SFX: OFF'}
              </Button>

              {/* Live Sound Style / Typewriter / Master Sound / Pack Selector */}
              <div className="flex items-center gap-1">
                <Select
                  size="xs"
                  value={studio.draft.style?.sfx?.preset || 'mech_thock'}
                  onChange={(e) => {
                    const nextId = e.target.value
                    studio.handleUpdateSfx({ preset: nextId, enabled: true })
                    auditionSfxPattern(
                      nextId,
                      studio.draft.style?.sfx?.volume ?? 0.55,
                      studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                      studio.sfxLibrary
                    )
                  }}
                  title="Choose built-in keyboard/typewriter sound, uploaded master sound, or Sound Pack"
                  className="max-w-[200px]"
                >
                  <optgroup label="Built-in Keyboard & Typewriter">
                    {(studio.sfxLibrary?.builtins?.length
                      ? studio.sfxLibrary.builtins
                      : [
                          { id: 'mech_thock', label: 'Mechanical Thock (Creamy)' },
                          { id: 'mech_click', label: 'Mechanical Click (Crisp)' },
                          { id: 'typewriter', label: 'Vintage Typewriter' },
                          { id: 'soft_tap', label: 'Soft Laptop Key Tap' },
                          { id: 'pop_tick', label: 'Minimal UI Pop / Tick' },
                        ]
                    ).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label}
                      </option>
                    ))}
                  </optgroup>
                  {(studio.sfxLibrary?.packs || []).length > 0 && (
                    <optgroup label="My Sound Packs (Auto-Mix)">
                      {studio.sfxLibrary.packs.map((pk) => (
                        <option key={pk.preset_id} value={pk.preset_id}>
                          🎛 {pk.name} ({pk.items.length})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {(studio.sfxLibrary?.files || []).length > 0 && (
                    <optgroup label="Master Sounds (data/sound_effects)">
                      {studio.sfxLibrary.files.map((f) => (
                        <option key={f.id} value={f.id}>
                          🎵 {f.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>

                <IconButton
                  variant="subtle"
                  size="xs"
                  className="text-accent"
                  onClick={() =>
                    auditionSfxPattern(
                      studio.draft.style?.sfx?.preset || 'mech_thock',
                      studio.draft.style?.sfx?.volume ?? 0.55,
                      studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                      studio.sfxLibrary,
                      {
                        trigger: studio.draft.style?.sfx?.trigger || 'per_word',
                        hitsPerWord: Number(studio.draft.style?.sfx?.hits_per_word || 1),
                        charsPerClick: Number(studio.draft.style?.sfx?.chars_per_click || 2),
                      }
                    )
                  }
                  title="Play realistic typing preview with current sound & click rhythm"
                >
                  <Play className="w-3 h-3 fill-current" />
                </IconButton>

                <Button
                  variant="subtle"
                  size="xs"
                  icon={Music2}
                  onClick={() => setSfxModalOpen(true)}
                  title="Upload Pixabay/custom sounds to global data/sound_effects/ and build Sound Packs"
                >
                  Sound Library
                  {((studio.sfxLibrary?.files?.length || 0) + (studio.sfxLibrary?.packs?.length || 0)) > 0
                    ? ` (${(studio.sfxLibrary?.files?.length || 0) + (studio.sfxLibrary?.packs?.length || 0)})`
                    : ''}
                </Button>
              </div>

              {studio.draft.style?.sfx?.enabled && (
                <>
                  <Select
                    size="xs"
                    value={
                      studio.draft.style?.sfx?.trigger === 'per_word_burst'
                        ? 'per_alphabet'
                        : studio.draft.style?.sfx?.trigger || 'per_word'
                    }
                    onChange={(e) => {
                      const nextTrig = e.target.value
                      studio.handleUpdateSfx({ trigger: nextTrig })
                      auditionSfxPattern(
                        studio.draft.style?.sfx?.preset || 'mech_thock',
                        studio.draft.style?.sfx?.volume ?? 0.55,
                        studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                        studio.sfxLibrary,
                        {
                          trigger: nextTrig,
                          hitsPerWord: Number(studio.draft.style?.sfx?.hits_per_word || 1),
                          charsPerClick: Number(studio.draft.style?.sfx?.chars_per_click || 2),
                        }
                      )
                    }}
                    title="Choose fixed clicks/word or realistic letter-based click density"
                  >
                    <option value="per_word">Fixed Clicks / Word</option>
                    <option value="per_alphabet">By Letters (Realistic)</option>
                    <option value="every_2nd_word">Subtle (Every 2nd Word)</option>
                    <option value="marked_only">Marked Words Only</option>
                  </Select>

                  {(studio.draft.style?.sfx?.trigger || 'per_word') === 'per_word' && (
                    <Select
                      size="xs"
                      value={String(studio.draft.style?.sfx?.hits_per_word || 1)}
                      onChange={(e) => {
                        const n = parseInt(e.target.value, 10)
                        studio.handleUpdateSfx({ hits_per_word: n })
                        auditionSfxPattern(
                          studio.draft.style?.sfx?.preset || 'mech_thock',
                          studio.draft.style?.sfx?.volume ?? 0.55,
                          studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                          studio.sfxLibrary,
                          { trigger: 'per_word', hitsPerWord: n, charsPerClick: 2 }
                        )
                      }}
                      title="Exact number of clicks per word"
                    >
                      <option value="1">1 click / word</option>
                      <option value="2">2 clicks / word</option>
                      <option value="3">3 clicks / word</option>
                      <option value="4">4 clicks / word</option>
                    </Select>
                  )}

                  {(studio.draft.style?.sfx?.trigger === 'per_alphabet' ||
                    studio.draft.style?.sfx?.trigger === 'per_word_burst') && (
                    <Select
                      size="xs"
                      value={String(studio.draft.style?.sfx?.chars_per_click || 2)}
                      onChange={(e) => {
                        const div = parseInt(e.target.value, 10)
                        studio.handleUpdateSfx({ chars_per_click: div })
                        auditionSfxPattern(
                          studio.draft.style?.sfx?.preset || 'mech_thock',
                          studio.draft.style?.sfx?.volume ?? 0.55,
                          studio.draft.style?.sfx?.pitch_variance ?? 0.08,
                          studio.sfxLibrary,
                          { trigger: 'per_alphabet', hitsPerWord: 1, charsPerClick: div }
                        )
                      }}
                      title="Divide word letters by this number (e.g. ÷2: 5 letters→2 clicks, 10 letters→5 clicks, min 1/word)"
                    >
                      <option value="1">Every letter (÷1)</option>
                      <option value="2">2 letters = 1 click (÷2)</option>
                      <option value="3">3 letters = 1 click (÷3)</option>
                      <option value="4">4 letters = 1 click (÷4)</option>
                    </Select>
                  )}

                  <Checkbox
                    label="Embed in Video"
                    checked={studio.embedSfx}
                    onChange={(e) => studio.setEmbedSfx(e.target.checked)}
                  />
                  <Checkbox
                    label="+ Separate SFX .wav"
                    checked={studio.exportSfxSeparate}
                    onChange={(e) => studio.setExportSfxSeparate(e.target.checked)}
                  />
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                size="xs"
                value={studio.reExportMode}
                onChange={(e) => studio.setReExportMode(e.target.value)}
              >
                {EXPORT_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>

              {(studio.reExportMode === 'mov' || studio.reExportMode === 'both') && (
                <>
                  <Select
                    size="xs"
                    value={studio.alphaCodec}
                    onChange={(e) => studio.setAlphaCodec(e.target.value)}
                  >
                    {ALPHA_CODECS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                  <Select
                    size="xs"
                    value={studio.renderEngine}
                    onChange={(e) => studio.setRenderEngine(e.target.value)}
                  >
                    {RENDER_ENGINES.map((re) => (
                      <option key={re.value} value={re.value}>
                        {re.label}
                      </option>
                    ))}
                  </Select>
                </>
              )}

              <Button
                variant="primary"
                size="xs"
                icon={Download}
                loading={studio.reExporting}
                disabled={studio.reExporting || !studio.draft.segments?.length}
                onClick={studio.handleReExport}
              >
                Export
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Render Queue & One-Click Downloads (Below Export Section) */}
      {(!hasDraft || showQueue || hasRunningJobs) && (
        <SubtitleQueue
          jobs={studio.jobs}
          onLoadDraft={studio.loadDraftByPath}
          onCancelJob={studio.handleCancelJob}
          onClearJobs={studio.handleClearJobs}
        />
      )}

      {studio.error && (
        <Alert tone="error" compact className="shrink-0">
          {studio.error}
        </Alert>
      )}

      {/* Full Dynamic Schema-Driven Style & Preset Studio Modal */}
      <StyleEditorModal
        open={styleModal.open}
        studioMode={studio.studioMode}
        initialTab={styleModal.tab}
        isNewMode={styleModal.isNew}
        baseStyle={
          styleModal.preset && styleModal.preset.id !== activePresetObj?.id
            ? styleModal.preset.config
            : studio.activeStyle
        }
        activePreset={styleModal.preset || activePresetObj}
        styleSchema={studio.styleSchema}
        fonts={studio.fonts}
        sfxLibrary={studio.sfxLibrary}
        canvasWidth={studio.draft?.canvas_width || 0}
        canvasHeight={studio.draft?.canvas_height || 0}
        onClose={() => setStyleModal((prev) => ({ ...prev, open: false, preset: null }))}
        onApplyToDraft={studio.handleUpdateStyle}
        onSavePreset={studio.handleSavePreset}
        onImportPresetsJson={studio.handleImportPresetsJson}
        onRestoreRevision={studio.handleRestoreRevision}
        onUploadFont={studio.handleUploadFont}
      />

      {/* Global Master Sound Effects & Sound Pack Manager Modal */}
      <SfxLibraryModal
        open={sfxModalOpen}
        onClose={() => setSfxModalOpen(false)}
        sfxLibrary={studio.sfxLibrary}
        activePresetId={studio.draft?.style?.sfx?.preset || 'mech_thock'}
        sfxEnabled={Boolean(studio.draft?.style?.sfx?.enabled)}
        sfxVolume={studio.draft?.style?.sfx?.volume ?? 0.55}
        sfxPitchVar={studio.draft?.style?.sfx?.pitch_variance ?? 0.08}
        onSelectSfx={(presetId, enable = true) =>
          studio.handleUpdateSfx({ preset: presetId, enabled: enable })
        }
        onUploadSfx={studio.handleUploadSfx}
        onDeleteSfx={studio.handleDeleteSfx}
        onSavePack={studio.handleSaveSfxPack}
        onDeletePack={studio.handleDeleteSfxPack}
      />
    </ToolDeckShell>
  )
}
