import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, FileAudio, Film, FolderOpen, Layers, Loader2, Minimize2, UploadCloud, X } from 'lucide-react'
import { API_URL, Alert, Badge, DropZone, IconButton, Select, ToolDeckShell } from '@fstudio/sdk'
import AudioExtractPanel from './AudioExtractPanel.jsx'
import CompressPanel from './CompressPanel.jsx'
import ConvertPanel from './ConvertPanel.jsx'
import VideoJobsQueue from './VideoJobsQueue.jsx'
import {
  ACTIVE_JOB_STATUSES,
  collectAudioSubfolders,
  collectProjectFolders,
  collectVideos,
  formatApiError,
  formatBytesDec,
  formatDuration,
} from './videoToolsUtils.js'

const TABS = [
  { id: 'compress', label: 'Compress', icon: Minimize2 },
  { id: 'convert', label: 'Convert', icon: ArrowLeftRight },
  { id: 'audio', label: 'Extract Audio', icon: FileAudio },
]

export default function VideoToAudioDeck({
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

  const [tab, setTab] = useState('compress')
  const [isBatch, setIsBatch] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [source, setSource] = useState(null)
  const [batchFolder, setBatchFolder] = useState('')
  const [batchSelected, setBatchSelected] = useState([])
  const [meta, setMeta] = useState(null)
  const [probing, setProbing] = useState(false)
  const [caps, setCaps] = useState(null)
  const [backendStale, setBackendStale] = useState(false)
  const [jobs, setJobs] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const projectVideos = useMemo(() => collectVideos(currentProject), [currentProject])
  const folders = useMemo(() => collectProjectFolders(currentProject), [currentProject])
  const audioFolders = useMemo(() => collectAudioSubfolders(currentProject), [currentProject])

  useEffect(() => {
    fetch(`${API_URL}/api/tools/encoders`)
      .then(async (r) => {
        if (r.status === 404) {
          setBackendStale(true)
          return null
        }
        return r.ok ? r.json() : null
      })
      .then((data) => {
        if (data) {
          setCaps(data)
          setBackendStale(false)
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (droppedFile && droppedFile.kind === 'video') {
      setIsBatch(false)
      setSource(droppedFile)
      setNotice('')
      setError('')
    }
  }, [droppedFile])

  // Probe single selected video via ffprobe
  useEffect(() => {
    if (!source?.path || isBatch) {
      setMeta(null)
      return
    }
    let cancelled = false
    setProbing(true)
    fetch(`${API_URL}/api/tools/probe?path=${encodeURIComponent(source.path)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}))
        if (r.status === 404 && data?.detail === 'Not Found') {
          setBackendStale(true)
          throw new Error('Video Tools v2.0 backend routes are not loaded yet. Restart Fstudio (sidebar Restart button or stop & re-run ./run_gpu.sh).')
        }
        if (!r.ok) throw new Error(formatApiError(data, 'Could not inspect video'))
        setBackendStale(false)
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
      const res = await fetch(`${API_URL}/api/tools/jobs`)
      if (!res.ok) return
      const data = await res.json().catch(() => ({}))
      const list = Array.isArray(data.jobs) ? data.jobs : []
      setJobs(list)
      const activeCount = list.filter((j) => ACTIVE_JOB_STATUSES.has(j.status)).length
      onReportJobs?.(activeCount)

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
            onNotify?.(`Video Tools done: ${j.output_name || j.title}`, 'success')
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
    const timer = setInterval(fetchJobs, 900)
    return () => clearInterval(timer)
  }, [fetchJobs, hasActiveJobs])

  const folderVideosCount = useMemo(() => {
    if (!batchFolder) return 0
    return projectVideos.filter((v) => v.path === batchFolder || v.path.startsWith(`${batchFolder}/`)).length
  }, [batchFolder, projectVideos])

  const batchCount = batchFolder ? folderVideosCount : batchSelected.length

  const handleDrop = (e) => {
    setDragActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      onDropFile?.(file)
      if (file.kind === 'video') {
        if (isBatch) {
          setBatchFolder('')
          setBatchSelected((prev) => (prev.includes(file.path) ? prev : [...prev, file.path]))
        } else {
          setSource(file)
        }
        setNotice('')
        setError('')
      } else {
        setError('Drop a video file (.mp4, .mov, .mkv, .webm, .avi).')
      }
    } catch {
      // Ignore invalid payload
    }
  }

  const handleProcessSubmit = async (opts) => {
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const endpoint = isBatch ? '/api/tools/process-batch' : '/api/tools/process'
      const body = isBatch
        ? { ...opts, folder_path: batchFolder, source_paths: batchFolder ? [] : batchSelected }
        : { ...opts, source_path: source.path }
      const res = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not start video job'))
      if (isBatch) {
        setNotice(
          `Queued ${data.queued_count} video(s)${data.skipped_count ? ` · skipped ${data.skipped_count}` : ''}.`
        )
      }
      await fetchJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleAudioExtract = async (opts) => {
    if (!source) return
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch(`${API_URL}/api/tools/video-to-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...opts, source_path: source.path }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Audio extraction failed'))
      setNotice(`Saved ${data.output_file} (${formatBytesDec(data.size)}) · ${data.source_note || 'Original kept'}`)
      await onRefreshProjects?.()
      onNotify?.(`Extracted ${data.name}`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const toolsMissing = caps && (!caps.ffmpeg_available || !caps.ffprobe_available)

  return (
    <ToolDeckShell
      title="Video Tools"
      subtitle="· Compress · Convert · Extract Audio"
      icon={Film}
      iconClassName="text-warning"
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
        tab !== 'audio' && (
          <div className="inline-flex rounded-[var(--radius-xs)] border border-line-subtle bg-input p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setIsBatch(false)}
              className={`px-2 py-0.5 rounded-[var(--radius-xs)] cursor-pointer transition-colors ${
                !isBatch ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Single
            </button>
            <button
              type="button"
              onClick={() => setIsBatch(true)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] cursor-pointer transition-colors ${
                isBatch ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Layers className="w-2.5 h-2.5" />
              <span>Batch</span>
            </button>
          </div>
        )
      }
    >
      {backendStale && (
        <Alert tone="warning" compact>
          Backend is still running the previous <strong>Video → Audio</strong> module (only <code className="font-mono">backend/</code> hot-reloads, not <code className="font-mono">modules/</code>). Click <strong>Restart</strong> in the sidebar or re-run <code className="font-mono">./run_gpu.sh</code> to load Video Tools v2.0.
        </Alert>
      )}
      {toolsMissing && (
        <Alert tone="error" compact>
          Missing portable binary in <code className="font-mono">runtime/ffmpeg/</code> ({!caps.ffmpeg_available ? 'ffmpeg ' : ''}{!caps.ffprobe_available ? 'ffprobe' : ''}). Re-run installer to restore it.
        </Alert>
      )}

      {/* Source Picker (Single or Batch/Folder) */}
      {!isBatch || tab === 'audio' ? (
        <div className="space-y-1.5">
          <DropZone active={dragActive} className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
            {source ? (
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <Film className="w-3.5 h-3.5 text-info shrink-0" />
                <span className="text-xs font-medium text-ink truncate">{source.name}</span>
                {probing && <Loader2 className="w-3 h-3 text-ink-muted animate-spin shrink-0" />}
                <IconButton variant="ghost" size="xs" onClick={() => setSource(null)} className="shrink-0">
                  <X className="w-3 h-3" />
                </IconButton>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs text-ink-muted">
                <UploadCloud className="w-3.5 h-3.5" />
                <span>Drop a video here or pick from project</span>
              </div>
            )}

            {projectVideos.length > 0 && (
              <Select
                size="xs"
                value={source?.path || ''}
                onChange={(e) => {
                  setSource(projectVideos.find((v) => v.path === e.target.value) || null)
                  setNotice('')
                  setError('')
                }}
                className="max-w-[210px]"
              >
                <option value="">Pick video...</option>
                {projectVideos.map((v) => (
                  <option key={v.path} value={v.path}>
                    {v.name}
                  </option>
                ))}
              </Select>
            )}
          </DropZone>

          {meta && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-ink-2 px-0.5">
              <span>{formatBytesDec(meta.size_bytes)}</span>
              <span className="text-ink-muted">·</span>
              <span>
                {meta.width}×{meta.height} ({meta.aspect_ratio})
              </span>
              <span className="text-ink-muted">·</span>
              <span>{formatDuration(meta.duration)}</span>
              <span className="text-ink-muted">·</span>
              <span>{meta.video_codec || '?'}</span>
              <span className="text-ink-muted">·</span>
              <span>
                {meta.audio_count} audio track{meta.audio_count === 1 ? '' : 's'}
              </span>
              {meta.has_alpha && <Badge tone="info" size="xxs">Alpha</Badge>}
              {meta.is_hdr && <Badge tone="warning" size="xxs">HDR</Badge>}
              {meta.is_10bit && !meta.is_hdr && <Badge tone="warning" size="xxs">10-bit</Badge>}
              {meta.odd_dimensions && <Badge tone="neutral" size="xxs">Odd px</Badge>}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-input p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <label className="flex items-center gap-1.5 text-ink-2">
              <FolderOpen className="w-3.5 h-3.5 text-accent" />
              <span>Entire folder:</span>
              <Select
                size="xs"
                value={batchFolder}
                onChange={(e) => setBatchFolder(e.target.value)}
                className="max-w-[200px]"
              >
                <option value="">Or pick files below...</option>
                {folders.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-center gap-2 text-ink-muted">
              <span className="font-mono text-ink">{batchCount} selected</span>
              {!batchFolder && (
                <>
                  <button type="button" onClick={() => setBatchSelected(projectVideos.map((v) => v.path))} className="hover:text-ink cursor-pointer">
                    All
                  </button>
                  <button type="button" onClick={() => setBatchSelected([])} className="hover:text-ink cursor-pointer">
                    None
                  </button>
                </>
              )}
            </div>
          </div>

          {!batchFolder && (
            <div className="max-h-[110px] studio-scroll grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
              {projectVideos.map((v) => {
                const checked = batchSelected.includes(v.path)
                return (
                  <label key={v.path} className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-surface border border-line-subtle cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setBatchSelected((prev) => (e.target.checked ? [...prev, v.path] : prev.filter((p) => p !== v.path)))
                      }
                      className="accent-current cursor-pointer shrink-0"
                    />
                    <span className="truncate text-ink">{v.name}</span>
                  </label>
                )
              })}
              {projectVideos.length === 0 && <span className="text-ink-muted text-[10px]">No video files in this project.</span>}
            </div>
          )}
        </div>
      )}

      {/* 3 Mode Tabs */}
      <div role="tablist" className="flex items-center gap-1 border-b border-line-subtle">
        {TABS.map((t) => {
          const Icon = t.icon
          const active = tab === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setTab(t.id)
                setError('')
                setNotice('')
                if (t.id === 'audio') setIsBatch(false)
              }}
              className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                active ? 'text-accent' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {active && <span className="absolute inset-x-1 bottom-0 border-b-2 border-accent" aria-hidden="true" />}
            </button>
          )
        })}
      </div>

      {/* Active Tab Panel */}
      {tab === 'compress' && (
        <CompressPanel
          meta={meta}
          caps={caps}
          folders={folders}
          isBatch={isBatch}
          batchCount={batchCount}
          disabled={toolsMissing || (isBatch ? batchCount === 0 : !source || probing || !meta)}
          submitting={submitting}
          onSubmit={handleProcessSubmit}
        />
      )}
      {tab === 'convert' && (
        <ConvertPanel
          meta={meta}
          folders={folders}
          isBatch={isBatch}
          batchCount={batchCount}
          disabled={toolsMissing || (isBatch ? batchCount === 0 : !source || probing || !meta)}
          submitting={submitting}
          onSubmit={handleProcessSubmit}
        />
      )}
      {tab === 'audio' && (
        <AudioExtractPanel
          audioFolders={audioFolders}
          defaultFolder={`${currentProject?.path || ''}/03_Audio`}
          disabled={toolsMissing || !source}
          converting={submitting}
          onExtract={handleAudioExtract}
        />
      )}

      {notice && <Alert tone="success" compact>{notice}</Alert>}
      {error && <Alert tone="error" compact>{error}</Alert>}

      <VideoJobsQueue
        jobs={jobs}
        onCancel={async (id) => {
          await fetch(`${API_URL}/api/tools/cancel/${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {})
          fetchJobs()
        }}
        onClear={async () => {
          await fetch(`${API_URL}/api/tools/jobs/clear`, { method: 'DELETE' }).catch(() => {})
          fetchJobs()
        }}
      />
    </ToolDeckShell>
  )
}
