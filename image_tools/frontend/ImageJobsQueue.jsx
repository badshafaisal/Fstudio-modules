import { AlertCircle, CheckCircle2, Clock, Loader2, X, XCircle } from 'lucide-react'
import { Badge, IconButton, ProgressBar } from '@fstudio/sdk'
import { ACTIVE_JOB_STATUSES, formatBytesDec } from './imageToolsUtils.js'

export default function ImageJobsQueue({ jobs, onCancel, onClear }) {
  if (!jobs?.length) return null

  const hasFinished = jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status))

  return (
    <div className="space-y-1.5 pt-2 border-t border-line-subtle">
      <div className="flex items-center justify-between text-[10px] text-ink-muted">
        <span className="font-medium text-ink-2">Image Tools Queue ({jobs.length})</span>
        {hasFinished && (
          <button type="button" onClick={onClear} className="hover:text-ink cursor-pointer transition-colors">
            Clear finished
          </button>
        )}
      </div>

      <div className="space-y-1.5 max-h-[210px] studio-scroll pr-0.5">
        {jobs.slice(0, 12).map((job) => {
          const active = ACTIVE_JOB_STATUSES.has(job.status)
          const hasSizes = job.status === 'completed' && job.input_bytes > 0 && job.output_bytes > 0
          return (
            <div
              key={job.job_id}
              className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 space-y-1"
            >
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
                  <span className="font-medium text-ink truncate">{job.title || job.output_name}</span>
                  {job.output_format && (
                    <Badge tone="neutral" mono size="xxs" className="shrink-0">
                      {String(job.output_format).toUpperCase()}
                    </Badge>
                  )}
                  {hasSizes && (
                    <Badge tone="accent" mono size="xxs" className="shrink-0">
                      {formatBytesDec(job.input_bytes)} → {formatBytesDec(job.output_bytes)}
                    </Badge>
                  )}
                </div>

                {active && (
                  <IconButton
                    variant="ghost"
                    size="xs"
                    icon={X}
                    label="Cancel job"
                    onClick={() => onCancel(job.job_id)}
                    className="shrink-0 hover:text-danger"
                  />
                )}
              </div>

              {active && <ProgressBar value={Number(job.percent || 0)} />}

              <div className={`text-[10px] break-words ${job.status === 'error' ? 'text-danger' : 'text-ink-muted'}`}>
                {job.status === 'error' ? job.error || job.detail : job.detail}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
