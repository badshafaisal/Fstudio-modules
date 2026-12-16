import { AlertCircle, CheckCircle2, Loader2, Trash2, XCircle } from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import { Badge, ProgressBar } from '@fstudio/sdk'

function stageMeta(status) {
  switch (status) {
    case 'queued':
      return { label: 'Queued', tone: 'neutral', barTone: 'info' }
    case 'downloading':
      return { label: 'DL', tone: 'info', barTone: 'info' }
    case 'converting':
      return { label: 'Conv', tone: 'warning', barTone: 'warning' }
    case 'proxying':
      return { label: 'Proxy', tone: 'purple', barTone: 'purple' }
    case 'completed':
      return { label: 'Saved', tone: 'accent', barTone: 'accent' }
    case 'cancelled':
      return { label: 'Stop', tone: 'neutral', barTone: 'neutral' }
    case 'error':
      return { label: 'Err', tone: 'danger', barTone: 'danger' }
    default:
      return { label: status, tone: 'neutral', barTone: 'info' }
  }
}

export default function DownloadQueue({ jobs, onRefreshJobs, compact = false }) {
  const handleCancelJob = async (jobId) => {
    try {
      await fetch(`${API_URL}/api/downloader/cancel/${encodeURIComponent(jobId)}`, {
        method: 'POST',
      })
      if (onRefreshJobs) onRefreshJobs()
    } catch {
      // Ignore
    }
  }

  const handleClearFinished = async () => {
    try {
      await fetch(`${API_URL}/api/downloader/jobs/clear`, { method: 'DELETE' })
      if (onRefreshJobs) onRefreshJobs()
    } catch {
      // Ignore
    }
  }

  return (
    <div className={compact ? 'space-y-1.5 h-full flex flex-col' : 'space-y-2'}>
      <div className="flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11px] font-medium text-ink-2">Queue ({jobs.length})</span>
        {jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status)) && (
          <button
            type="button"
            onClick={handleClearFinished}
            className="inline-flex items-center gap-1 text-[10px] text-ink-muted hover:text-ink cursor-pointer transition-colors"
          >
            <Trash2 className="w-2.5 h-2.5" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {jobs.length === 0 ? (
        <div
          className={`rounded-[var(--radius-xs)] border border-line-subtle bg-input text-center text-[11px] text-ink-muted flex items-center justify-center ${
            compact ? 'flex-1 min-h-[54px] px-2' : 'py-4 px-3'
          }`}
        >
          {compact
            ? 'No active downloads'
            : 'Queue is empty. Add URLs and keep editing in the background.'}
        </div>
      ) : (
        <div
          className={`space-y-1.5 studio-scroll pr-0.5 ${
            compact ? 'flex-1 min-h-[68px]' : 'max-h-56'
          }`}
        >
          {jobs.map((job) => {
            const meta = stageMeta(job.status)
            const isRunning = ['queued', 'downloading', 'converting', 'proxying'].includes(
              job.status
            )
            const pct = Math.max(0, Math.min(100, Number(job.percent || 0)))

            return (
              <div
                key={job.job_id}
                className={`rounded-[var(--radius-sm)] border border-line-subtle bg-input ${
                  compact ? 'px-2.5 py-1.5 space-y-1' : 'p-2.5 space-y-1.5'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {job.status === 'completed' ? (
                      <CheckCircle2 className="w-3 h-3 text-accent shrink-0" />
                    ) : job.status === 'error' ? (
                      <AlertCircle className="w-3 h-3 text-danger shrink-0" />
                    ) : isRunning ? (
                      <Loader2 className="w-3 h-3 text-info animate-spin shrink-0" />
                    ) : (
                      <XCircle className="w-3 h-3 text-ink-muted shrink-0" />
                    )}
                    <span className="text-[11px] text-ink truncate" title={job.title || job.url}>
                      {job.title || job.url}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isRunning && (
                      <span className="text-[10px] font-mono text-ink-2">{pct.toFixed(0)}%</span>
                    )}
                    <Badge tone={meta.tone} size="xxs">
                      {meta.label}
                    </Badge>
                    {isRunning && (
                      <button
                        type="button"
                        onClick={() => handleCancelJob(job.job_id)}
                        title="Cancel job"
                        className="text-ink-muted hover:text-danger cursor-pointer transition-colors"
                      >
                        <XCircle className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {(isRunning || job.status === 'completed') && (
                  <ProgressBar value={pct} tone={meta.barTone} height="h-1" />
                )}

                {!compact && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                    <span className="font-mono truncate">
                      {job.output_file || job.target_folder || '/'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {job.proxy_used && <span className="text-info">Proxy</span>}
                      {job.speed && <span>{job.speed}</span>}
                      {job.eta && <span>ETA {job.eta}</span>}
                    </div>
                  </div>
                )}

                {job.error && (
                  <p className="text-[10px] text-danger truncate" title={job.error}>
                    {job.error}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
