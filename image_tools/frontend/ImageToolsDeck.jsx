import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Image as ImageIcon, Layers, Sparkles } from 'lucide-react'
import { API_URL, Alert, Button, ToolDeckShell } from '@fstudio/sdk'
import ImageJobsQueue from './ImageJobsQueue.jsx'
import ImageOptionsPanel from './ImageOptionsPanel.jsx'
import ImageSourcePanel from './ImageSourcePanel.jsx'
import {
  ACTIVE_JOB_STATUSES,
  QUICK_PRESETS,
  collectImages,
  collectProjectFolders,
  formatApiError,
  getFileExt,
} from './imageToolsUtils.js'

export default function ImageToolsDeck({
  currentProject,
  droppedFile,
  onDropFile,
  onClose,
  onRefreshProjects,
  onNotify,
  onReportJobs,
}) {
  const seenDoneRef = useRef(new Set())
  const initJobsRef = useRef(false)

  const [isBatch, setIsBatch] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [source, setSource] = useState(null)
  const [batchFolder, setBatchFolder] = useState('')
  const [batchSelected, setBatchSelected] = useState([])
  const [onlyWebp, setOnlyWebp] = useState(false)

  const [meta, setMeta] = useState(null)
  const [probing, setProbing] = useState(false)
  const [jobs, setJobs] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [outputFormat, setOutputFormat] = useState('png')
  const [quality, setQuality] = useState(92)
  const [losslessWebp, setLosslessWebp] = useState(false)
  const [targetKb, setTargetKb] = useState('')
  const [resizeMode, setResizeMode] = useState('none')
  const [maxWidth, setMaxWidth] = useState('1920')
  const [maxHeight, setMaxHeight] = useState('1080')
  const [bgColor, setBgColor] = useState('#ffffff')
  const [stripMetadata, setStripMetadata] = useState(true)
  const [targetFolder, setTargetFolder] = useState('')
  const [sourceAction, setSourceAction] = useState('keep')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const projectImages = useMemo(() => collectImages(currentProject), [currentProject])
  const webpImages = useMemo(() => projectImages.filter((f) => getFileExt(f.name) === '.webp'), [projectImages])
  const folders = useMemo(() => collectProjectFolders(currentProject), [currentProject])

  // Keep selections strictly scoped to the active project when switching projects
  useEffect(() => {
    const p = currentProject?.path || ''
    setSource((prev) => (prev?.path && (prev.path === p || prev.path.startsWith(`${p}/`)) ? prev : null))
    setTargetFolder((prev) => (prev && (prev === p || prev.startsWith(`${p}/`)) ? prev : ''))
    setBatchFolder((prev) => (prev && (prev === p || prev.startsWith(`${p}/`)) ? prev : ''))
    setBatchSelected((prev) => prev.filter((item) => item === p || item.startsWith(`${p}/`)))
  }, [currentProject?.path])

  useEffect(() => {
    if (droppedFile && droppedFile.kind === 'image') {
      setIsBatch(false)
      setSource(droppedFile)
      setError('')
      setNotice('')
      if (getFileExt(droppedFile.name) === '.webp' && outputFormat === 'webp') {
        setOutputFormat('png')
      }
    }
  }, [droppedFile])

  useEffect(() => {
    if (!source?.path || isBatch) {
      setMeta(null)
      return
    }
    let cancelled = false
    setProbing(true)
    fetch(`${API_URL}/api/image-tools/probe?path=${encodeURIComponent(source.path)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(formatApiError(data, 'Could not inspect image'))
        return data
      })
      .then((data) => {
        if (!cancelled) {
          setMeta(data)
          setError('')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMeta(null)
          setError(err.message)
        }
      })
      .finally(() => {
        if (!cancelled) setProbing(false)
      })
    return () => {
      cancelled = true
    }
  }, [isBatch, source?.path])

  const fetchJobs = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/image-tools/jobs`)
      if (!res.ok) return
      const data = await res.json().catch(() => ({}))
      const list = Array.isArray(data.jobs) ? data.jobs : []
      setJobs(list)
      onReportJobs?.(list.filter((j) => ACTIVE_JOB_STATUSES.has(j.status)).length)

      if (!initJobsRef.current) {
        initJobsRef.current = true
        list.forEach((j) => {
          if (j.status === 'completed') seenDoneRef.current.add(j.job_id)
        })
      } else {
        for (const j of list) {
          if (j.status === 'completed' && !seenDoneRef.current.has(j.job_id)) {
            seenDoneRef.current.add(j.job_id)
            onRefreshProjects?.()
            onNotify?.(`Image Tools done: ${j.output_name || j.title}`, 'success')
          }
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [onNotify, onRefreshProjects, onReportJobs])

  useEffect(() => {
    fetchJobs()
  }, [fetchJobs])

  const hasActiveJobs = useMemo(() => jobs.some((j) => ACTIVE_JOB_STATUSES.has(j.status)), [jobs])
  useEffect(() => {
    if (!hasActiveJobs) return
    const timer = setInterval(fetchJobs, 700)
    return () => clearInterval(timer)
  }, [fetchJobs, hasActiveJobs])

  const folderMatchCount = useMemo(() => {
    if (!batchFolder) return 0
    return projectImages.filter((im) => {
      const inFolder = im.path === batchFolder || im.path.startsWith(`${batchFolder}/`)
      if (!inFolder) return false
      return onlyWebp ? getFileExt(im.name) === '.webp' : true
    }).length
  }, [batchFolder, onlyWebp, projectImages])

  const batchCount = batchFolder ? folderMatchCount : batchSelected.length

  const applyPreset = (preset) => {
    const p = preset.patch || {}
    if (p.outputFormat) setOutputFormat(p.outputFormat)
    if (p.quality !== undefined) setQuality(p.quality)
    if (p.losslessWebp !== undefined) setLosslessWebp(p.losslessWebp)
    if (p.resizeMode !== undefined) setResizeMode(p.resizeMode)
    if (p.maxWidth !== undefined) setMaxWidth(p.maxWidth)
    if (p.targetKb !== undefined) setTargetKb(p.targetKb)
  }

  const selectAllWebpBatch = () => {
    if (!currentProject) return
    setIsBatch(true)
    setBatchFolder(currentProject.path)
    setBatchSelected([])
    setOnlyWebp(true)
    if (outputFormat === 'webp') setOutputFormat('png')
    setError('')
    setNotice('')
  }

  const handleDrop = (e) => {
    setDragActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      onDropFile?.(file)
      if (file.kind === 'image') {
        if (isBatch) {
          setBatchFolder('')
          setBatchSelected((prev) => (prev.includes(file.path) ? prev : [...prev, file.path]))
        } else {
          setSource(file)
        }
        setError('')
        setNotice('')
      } else {
        setError('Drop an image file (WebP, PNG, JPG, TIFF, BMP, GIF, AVIF, ICO).')
      }
    } catch {
      // Ignore invalid drag payload
    }
  }

  const handleRun = async () => {
    if (sourceAction === 'delete' && !confirmDelete) {
      setError('Confirm permanent deletion checkbox first (or switch to Keep / Move to Trash).')
      return
    }
    const common = {
      output_format: outputFormat,
      quality: Number(quality) || 92,
      lossless_webp: Boolean(losslessWebp),
      target_kb: targetKb.trim() ? Math.max(10, Number(targetKb) || 100) : null,
      resize_mode: resizeMode,
      max_width: resizeMode === 'max_width' || resizeMode === 'fit_box' ? Math.max(16, Number(maxWidth) || 1920) : null,
      max_height: resizeMode === 'max_height' || resizeMode === 'fit_box' ? Math.max(16, Number(maxHeight) || 1080) : null,
      bg_color: bgColor,
      strip_metadata: stripMetadata,
      target_folder: targetFolder,
      source_action: sourceAction,
      confirm_permanent_delete: sourceAction === 'delete' && confirmDelete,
    }

    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      let res
      if (isBatch) {
        if (batchCount === 0) throw new Error('Select a folder or at least one image for batch conversion.')
        res = await fetch(`${API_URL}/api/image-tools/process-batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...common,
            source_folder: batchFolder,
            source_paths: batchFolder ? [] : batchSelected,
            only_extensions: onlyWebp ? ['.webp'] : [],
            recursive: true,
          }),
        })
      } else {
        if (!source?.path) throw new Error('Select or drop an image first.')
        res = await fetch(`${API_URL}/api/image-tools/process`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...common, source_path: source.path }),
        })
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not start image conversion'))
      setNotice(
        isBatch
          ? `Queued ${data.count || batchCount} images → .${outputFormat.toUpperCase()}`
          : `Converting ${source.name} → .${outputFormat.toUpperCase()}`
      )
      setConfirmDelete(false)
      await fetchJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ToolDeckShell
      title="Image Tools"
      subtitle="· WebP / PNG / JPG / TIFF / BMP / GIF / ICO Converter & Compressor"
      icon={ImageIcon}
      iconClassName="text-accent"
      onClose={onClose}
      headerExtra={
        <div className="flex flex-wrap items-center gap-1.5">
          {webpImages.length > 0 && (
            <Button
              size="xs"
              variant="secondary"
              icon={Sparkles}
              onClick={selectAllWebpBatch}
              title="Queue every .webp image in this project for 1-click PNG/JPG conversion"
            >
              All .webp ({webpImages.length})
            </Button>
          )}
          <div className="inline-flex rounded-[var(--radius-xs)] border border-line bg-input p-0.5">
            <button
              type="button"
              onClick={() => setIsBatch(false)}
              className={`px-2 py-0.5 text-[11px] rounded-[var(--radius-xs)] cursor-pointer transition-colors ${
                !isBatch ? 'bg-panel text-ink font-medium shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Single
            </button>
            <button
              type="button"
              onClick={() => {
                setIsBatch(true)
                if (!batchFolder && currentProject?.path) setBatchFolder(currentProject.path)
              }}
              className={`px-2 py-0.5 text-[11px] rounded-[var(--radius-xs)] cursor-pointer transition-colors inline-flex items-center gap-1 ${
                isBatch ? 'bg-panel text-ink font-medium shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Layers className="w-3 h-3" />
              Batch / Folder
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error" compact>{error}</Alert>}
        {notice && <Alert tone="success" compact>{notice}</Alert>}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10.5px] font-medium text-ink-muted">Quick Presets:</span>
          {QUICK_PRESETS.map((p) => (
            <Button key={p.id} size="xs" variant="subtle" onClick={() => applyPreset(p)}>
              {p.label}
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <ImageSourcePanel
            isBatch={isBatch}
            dragActive={dragActive}
            setDragActive={setDragActive}
            source={source}
            setSource={setSource}
            meta={meta}
            probing={probing}
            projectImages={projectImages}
            webpImages={webpImages}
            folders={folders}
            batchFolder={batchFolder}
            setBatchFolder={setBatchFolder}
            batchSelected={batchSelected}
            setBatchSelected={setBatchSelected}
            batchCount={batchCount}
            onlyWebp={onlyWebp}
            setOnlyWebp={setOnlyWebp}
            onDrop={handleDrop}
            onClearError={() => setError('')}
          />

          <ImageOptionsPanel
            isBatch={isBatch}
            source={source}
            batchCount={batchCount}
            meta={meta}
            folders={folders}
            outputFormat={outputFormat}
            setOutputFormat={setOutputFormat}
            quality={quality}
            setQuality={setQuality}
            losslessWebp={losslessWebp}
            setLosslessWebp={setLosslessWebp}
            targetKb={targetKb}
            setTargetKb={setTargetKb}
            resizeMode={resizeMode}
            setResizeMode={setResizeMode}
            maxWidth={maxWidth}
            setMaxWidth={setMaxWidth}
            maxHeight={maxHeight}
            setMaxHeight={setMaxHeight}
            bgColor={bgColor}
            setBgColor={setBgColor}
            stripMetadata={stripMetadata}
            setStripMetadata={setStripMetadata}
            targetFolder={targetFolder}
            setTargetFolder={setTargetFolder}
            sourceAction={sourceAction}
            setSourceAction={setSourceAction}
            confirmDelete={confirmDelete}
            setConfirmDelete={setConfirmDelete}
            submitting={submitting}
            onRun={handleRun}
          />
        </div>

        <ImageJobsQueue
          jobs={jobs}
          onCancel={async (jobId) => {
            await fetch(`${API_URL}/api/image-tools/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' }).catch(() => {})
            await fetchJobs()
          }}
          onClear={async () => {
            await fetch(`${API_URL}/api/image-tools/jobs/clear`, { method: 'DELETE' }).catch(() => {})
            await fetchJobs()
          }}
        />
      </div>
    </ToolDeckShell>
  )
}
