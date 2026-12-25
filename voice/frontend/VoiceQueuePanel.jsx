import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FolderCheck,
  Loader2,
  Pause,
  Play,
  Sliders,
  Trash2,
  XCircle,
} from 'lucide-react'
import { API_URL, Badge, Button, IconButton, Input, ProgressBar, rawFileUrl } from '@fstudio/sdk'

const RUNNING_STATUSES = new Set([
  'queued',
  'downloading',
  'loading',
  'conditioning',
  'generating',
  'mastering',
  'converting',
])

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const mins = Math.floor(sec / 60)
  const secs = Math.floor(sec % 60)
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function stripAudioExt(name) {
  return String(name || '').replace(/\.(wav|mp3)$/i, '')
}

function shortFolderLabel(folderPath) {
  if (!folderPath) return '03_Audio/Voiceover'
  const parts = String(folderPath).split('/').filter(Boolean)
  if (parts.length <= 2) return parts.join('/')
  return parts.slice(1).join('/')
}

function VoiceQueueAudioPlayer({ job, activePlayJobId, onPlayStart }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(Number(job.duration || 0))

  const audioSrc = job.output_file
    ? rawFileUrl(job.output_file)
    : job.is_draft
    ? `${API_URL}/api/voice/drafts/${encodeURIComponent(job.job_id)}?v=${Math.round(Number(job.updated_at || 0) * 1000)}`
    : ''

  useEffect(() => {
    const a = audioRef.current
    if (!a) return
    a.pause()
    a.load()
    setPlaying(false)
    setCurrentTime(0)
    setDuration(Number(job.duration || 0))
  }, [audioSrc])

  useEffect(() => {
    const a = audioRef.current
    if (a && !a.paused && activePlayJobId && activePlayJobId !== job.job_id) {
      a.pause()
    }
  }, [activePlayJobId, job.job_id])

  const togglePlay = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      onPlayStart(job.job_id)
      a.play().catch(() => {})
    } else {
      a.pause()
    }
  }

  const handleScrub = (e) => {
    const a = audioRef.current
    const val = parseFloat(e.target.value)
    setCurrentTime(val)
    if (a && Number.isFinite(val)) {
      a.currentTime = val
    }
  }

  if (!audioSrc) return null

  return (
    <div className="flex items-center gap-2 pt-0.5">
      <IconButton
        variant={playing ? 'primary' : 'secondary'}
        size="xs"
        onClick={togglePlay}
        title={playing ? 'Pause preview' : 'Play voice take'}
      >
        {playing ? (
          <Pause className="w-3 h-3 fill-current" />
        ) : (
          <Play className="w-3 h-3 fill-current" />
        )}
      </IconButton>

      <input
        type="range"
        min="0"
        max={duration > 0 ? duration : 1}
        step="0.05"
        value={Math.min(currentTime, duration > 0 ? duration : 1)}
        onChange={handleScrub}
        className="flex-1 min-w-0 h-1 studio-range"
        aria-label="Audio scrubber"
      />

      <span className="text-[10px] font-mono text-ink-muted shrink-0">
        {formatClock(currentTime)} / {formatClock(duration)}
      </span>

      <audio
        ref={audioRef}
        src={audioSrc}
        preload="none"
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration)
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrentTime(0)
        }}
        className="hidden"
      />
    </div>
  )
}

