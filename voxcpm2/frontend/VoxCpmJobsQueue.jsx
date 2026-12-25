import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Clock, Loader2, Pause, Play, X, XCircle } from 'lucide-react'
import { Badge, IconButton, ProgressBar, rawFileUrl } from '@fstudio/sdk'
import { ACTIVE_JOB_STATUSES, formatClock } from './voxcpmUtils.js'

function QueueAudioRow({ job, activePlayId, onPlayStart }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [cur, setCur] = useState(0)
  const [dur, setDur] = useState(Number(job.duration || 0))

  useEffect(() => {
    const a = audioRef.current
    if (a && !a.paused && activePlayId && activePlayId !== job.job_id) a.pause()
  }, [activePlayId, job.job_id])

  const toggle = () => {
    const a = audioRef.current
    if (!a) return
    if (a.paused) {
      onPlayStart(job.job_id)
      a.play().catch(() => {})
    } else {
      a.pause()
    }
  }

  return (
    <div className="flex items-center gap-2 pt-1">
      <audio
        ref={audioRef}
        src={rawFileUrl(job.output_file)}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime || 0)}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration || dur)}
      />
      <IconButton
        size="xs"
        variant="secondary"
        icon={playing ? Pause : Play}
        label={playing ? 'Pause' : 'Play generated audio'}
        onClick={toggle}
      />
      <input
        type="range"
        min={0}
        max={Math.max(0.1, dur)}
        step={0.1}
        value={Math.min(cur, dur || 0.1)}
        onChange={(e) => {
          const v = parseFloat(e.target.value)
          setCur(v)
          if (audioRef.current) audioRef.current.currentTime = v
        }}
        className="flex-1 accent-[var(--accent)]"
      />
      <span className="text-[10px] font-mono text-ink-muted shrink-0">
        {formatClock(cur)} / {formatClock(dur)}
      </span>
    </div>
  )
}

export default function VoxCpmJobsQueue({ jobs, onCancel, onClear }) {
  const [activePlayId, setActivePlayId] = useState('')
  if (!jobs?.length) return null

  const hasFinished = jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status))

  return (
    <div className="space-y-1.5 pt-2 border-t border-line-subtle">
      <div className="flex items-center justify-between text-[10px] text-ink-muted">
        <span className="font-medium text-ink-2">VoxCPM2 Queue ({jobs.length})</span>
        {hasFinished && (
          <button type="button" onClick={onClear} className="hover:text-ink cursor-pointer">
            Clear finished
          </button>
        )}
      </div>

      <div className="space-y-1.5 max-h-[240px] studio-scroll pr-0.5">
        {jobs.slice(0, 15).map((job) => {
          const active = ACTIVE_JOB_STATUSES.has(job.status)
          return (
            <div key={job.job_id} className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {job.status === 'completed' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />
                  ) : job.status === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 text-danger shrink-0" />
                  ) : job.status === 'cancelled' ? (
                    <XCircle className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                  ) : job.status === 'waiting' || job.status === 'queued' ? (
                    <Clock className="w-3.5 h-3.5 text-warning shrink-0" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
                  )}
                  <span className="font-medium text-ink truncate">{job.output_name || job.title}</span>
                  {job.device_used && (
                    <Badge tone={job.device_used === 'CUDA' ? 'accent' : 'neutral'} mono size="xxs">
                      {job.device_used}
                    </Badge>
                  )}
                  {job.sample_rate && (
                    <Badge tone="info" mono size="xxs">
                      {Math.round(job.sample_rate / 1000)}kHz
                    </Badge>
                  )}
                </div>

                {active && (
                  <IconButton
                    size="xs"
                    variant="ghost"
                    icon={X}
                    label="Cancel job"
                    onClick={() => onCancel(job.job_id)}
                    className="hover:text-danger shrink-0"
                  />
                )}
              </div>

              {active && <ProgressBar value={Number(job.percent || 0)} />}

              <div className={`text-[10px] break-words ${job.status === 'error' ? 'text-danger' : 'text-ink-muted'}`}>
                {job.status === 'error' ? job.error || job.detail : job.detail}
              </div>

              {job.status === 'completed' && job.output_file && (
                <QueueAudioRow job={job} activePlayId={activePlayId} onPlayStart={setActivePlayId} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
