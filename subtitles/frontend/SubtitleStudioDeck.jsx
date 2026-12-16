import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Braces,
  ChevronDown,
  Cpu,
  Download,
  FileAudio,
  ListChecks,
  Loader2,
  Palette,
  Plus,
  Save,
  SlidersHorizontal,
  Subtitles,
} from 'lucide-react'
import { ToolDeckShell } from '@fstudio/sdk'
import { Alert, Badge, Button, Select } from '@fstudio/sdk'
import CueInspectorBar from './CueInspectorBar.jsx'
import PresetBar from './PresetBar.jsx'
import PreviewCanvas from './PreviewCanvas.jsx'
import SegmentEditor from './SegmentEditor.jsx'
import StyleEditorModal from './StyleEditorModal.jsx'
import SubtitleQueue from './SubtitleQueue.jsx'
import TimelineRangeBar from './TimelineRangeBar.jsx'
import TranscribeBar, { ALPHA_CODECS, EXPORT_MODES, RENDER_ENGINES } from './TranscribeBar.jsx'
import { useSubtitleStudio } from './useSubtitleStudio.js'

const RUNNING_JOB_STATUSES = new Set(['queued', 'waiting', 'extracting', 'transcribing', 'exporting', 'rendering'])
const SPLIT_BREAKPOINT_PX = 720

