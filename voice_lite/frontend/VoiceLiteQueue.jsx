import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Pause, Play, X, XCircle } from 'lucide-react'
import { Button, IconButton, ProgressBar, rawFileUrl } from '@fstudio/sdk'

const ACTIVE_STATUSES = new Set([
  'queued',
  'installing',
  'downloading',
  'loading',
  'generating',
  'mastering',
  'converting',
])

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

function InlineAudioPlayer({ job, activePlayJobId, onPlayStart }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [cur, setCur] = useState(0)
  const [dur, setDur] = useState(Number(job.duration || 0))

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    if (activePlayJobId && activePlayJobId !== job.job_id && !el.paused) {
      el.pause()
    }
  }, [activePlayJobId, job.job_id])

  const toggle = async () => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      onPlayStart?.(job.job_id)
      try {
        await el.play()
      } catch {
        setPlaying(false)
      }
    } else {
      el.pause()
    }
  }

  const src = rawFileUrl(job.output_file)

  return (
    <div className="flex items-center gap-2 pt-1">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCur(0)
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDur(d)
        }}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime || 0)}
      />
      <IconButton
        size="xs"
        variant="secondary"
        onClick={toggle}
        title={playing ? 'Pause preview' : 'Play preview'}
      >
        {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
      </IconButton>
      <input
        type="range"
        min={0}
        max={Math.max(0.1, dur)}
        step={0.05}
        value={Math.min(cur, dur || 0)}
        onChange={(e) => {
          const v = Number(e.target.value)
          setCur(v)
          if (audioRef.current) audioRef.current.currentTime = v
        }}
        className="flex-1 accent-[var(--accent-solid)] cursor-pointer"
        aria-label={`Seek ${job.name || job.title}`}
      />
      <span className="text-[10px] font-mono text-ink-muted shrink-0 tabular-nums">
        {formatClock(cur)} / {formatClock(dur)}
      </span>
    </div>
  )
}

export default function VoiceLiteQueue({
  jobs = [],
  activePlayJobId,
  onPlayStart,
  onCancel,
  onClearFinished,
}) {
  if (jobs.length === 0) return null
  const hasFinished = jobs.some((j) => !ACTIVE_STATUSES.has(j.status))

  return (
    <div className="space-y-1.5 pt-2 border-t border-line-subtle">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-ink-2">Voice Lite Queue ({jobs.length})</span>
        {hasFinished && (
          <Button size="xs" variant="ghost" onClick={onClearFinished}>
            Clear finished
          </Button>
        )}
      </div>

      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
        {jobs.map((job) => {
          const isActive = ACTIVE_STATUSES.has(job.status)
          const isDone = job.status === 'completed'
          const isErr = job.status === 'error'
          const isCancel = job.status === 'cancelled'

          return (
            <div
              key={job.job_id}
              className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 space-y-1"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  {isActive && <Loader2 className="w-3.5 h-3.5 text-info animate-spin shrink-0" />}
                  {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />}
                  {isErr && <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" />}
                  {isCancel && <XCircle className="w-3.5 h-3.5 text-ink-muted shrink-0" />}
                  <span className="text-xs font-medium text-ink truncate">
                    {job.name || job.title || 'Voice job'}
                  </span>
                  {job.engine_label && (
                    <span className="text-[10px] font-mono text-ink-muted shrink-0">
                      · {job.engine_label}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className={`text-[10px] truncate max-w-[220px] ${isErr ? 'text-danger font-medium' : 'text-ink-muted'}`} title={job.detail || job.error}>
                    {isErr ? 'Failed' : job.detail || job.status}
                  </span>
                  {isActive && (
                    <IconButton size="xs" variant="ghost" onClick={() => onCancel(job.job_id)} title="Cancel job">
                      <X className="w-3 h-3 text-danger" />
                    </IconButton>
                  )}
                </div>
              </div>

              {isErr && (job.error || job.detail) && (
                <p className="text-[10px] text-danger break-words leading-snug">
                  {job.error || job.detail}
                </p>
              )}

              {isActive && (
                <ProgressBar value={Number(job.percent || 5)} tone="info" />
              )}

              {isDone && job.kind === 'generate' && job.output_file && (
                <InlineAudioPlayer
                  job={job}
                  activePlayJobId={activePlayJobId}
                  onPlayStart={onPlayStart}
                />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
