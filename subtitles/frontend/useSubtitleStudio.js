import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_URL } from '@fstudio/sdk'
import {
  cloneRawStyle,
  collectAllFiles,
  collectSubtitleFolders,
  DEFAULT_STYLE_V3,
  formatApiError,
  RATIO_PRESETS,
} from './subtitleUtils.js'

const loadedFontUrls = new Set()

async function registerCustomFontFaces(fonts) {
  for (const f of fonts || []) {
    if (f.source !== 'custom' || !f.url) continue
    const fullUrl = `${API_URL}${f.url}`
    if (loadedFontUrls.has(fullUrl)) continue
    loadedFontUrls.add(fullUrl)
    try {
      const face = new FontFace(f.family, `url("${fullUrl}")`)
      const loaded = await face.load()
      document.fonts.add(loaded)
    } catch {
      // Ignore individual font load errors
    }
  }
}

export function useSubtitleStudio({ currentProject, droppedFile, onRefreshProjects, onNotify }) {
  const seenCompletedRef = useRef(new Set())
  const jobsInitRef = useRef(false)

  const [status, setStatus] = useState(null)
  const [styleSchema, setStyleSchema] = useState(null)
  const [presets, setPresets] = useState([])
  const [fonts, setFonts] = useState([])
  const [jobs, setJobs] = useState([])
  const [error, setError] = useState('')

  // Transcribe Form Controls
  const [sourceFile, setSourceFile] = useState(null)
  const [mediaMeta, setMediaMeta] = useState(null)
  const [probingMeta, setProbingMeta] = useState(false)
  const [model, setModel] = useState('small')
  const [language, setLanguage] = useState('auto')
  const [exportMode, setExportMode] = useState('srt')
  const [alphaCodec, setAlphaCodec] = useState('prores_4444')
  const [renderEngine, setRenderEngine] = useState('auto')
  const [ratioKey, setRatioKey] = useState('1920x1080')
  const [maxWords, setMaxWords] = useState(4)
  const [targetFolder, setTargetFolder] = useState('')
  const [outputStem, setOutputStem] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [selectedPresetId, setSelectedPresetId] = useState(null)

  // Live v3 Draft & Cue Selection State
  const [draftPath, setDraftPath] = useState('')
  const [draft, setDraft] = useState(null)
  const [draftDirty, setDraftDirty] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [reExportMode, setReExportMode] = useState('both')
  const [reExporting, setReExporting] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [seekTarget, setSeekTarget] = useState(null)
  const [selectedCueId, setSelectedCueId] = useState('')
  const [dragScope, setDragScope] = useState('cue') // 'cue' | 'all'

  const allFiles = useMemo(() => collectAllFiles(currentProject), [currentProject])
  const mediaFiles = useMemo(() => {
    const list = allFiles.filter((f) => f.kind === 'audio' || f.kind === 'video')
    return list.sort((a, b) => {
      const score = (f) => (f.kind === 'video' ? 0 : f.path.toLowerCase().includes('voiceover') ? 1 : 2)
      return score(a) - score(b) || a.name.localeCompare(b.name)
    })
  }, [allFiles])
  const draftFiles = useMemo(
    () => allFiles.filter((f) => f.name.toLowerCase().endsWith('.subdraft.json')),
    [allFiles]
  )
  const subtitleFolders = useMemo(() => collectSubtitleFolders(currentProject), [currentProject])

  const presetsById = useMemo(() => {
    const map = new Map()
    for (const p of presets) map.set(p.id, p)
    return map
  }, [presets])

  useEffect(() => {
    if (subtitleFolders.length > 0 && !targetFolder) {
      setTargetFolder(subtitleFolders[0].path)
    }
  }, [subtitleFolders, targetFolder])

  useEffect(() => {
    if (droppedFile && (droppedFile.kind === 'audio' || droppedFile.kind === 'video')) {
      setSourceFile(droppedFile)
      setError('')
    }
  }, [droppedFile])

  // Auto-probe native Video dimensions & fps whenever sourceFile changes
  useEffect(() => {
    if (!sourceFile?.path) {
      setMediaMeta(null)
      return
    }
    let cancelled = false
    setProbingMeta(true)
    fetch(`${API_URL}/api/subtitles/media-meta?path=${encodeURIComponent(sourceFile.path)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setMediaMeta(data)
      })
      .catch(() => {
        if (!cancelled) setMediaMeta(null)
      })
      .finally(() => {
        if (!cancelled) setProbingMeta(false)
      })
    return () => {
      cancelled = true
    }
  }, [sourceFile?.path])

  const loadDraftByPath = useCallback(async (relPath) => {
    if (!relPath) return
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/subtitles/draft?path=${encodeURIComponent(relPath)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(json, 'Could not load subtitle draft'))
      const loaded = json.draft || null
      if (loaded) {
        const raw = loaded.style || {}
        loaded.style = cloneRawStyle(raw)
        if (raw.preset_id != null) loaded.style.preset_id = raw.preset_id
        if (raw.preset_name) loaded.style.preset_name = raw.preset_name
      }
      setDraftPath(json.draft_path || relPath)
      setDraft(loaded)
      setSelectedCueId(loaded?.segments?.[0]?.id || '')
      setDraftDirty(false)
      setCurrentTime(0)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  const refreshData = useCallback(async () => {
    try {
      const [stRes, scRes, prRes, fnRes, jbRes] = await Promise.all([
        fetch(`${API_URL}/api/subtitles/status`),
        fetch(`${API_URL}/api/subtitles/style-schema`),
        fetch(`${API_URL}/api/subtitles/presets`),
        fetch(`${API_URL}/api/subtitles/fonts`),
        fetch(`${API_URL}/api/subtitles/jobs`),
      ])
      if (stRes.ok) setStatus(await stRes.json())
      if (scRes.ok) setStyleSchema(await scRes.json())
      if (prRes.ok) {
        const list = (await prRes.json()).presets || []
        setPresets(list)
        setSelectedPresetId((prev) => prev ?? list[0]?.id ?? null)
      }
      if (fnRes.ok) {
        const fList = (await fnRes.json()).fonts || []
        setFonts(fList)
        registerCustomFontFaces(fList)
      }
      if (jbRes.ok) {
        const list = (await jbRes.json()).jobs || []
        setJobs(list)
        if (!jobsInitRef.current) {
          jobsInitRef.current = true
          list.forEach((j) => {
            if (j.status === 'completed') seenCompletedRef.current.add(j.job_id)
          })
        } else {
          for (const j of list) {
            if (j.status === 'completed' && !seenCompletedRef.current.has(j.job_id)) {
              seenCompletedRef.current.add(j.job_id)
              onRefreshProjects?.()
              const parts = [j.srt_file ? '.srt' : '', j.mov_file ? 'Alpha .mov' : ''].filter(Boolean)
              onNotify?.(`Subtitles ready (${parts.join(' + ') || 'draft'}): ${j.title}`, 'success')
              if (j.draft_path) loadDraftByPath(j.draft_path)
            }
          }
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [loadDraftByPath, onNotify, onRefreshProjects])

  useEffect(() => {
    refreshData()
  }, [refreshData])

  const activeJobs = useMemo(
    () => jobs.filter((j) => ['queued', 'waiting', 'extracting', 'transcribing', 'exporting', 'rendering'].includes(j.status)),
    [jobs]
  )

  useEffect(() => {
    if (!activeJobs.length) return
    const timer = setInterval(refreshData, 1100)
    return () => clearInterval(timer)
  }, [activeJobs.length, refreshData])

  const activeStyle = useMemo(() => {
    if (draft?.style) return draft.style
    if (selectedPresetId && presetsById.has(selectedPresetId)) {
      const p = presetsById.get(selectedPresetId)
      return { ...cloneRawStyle(p.config), preset_id: p.id, preset_name: p.name }
    }
    return DEFAULT_STYLE_V3
  }, [draft?.style, presetsById, selectedPresetId])

  const handleApplyPreset = useCallback((preset) => {
    setSelectedPresetId(preset.id)
    const cfg = { ...cloneRawStyle(preset.config), preset_id: preset.id, preset_name: preset.name }
    setDraft((prev) => (prev ? { ...prev, style: cfg } : prev))
    setDraftDirty(true)
  }, [])

  const handleUpdateStyle = useCallback((nextStyle) => {
    const clean = cloneRawStyle(nextStyle)
    if (nextStyle?.preset_id) clean.preset_id = nextStyle.preset_id
    if (nextStyle?.preset_name) clean.preset_name = nextStyle.preset_name
    setDraft((prev) => (prev ? { ...prev, style: clean } : prev))
    setDraftDirty(true)
  }, [])

  const handleSavePreset = useCallback(
    async (payload, presetId = null) => {
      const url = presetId ? `${API_URL}/api/subtitles/presets/${presetId}` : `${API_URL}/api/subtitles/presets`
      const res = await fetch(url, {
        method: presetId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not save preset'))
      await refreshData()
      handleApplyPreset(data)
      onNotify?.(`Saved preset "${data.name}"`, 'success')
      return data
    },
    [handleApplyPreset, onNotify, refreshData]
  )

  const handleDuplicatePreset = useCallback(
    async (presetId) => {
      const res = await fetch(`${API_URL}/api/subtitles/presets/${presetId}/duplicate`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not duplicate preset'))
      await refreshData()
      handleApplyPreset(data)
      onNotify?.(`Duplicated preset "${data.name}"`, 'success')
      return data
    },
    [handleApplyPreset, onNotify, refreshData]
  )

  const handleDeletePreset = useCallback(
    async (presetId, presetName) => {
      if (!window.confirm(`Delete preset "${presetName}"?`)) return
      const res = await fetch(`${API_URL}/api/subtitles/presets/${presetId}`, { method: 'DELETE' })
      if (res.ok) {
        await refreshData()
        onNotify?.(`Deleted preset "${presetName}"`, 'info')
      }
    },
    [onNotify, refreshData]
  )

  const handleImportPresetsJson = useCallback(
    async (rawText, replaceExisting = false) => {
      const res = await fetch(`${API_URL}/api/subtitles/presets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: rawText, replace_existing: replaceExisting }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Preset JSON import failed'))
      await refreshData()
      if (data.presets?.[0]) handleApplyPreset(data.presets[0])
      onNotify?.(`Imported ${data.imported_count} preset(s)`, 'success')
      return data
    },
    [handleApplyPreset, onNotify, refreshData]
  )

  const handleToggleFavorite = useCallback(
    async (presetId) => {
      const res = await fetch(`${API_URL}/api/subtitles/presets/${presetId}/favorite`, { method: 'POST' })
      if (res.ok) await refreshData()
    },
    [refreshData]
  )

  const handleRestoreRevision = useCallback(
    async (presetId, revisionId) => {
      const res = await fetch(`${API_URL}/api/subtitles/presets/${presetId}/revisions/${revisionId}/restore`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not restore revision'))
      await refreshData()
      handleApplyPreset(data)
      onNotify?.(`Restored preset "${data.name}"`, 'success')
      return data
    },
    [handleApplyPreset, onNotify, refreshData]
  )

  const handleUploadFont = useCallback(
    async (file) => {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`${API_URL}/api/subtitles/fonts/upload`, { method: 'POST', body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Font upload failed'))
      await refreshData()
      onNotify?.(`Installed font "${data.family}"`, 'success')
      return data
    },
    [onNotify, refreshData]
  )

  const handleTranscribe = useCallback(
    async (e) => {
      e?.preventDefault()
      if (!sourceFile) {
        setError('Drop or select a video or audio clip first.')
        return
      }
      const ratio = RATIO_PRESETS.find((r) => r.value === ratioKey) || RATIO_PRESETS[0]
      setSubmitting(true)
      setError('')
      try {
        const res = await fetch(`${API_URL}/api/subtitles/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source_path: sourceFile.path,
            target_folder: targetFolder || `${currentProject.path}/05_Subtitles`,
            output_stem: outputStem.trim(),
            model,
            language,
            max_words_per_cue: Number(maxWords) || 4,
            export_mode: exportMode,
            alpha_codec: alphaCodec,
            render_engine: renderEngine,
            canvas_width: mediaMeta?.is_video ? mediaMeta.width : ratio.w,
            canvas_height: mediaMeta?.is_video ? mediaMeta.height : ratio.h,
            fps: mediaMeta?.is_video ? mediaMeta.fps : 30,
            preset_id: selectedPresetId,
            style: activeStyle,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(formatApiError(data, 'Could not start transcription'))
        await refreshData()
      } catch (err) {
        setError(err.message)
      } finally {
        setSubmitting(false)
      }
    },
    [activeStyle, alphaCodec, currentProject?.path, exportMode, language, maxWords, mediaMeta, model, outputStem, ratioKey, refreshData, renderEngine, selectedPresetId, sourceFile, targetFolder]
  )

  const handleSaveDraft = useCallback(async () => {
    if (!draft || !draftPath) return
    setSavingDraft(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/subtitles/draft`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft_path: draftPath, draft }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not save draft'))
      setDraftDirty(false)
      onNotify?.('Saved subtitle draft', 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingDraft(false)
    }
  }, [draft, draftPath, onNotify])

  const handleReExport = useCallback(async () => {
    if (!draft) return
    setReExporting(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/subtitles/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draft_path: draftPath,
          draft,
          target_folder: targetFolder || `${currentProject.path}/05_Subtitles`,
          output_stem: outputStem.trim(),
          export_mode: reExportMode,
          alpha_codec: alphaCodec,
          render_engine: renderEngine,
          timeline_mode: draft.timeline_mode || 'full_sync',
          render_ranges: draft.render_ranges || [],
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Export could not start'))
      setDraftDirty(false)
      await refreshData()
    } catch (err) {
      setError(err.message)
    } finally {
      setReExporting(false)
    }
  }, [alphaCodec, currentProject?.path, draft, draftPath, outputStem, reExportMode, refreshData, renderEngine, targetFolder])

  // Cue mutation helpers
  const mutateDraft = useCallback((fn) => {
    setDraft((prev) => (prev ? fn(prev) : prev))
    setDraftDirty(true)
  }, [])

  const updateCue = useCallback(
    (cueId, patch) => {
      mutateDraft((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => (s.id === cueId ? { ...s, ...patch } : s)),
      }))
    },
    [mutateDraft]
  )

  const updateCueOverride = useCallback(
    (cueId, overridePatch) => {
      mutateDraft((prev) => ({
        ...prev,
        segments: prev.segments.map((s) =>
          s.id === cueId
            ? { ...s, override: overridePatch === null ? null : { ...(s.override || {}), ...overridePatch } }
            : s
        ),
      }))
    },
    [mutateDraft]
  )

  const handleCanvasDragPosition = useCallback(
    (posX, posY) => {
      if (dragScope === 'cue' && selectedCueId) {
        updateCueOverride(selectedCueId, { pos_x: posX, pos_y: posY })
      } else {
        mutateDraft((prev) => ({
          ...prev,
          style: { ...prev.style, layout: { ...prev.style.layout, pos_x: posX, pos_y: posY } },
        }))
      }
    },
    [dragScope, mutateDraft, selectedCueId, updateCueOverride]
  )

  const handleAddHook = useCallback(() => {
    if (!draft) return
    const hookPreset = presets.find((p) => p.role === 'hook') || null
    const start = Math.max(0, Number(currentTime.toFixed(2)))
    const end = Number(Math.min(Math.max(draft.duration || start + 3, start + 0.5), start + 2.8).toFixed(2))
    const newId = `hook_${Date.now().toString(36)}`
    const text = 'STOP SCROLLING!'
    const newCue = {
      id: newId,
      start,
      end: Math.max(start + 0.5, end),
      text,
      words: [
        { text: 'STOP', start, end: Number((start + (end - start) * 0.45).toFixed(2)), highlight: false, emphasis: false, marker: false },
        { text: 'SCROLLING!', start: Number((start + (end - start) * 0.45).toFixed(2)), end: Math.max(start + 0.5, end), highlight: false, emphasis: true, marker: false },
      ],
      enabled: true,
      role: 'hook',
      preset_id: hookPreset?.id ?? null,
      emoji: '🔥',
      override: { alignment: 5, pos_x: 0.5, pos_y: 0.3 },
    }
    mutateDraft((prev) => ({
      ...prev,
      segments: [...prev.segments, newCue].sort((a, b) => a.start - b.start),
    }))
    setSelectedCueId(newId)
    setSeekTarget({ time: start, seq: Date.now() })
  }, [currentTime, draft, mutateDraft, presets])

  const handleCycleWordStyle = useCallback(
    (cueId, wordIndex) => {
      mutateDraft((prev) => ({
        ...prev,
        segments: prev.segments.map((s) => {
          if (s.id !== cueId) return s
          const words = (s.words || []).map((w, i) => {
            if (i !== wordIndex) return w
            if (!w.highlight && !w.emphasis && !w.marker) return { ...w, highlight: true, emphasis: false, marker: false }
            if (w.highlight) return { ...w, highlight: false, emphasis: true, marker: false }
            if (w.emphasis) return { ...w, highlight: false, emphasis: false, marker: true }
            return { ...w, highlight: false, emphasis: false, marker: false }
          })
          return { ...s, words }
        }),
      }))
    },
    [mutateDraft]
  )

  const handleUpdateSegmentText = useCallback(
    (cueId, nextText) => {
      const cleaned = nextText.trim()
      mutateDraft((prev) => ({
        ...prev,
        segments: prev.segments.map((seg) => {
          if (seg.id !== cueId) return seg
          const tokens = cleaned ? cleaned.split(/\s+/) : []
          const dur = Math.max(0.1, Number(seg.end) - Number(seg.start))
          const step = dur / Math.max(1, tokens.length)
          const prevW = seg.words || []
          return {
            ...seg,
            text: cleaned,
            words: tokens.map((tok, i) => ({
              text: tok,
              start: prevW[i]?.start ?? Number((seg.start + i * step).toFixed(3)),
              end: prevW[i]?.end ?? Number((seg.start + (i + 1) * step).toFixed(3)),
              highlight: Boolean(prevW[i]?.highlight),
              emphasis: Boolean(prevW[i]?.emphasis),
              marker: Boolean(prevW[i]?.marker),
            })),
          }
        }),
      }))
    },
    [mutateDraft]
  )

  const matchedDraftSource = useMemo(() => {
    if (!draft?.source_path) return sourceFile
    return allFiles.find((f) => f.path === draft.source_path) || sourceFile
  }, [allFiles, draft?.source_path, sourceFile])

  return {
    status, styleSchema, presets, presetsById, fonts, jobs, error, setError,
    sourceFile, setSourceFile, mediaMeta, probingMeta, mediaFiles, draftFiles, subtitleFolders,
    model, setModel, language, setLanguage, exportMode, setExportMode,
    alphaCodec, setAlphaCodec, renderEngine, setRenderEngine, ratioKey, setRatioKey,
    maxWords, setMaxWords, targetFolder, setTargetFolder, outputStem, setOutputStem,
    submitting, selectedPresetId, activeStyle,
    draftPath, draft, draftDirty, savingDraft, reExportMode, setReExportMode, reExporting,
    currentTime, setCurrentTime, seekTarget, setSeekTarget,
    selectedCueId, setSelectedCueId, dragScope, setDragScope, matchedDraftSource,
    loadDraftByPath, handleApplyPreset, handleUpdateStyle,
    handleSavePreset, handleDuplicatePreset, handleDeletePreset,
    handleImportPresetsJson, handleToggleFavorite, handleRestoreRevision, handleUploadFont,
    handleTranscribe, handleSaveDraft, handleReExport,
    mutateDraft, updateCue, updateCueOverride, handleCanvasDragPosition,
    handleAddHook, handleCycleWordStyle, handleUpdateSegmentText,
    handleCancelJob: async (id) => {
      await fetch(`${API_URL}/api/subtitles/cancel/${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {})
      refreshData()
    },
    handleClearJobs: async () => {
      await fetch(`${API_URL}/api/subtitles/jobs/clear`, { method: 'DELETE' }).catch(() => {})
      refreshData()
    },
  }
}
