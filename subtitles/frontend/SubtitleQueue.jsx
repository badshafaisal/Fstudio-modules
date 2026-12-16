import { AlertCircle, CheckCircle2, Loader2, XCircle } from 'lucide-react'
import { Badge, Button, IconButton, ProgressBar } from '@fstudio/sdk'

export default function SubtitleQueue({ jobs, onLoadDraft, onCancelJob, onClearJobs }) {
  if (!jobs?.length) return null

  return (
    <div className="shrink-0 space-y-1">
      <div className="flex items-center justify-between text-[10px] text-ink-muted">
        <span>Subtitle Queue ({jobs.length})</span>
        {jobs.some((j) => ['completed', 'error', 'cancelled'].includes(j.status)) && (
          <button
            type="button"
            onClick={onClearJobs}
            className="hover:text-ink cursor-pointer transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      <div className="space-y-1 max-h-[96px] studio-scroll pr-0.5">
        {jobs.slice(0, 5).map((job) => {
          const running = ['queued', 'waiting', 'extracting', 'transcribing', 'exporting', 'rendering'].includes(
            job.status
          )
          return (
            <div
              key={job.job_id}
              className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-1.5 space-y-1"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  {job.status === 'completed' ? (
                    <CheckCircle2 className="w-3 h-3 text-accent shrink-0" />
                  ) : job.status === 'error' ? (
                    <AlertCircle className="w-3 h-3 text-danger shrink-0" />
                  ) : running ? (
                    <Loader2 className="w-3 h-3 text-info animate-spin shrink-0" />
                  ) : (
                    <XCircle className="w-3 h-3 text-ink-muted shrink-0" />
                  )}
                  <span className="font-medium text-ink truncate">{job.title}</span>
                  {job.detail && (
                    <span className="text-[10px] text-ink-muted truncate hidden sm:inline">
                      · {job.detail}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {job.srt_file && (
                    <Badge tone="accent" mono size="xxs">
                      SRT
                    </Badge>
                  )}
                  {job.mov_file && (
                    <Badge tone="purple" mono size="xxs">
                      ALPHA .MOV
                    </Badge>
                  )}
                  {job.draft_path && job.status === 'completed' && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => onLoadDraft?.(job.draft_path)}
                      className="text-[10px]"
                    >
                      Edit
                    </Button>
                  )}
                  {running && (
                    <>
                      <span className="text-[10px] font-mono text-info">
                        {Math.round(Number(job.percent || 0))}%
                      </span>
                      <IconButton
                        variant="ghost"
                        size="xs"
                        onClick={() => onCancelJob?.(job.job_id)}
                        title="Cancel job"
                        className="hover:text-danger"
                      >
                        <XCircle className="w-3 h-3" />
                      </IconButton>
                    </>
                  )}
                </div>
              </div>
              {running && <ProgressBar value={job.percent} tone="info" height="h-1" />}
              {job.error && <p className="text-[10px] text-danger break-words">{job.error}</p>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
