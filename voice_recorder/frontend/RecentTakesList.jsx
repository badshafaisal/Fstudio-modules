import { CheckCircle2, FolderOpen } from 'lucide-react'
import { API_URL, Badge } from '@fstudio/sdk'
import { formatBytes, formatTime } from './recorderConstants.js'

export default function RecentTakesList({ takes }) {
  if (!takes || takes.length === 0) return null
  return (
    <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <FolderOpen className="w-3.5 h-3.5 text-accent" />
          Recent Saved Takes ({takes.length})
        </span>
      </div>
      <div className="space-y-1.5">
        {takes.map((item) => (
          <div
            key={item.path}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-1.5 text-[11px]"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-accent shrink-0" />
              <span className="font-mono text-ink truncate" title={item.path}>
                {item.name}
              </span>
              <Badge tone="neutral" size="xxs">
                {item.format_label}
              </Badge>
              <Badge tone="info" size="xxs">
                {item.dsp_applied.join(' · ')}
              </Badge>
              <span className="text-[10px] text-ink-muted">
                {formatTime(item.duration)} · {formatBytes(item.size)}
              </span>
            </div>
            <audio
              controls
              preload="none"
              src={`${API_URL}/api/projects/raw?path=${encodeURIComponent(item.path)}`}
              className="h-7 max-w-[220px]"
            />
          </div>
        ))}
      </div>
    </div>
  )
}
