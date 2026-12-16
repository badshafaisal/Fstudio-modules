import {
  AlertCircle,
  Eye,
  FilePenLine,
  FileText,
  Film,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  MoveRight,
  Pencil,
  Wand2,
} from 'lucide-react'
import { rawFileUrl } from '@fstudio/sdk'

const TOOL_META = {
  list_project_tree: { icon: FolderOpen, tone: 'studio-badge-neutral' },
  read_text_file: { icon: FileText, tone: 'studio-badge-info' },
  write_text_file: { icon: FilePenLine, tone: 'studio-badge-accent' },
  create_folder: { icon: FolderPlus, tone: 'studio-badge-accent' },
  rename_item: { icon: Pencil, tone: 'studio-badge-warning' },
  move_item: { icon: MoveRight, tone: 'studio-badge-warning' },
  analyze_image: { icon: Eye, tone: 'studio-badge-purple' },
  analyze_video: { icon: Film, tone: 'studio-badge-purple' },
  generate_image: { icon: Wand2, tone: 'studio-badge-accent' },
}

export default function ToolActionBadge({ action, onOpenPath }) {
  const isError = action.status === 'error'
  const meta = TOOL_META[action.tool] || { icon: FileText, tone: 'studio-badge-neutral' }
  const Icon = isError ? AlertCircle : meta.icon
  const clickable = Boolean(!isError && action.path && action.kind !== 'folder' && onOpenPath)
  const isGeneratedImage =
    !isError && action.tool === 'generate_image' && action.kind === 'image' && action.path

  return (
    <div className={isGeneratedImage ? 'w-full space-y-1.5' : 'inline-flex'}>
      <button
        type="button"
        disabled={!clickable}
        onClick={() => clickable && onOpenPath(action)}
        title={action.path || action.summary}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] border text-[10px] font-medium max-w-full transition-opacity ${
          isError ? 'studio-badge-danger' : meta.tone
        } ${clickable ? 'cursor-pointer hover:opacity-90' : 'cursor-default'}`}
      >
        <Icon className="w-3 h-3 shrink-0" />
        <span className="truncate">{action.summary}</span>
      </button>

      {isGeneratedImage && (
        <button
          type="button"
          onClick={() => onOpenPath && onOpenPath(action)}
          title={`Click to preview ${action.path}`}
          className="block w-full max-w-[260px] rounded-[var(--radius-sm)] border border-line-subtle bg-stage overflow-hidden cursor-pointer group"
        >
          <img
            src={rawFileUrl(action.path)}
            alt={action.summary}
            loading="lazy"
            className="w-full h-auto max-h-44 object-cover block studio-thumb-zoom"
          />
          <div className="px-2 py-1 bg-surface border-t border-line-subtle flex items-center gap-1.5 text-[10px] text-ink-2">
            <ImageIcon className="w-3 h-3 text-purple shrink-0" />
            <span className="truncate">{action.path.split('/').pop()}</span>
          </div>
        </button>
      )}
    </div>
  )
}
