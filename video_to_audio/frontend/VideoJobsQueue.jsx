import { AlertCircle, CheckCircle2, Clock, Loader2, X, XCircle } from 'lucide-react'
import { Badge, IconButton, ProgressBar } from '@fstudio/sdk'
import { ACTIVE_JOB_STATUSES } from './videoToolsUtils.js'

export default function VideoJobsQueue({ jobs, onCancel, onClear }) {
  if (!jobs?.length) return null

  const hasFinished = jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status))

  return (
    <div className="space-y-1.5 pt-2 border-t border-line-subtle">
      <div className="flex items-center justify-between text-[10px] text-ink-muted">
        <span className="font-medium text-ink-2">Video Tools Queue ({jobs.length})</span>
        {hasFinished && (
          <button type="button" onClick={onClear} className="hover:text-ink cursor-pointer transition-colors">
            Clear finished
          </button>
        )}
      </div>

      <div className="space-y-1.5 max-h-[200px] studio-scroll pr-0.5">
        {jobs.slice(0, 12).map((job) => {
          const active = ACTIVE_JOB_STATUSES.has(job.status)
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
                  <span className="font-medium text-ink truncate">{job.title || job.source_name}</span>
                  <Badge tone="neutral" mono size="xxs" className="shrink-0">
                    {(job.container || '').toUpperCase()}
                  </Badge>
                  {job.saved_pct > 0 && job.status === 'completed' && (
                    <Badge tone="accent" mono size="xxs" className="shrink-0">
                      −{job.saved_pct}%
                    </Badge>
                  )}
                  {job.has_alpha && job.status === 'completed' && (
                    <Badge tone="info" size="xxs" className="shrink-0">
                      Alpha
                    </Badge>
                  )}
                </div>

                {active && (
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={() => onCancel(job.job_id)}
                    title="Cancel job (original stays untouched)"
                    className="shrink-0 hover:text-danger"
                  >
                    <X className="w-3 h-3" />
                  </IconButton>
                )}
              </div>

              {active && <ProgressBar value={Number(job.percent || 0)} />}

              <div className={`text-[10px] break-words ${job.status === 'error' ? 'text-danger' : 'text-ink-muted'}`}>
                {job.status === 'error' ? job.error || job.detail : job.detail}
              </div>

              {job.status === 'completed' && Array.isArray(job.warnings) && job.warnings.length > 0 && (
                <div className="space-y-0.5 pt-0.5">
                  {job.warnings.map((w, i) => (
                    <div key={i} className="text-[9px] text-warning break-words">
                      • {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