export default function VoiceQueuePanel({
  jobs,
  activeTargetFolder,
  activePlayJobId,
  onPlayStart,
  finalizingId,
  discardingId,
  remasteringId,
  onRemasterDraft,
  onFinalizeDraft,
  onDiscardDraft,
  onCancelJob,
  onClearFinished,
}) {
  const [nameEdits, setNameEdits] = useState({})

  if (!jobs || jobs.length === 0) return null

  const draftCount = jobs.filter(
    (j) => j.status === 'completed' && j.is_draft && !j.saved
  ).length
  const hasFinished = jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status))

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-1 pt-1 border-t border-line-subtle">
      <div className="shrink-0 flex items-center justify-between gap-2 text-[10px] text-ink-muted">
        <div className="flex items-center gap-1.5">
          <span>Voice Queue ({jobs.length})</span>
          {draftCount > 0 && (
            <Badge tone="warning" size="xxs">
              {draftCount} in cache
            </Badge>
          )}
        </div>
        {hasFinished && (
          <button
            type="button"
            onClick={onClearFinished}
            title="Clear finished items and remove unsaved cached drafts"
            className="hover:text-ink cursor-pointer transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      <div className="space-y-1.5 flex-1 min-h-[84px] studio-scroll pr-0.5">
        {jobs.map((job) => {
          const running = RUNNING_STATUSES.has(job.status)
          const isUnsavedDraft = job.status === 'completed' && Boolean(job.is_draft) && !job.saved
          const isSaved = job.status === 'completed' && (Boolean(job.saved) || Boolean(job.output_file))
          const ext = job.output_format === 'mp3' ? '.mp3' : '.wav'
          const draftStem =
            nameEdits[job.job_id] !== undefined
              ? nameEdits[job.job_id]
              : stripAudioExt(job.suggested_name || job.name || job.title || 'voiceover')
          const destFolder = activeTargetFolder || job.target_folder || ''
          const isFinalizing = finalizingId === job.job_id
          const isDiscarding = discardingId === job.job_id
          const isRemastering = remasteringId === job.job_id

          return (
            <div
              key={job.job_id}
              className={`rounded-[var(--radius-xs)] border px-2.5 py-1.5 space-y-1.5 ${
                isUnsavedDraft
                  ? 'border-warning/40 bg-input'
                  : 'border-line-subtle bg-input'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {isSaved ? (
                    <CheckCircle2 className="w-3 h-3 text-accent shrink-0" />
                  ) : isUnsavedDraft ? (
                    <Clock className="w-3 h-3 text-warning shrink-0" />
                  ) : job.status === 'error' ? (
                    <AlertCircle className="w-3 h-3 text-danger shrink-0" />
                  ) : running ? (
                    <Loader2 className="w-3 h-3 text-info animate-spin shrink-0" />
                  ) : (
                    <XCircle className="w-3 h-3 text-ink-muted shrink-0" />
                  )}
                  <span className="text-ink font-medium truncate">
                    {job.name || job.title}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isUnsavedDraft && (
                    <Badge tone="warning" size="xxs">
                      Draft (Cache)
                    </Badge>
                  )}
                  {isSaved && (
                    <Badge tone="accent" size="xxs">
                      Saved
                    </Badge>
                  )}
                  {running && (
                    <span className="text-[10px] font-mono text-info">
                      {Math.round(Number(job.percent || 0))}%
                    </span>
                  )}
                  {running && (
                    <button
                      type="button"
                      onClick={() => onCancelJob(job.job_id)}
                      className="text-ink-muted hover:text-danger cursor-pointer"
                      title="Cancel"
                    >
                      <XCircle className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {job.detail && (
                <p className="text-[10px] text-ink-2 truncate" title={job.detail}>
                  {job.detail}
                </p>
              )}

              {running && <ProgressBar value={job.percent} tone="info" height="h-1" />}

              {job.status === 'completed' && (isUnsavedDraft || job.output_file) && (
                <VoiceQueueAudioPlayer
                  job={job}
                  activePlayJobId={activePlayJobId}
                  onPlayStart={onPlayStart}
                />
              )}

              {isUnsavedDraft && (
                <div className="pt-1 border-t border-line-subtle space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      size="xs"
                      value={draftStem}
                      onChange={(e) =>
                        setNameEdits((prev) => ({ ...prev, [job.job_id]: e.target.value }))
                      }
                      placeholder="voiceover_01"
                      className="flex-1 min-w-[100px]"
                      title="Filename when saved to project folder"
                    />
                    <span className="text-[10px] font-mono text-ink-muted shrink-0">{ext}</span>
                    {job.can_remaster && onRemasterDraft && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        icon={Sliders}
                        loading={isRemastering}
                        disabled={isFinalizing || isDiscarding || isRemastering}
                        onClick={() => onRemasterDraft(job)}
                        title="Apply current Pitch, Voice Body & Speed sliders to this cached draft in ~1s (no GPU re-run!)"
                      >
                        Apply Tone (1s)
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      icon={FolderCheck}
                      loading={isFinalizing}
                      disabled={isFinalizing || isDiscarding || isRemastering}
                      onClick={() => onFinalizeDraft(job, draftStem, destFolder)}
                      title={`Save finalized voice from cache into ${shortFolderLabel(destFolder)}`}
                    >
                      Save to Project
                    </Button>
                    <IconButton
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={isFinalizing || isDiscarding || isRemastering}
                      onClick={() => onDiscardDraft(job)}
                      title="Discard cached draft (never saved to project)"
                      className="hover:text-danger"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                  <p className="text-[9.5px] text-ink-muted truncate" title={destFolder}>
                    Target folder: <span className="font-mono text-ink-2">{shortFolderLabel(destFolder)}</span>
                  </p>
                </div>
              )}

              {job.error && (
                <p className="text-[10px] text-danger break-words" title={job.error}>
                  {job.error}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
