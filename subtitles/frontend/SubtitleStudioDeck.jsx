import { useMemo, useState } from 'react'
import { Cpu, Download, Save, Subtitles } from 'lucide-react'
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

export default function SubtitleStudioDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const [dragActive, setDragActive] = useState(false)
  const [styleModal, setStyleModal] = useState({ open: false, tab: 'typography', isNew: false })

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
      {/* Top Transcribe Bar */}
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

      {/* Preset Bar (Always accessible — even before transcribing) */}
      <PresetBar
        presets={studio.presets}
        activeStyle={studio.activeStyle}
        onApplyPreset={studio.handleApplyPreset}
        onOpenStyleModal={(tab) =>
          setStyleModal({ open: true, tab, isNew: tab === 'new' })
        }
        onDuplicatePreset={studio.handleDuplicatePreset}
        onDeletePreset={studio.handleDeletePreset}
      />

      {/* Live Queue */}
      <SubtitleQueue
        jobs={studio.jobs}
        onLoadDraft={studio.loadDraftByPath}
        onCancelJob={studio.handleCancelJob}
        onClearJobs={studio.handleClearJobs}
      />

      {/* Interactive Split Workspace (Left: Ratio-Locked Video/Canvas Preview + Timeline | Right: Cue Inspector + Line Editor + Export) */}
      {studio.draft && (
        <div className="flex-1 min-h-0 pt-2 border-t border-line-subtle grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-6 flex flex-col gap-2 min-h-0">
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

          <div className="lg:col-span-6 flex flex-col gap-2 min-h-0 lg:border-l lg:border-line-subtle lg:pl-3">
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
        onClose={() => setStyleModal((prev) => ({ ...prev, open: false }))}
        onApplyToDraft={studio.handleUpdateStyle}
        onSavePreset={studio.handleSavePreset}
        onImportPresetsJson={studio.handleImportPresetsJson}
        onUploadFont={studio.handleUploadFont}
      />
    </ToolDeckShell>
  )
}