export default function SubtitleStudioDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const workspaceRef = useRef(null)
  const [dragActive, setDragActive] = useState(false)
  const [styleModal, setStyleModal] = useState({ open: false, tab: 'typography', isNew: false })
  const [showTranscribe, setShowTranscribe] = useState(false)
  const [showPresets, setShowPresets] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [workspaceSize, setWorkspaceSize] = useState({ w: 0, h: 0 })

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
  const anyDrawerOpen = hasDraft && (showTranscribe || showPresets || showQueue || hasRunningJobs)

  // Auto-open Transcribe panel when a new audio/video file is dropped into the deck externally
  useEffect(() => {
    if (droppedFile && (droppedFile.kind === 'audio' || droppedFile.kind === 'video')) {
      setShowTranscribe(true)
    }
  }, [droppedFile])

  // Measure the draft split pane so preview width adapts to aspect ratio & side drawers
  useEffect(() => {
    const el = workspaceRef.current
    if (!el || !hasDraft) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w <= 0) return
      setWorkspaceSize((prev) =>
        Math.abs(prev.w - w) >= 2 || Math.abs(prev.h - h) >= 2 ? { w, h } : prev
      )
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
  const isStacked = workspaceSize.w > 0 && workspaceSize.w < SPLIT_BREAKPOINT_PX

  const previewColW = useMemo(() => {
    if (!hasDraft || workspaceSize.w < SPLIT_BREAKPOINT_PX) return null
    const w = workspaceSize.w
    const h = anyDrawerOpen ? 600 : workspaceSize.h || 600
    const minEditorW = 310
    const gap = 12
    const availStageH = Math.max(220, h - 180)
    const idealColW = Math.round(availStageH * aspect + 28)
    const minShare = isVertical ? 0.24 : isSquare ? 0.3 : 0.42
    const maxShare = isVertical ? 0.44 : isSquare ? 0.5 : 0.6
    const maxCap = isVertical ? 520 : isSquare ? 600 : 860
    const minPx = Math.max(isVertical ? 236 : isSquare ? 280 : 340, Math.round(w * minShare))
    const maxPx = Math.min(w - minEditorW - gap, Math.round(w * maxShare), maxCap)
    if (maxPx <= minPx) return Math.max(220, w - minEditorW - gap)
    return Math.max(minPx, Math.min(maxPx, idealColW))
  }, [anyDrawerOpen, aspect, hasDraft, isSquare, isVertical, workspaceSize.h, workspaceSize.w])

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
      scrollBody={!hasDraft || anyDrawerOpen}
      bodyClassName={hasDraft ? 'gap-2' : ''}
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
      {/* Compact Collapsible Toolbar when Editing a Draft (Frees vertical space for Preview) */}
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
              <span className="max-w-[140px] truncate">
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

          <div className="flex flex-wrap items-center gap-1 shrink-0">
            <Button
              variant="subtle"
              size="xs"
              icon={SlidersHorizontal}
              onClick={() => setStyleModal({ open: true, tab: 'typography', isNew: false })}
              title="Customize active subtitle style"
            >
              Customize
            </Button>
            <Button
              variant="ghost"
              size="xs"
              icon={Braces}
              onClick={() => setStyleModal({ open: true, tab: 'json', isNew: false })}
              title="Edit or import preset JSON / AI prompt"
            >
              JSON / AI
            </Button>
            <Button
              variant="ghost"
              size="xs"
              icon={Plus}
              onClick={() => setStyleModal({ open: true, tab: 'new', isNew: true })}
              title="Create a new subtitle preset"
            >
              New
            </Button>
          </div>
        </div>
      )}

      {/* Top Transcribe Bar */}
      {(!hasDraft || showTranscribe) && (
        <TranscribeBar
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

      {/* Preset Bar */}
      {(!hasDraft || showPresets) && (
        <PresetBar
          presets={studio.presets}
          activeStyle={studio.activeStyle}
          onApplyPreset={studio.handleApplyPreset}
          onOpenStyleModal={(tab) =>
            setStyleModal({ open: true, tab, isNew: tab === 'new' })
          }
          onDuplicatePreset={studio.handleDuplicatePreset}
          onDeletePreset={studio.handleDeletePreset}
          onToggleFavorite={studio.handleToggleFavorite}
        />
      )}

      {/* Live Queue */}
      {(!hasDraft || showQueue || hasRunningJobs) && (
        <SubtitleQueue
          jobs={studio.jobs}
          onLoadDraft={studio.loadDraftByPath}
          onCancelJob={studio.handleCancelJob}
          onClearJobs={studio.handleClearJobs}
        />
      )}

      {/* Interactive Split Workspace (Ratio-Adaptive Preview + Timeline | Cue Inspector + Line Editor + Export) */}
      {studio.draft && (
        <div
          ref={workspaceRef}
          style={
            previewColW && !isStacked
              ? { gridTemplateColumns: `${previewColW}px minmax(300px, 1fr)` }
              : undefined
          }
          className={`min-w-0 grid gap-3 ${
            isStacked ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'
          } ${
            anyDrawerOpen
              ? 'flex-none pt-1 border-t border-line-subtle'
              : isStacked
              ? 'flex-1 min-h-0 overflow-y-auto pr-0.5'
              : 'flex-1 min-h-0 overflow-hidden'
          }`}
        >
          <div className="min-w-0 min-h-0 flex flex-col gap-2">
            <PreviewCanvas
              draft={studio.draft}
              presetsById={studio.presetsById}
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
              stacked={isStacked || anyDrawerOpen}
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
            className={`min-w-0 flex flex-col gap-2 ${
              !isStacked && previewColW ? 'border-l border-line-subtle pl-3' : ''
            } ${isStacked || anyDrawerOpen ? 'min-h-[340px] max-h-[560px]' : 'min-h-0'}`}
          >
            <CueInspectorBar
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
              onUpdateSegmentText={studio.handleUpdateSegmentText}
              onCycleWordStyle={studio.handleCycleWordStyle}
              onDeleteSegment={(id) =>
                studio.mutateDraft((prev) => ({
                  ...prev,
                  segments: prev.segments.filter((s) => s.id !== id),
                }))
              }
            />

            {/* Bottom Save & Re-Export Bar */}
            <div className="shrink-0 pt-1.5 border-t border-line-subtle flex flex-wrap items-center justify-between gap-2">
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

                {studio.reExportMode !== 'srt' && (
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
        </div>
      )}

      {studio.error && (
        <Alert tone="error" compact className="shrink-0">
          {studio.error}
        </Alert>
      )}

      {/* Full Dynamic Schema-Driven Style & Preset Studio Modal */}
      <StyleEditorModal
        open={styleModal.open}
        initialTab={styleModal.tab}
        isNewMode={styleModal.isNew}
        baseStyle={studio.activeStyle}
        activePreset={activePresetObj}
        styleSchema={studio.styleSchema}
        fonts={studio.fonts}
        canvasWidth={studio.draft?.canvas_width || 0}
        canvasHeight={studio.draft?.canvas_height || 0}
        onClose={() => setStyleModal((prev) => ({ ...prev, open: false }))}
        onApplyToDraft={studio.handleUpdateStyle}
        onSavePreset={studio.handleSavePreset}
        onImportPresetsJson={studio.handleImportPresetsJson}
        onRestoreRevision={studio.handleRestoreRevision}
        onUploadFont={studio.handleUploadFont}
      />
    </ToolDeckShell>
  )
}
