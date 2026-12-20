import {
  BookOpen,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Globe,
  MessageSquare,
  Play,
  Star,
  Trash2,
} from 'lucide-react'
import { Badge, Card, IconButton } from '@fstudio/sdk'
import { CATEGORY_META, STAGE_META, formatSeconds } from './researchConstants.js'

function CategoryIcon({ category, className = 'w-4 h-4' }) {
  if (category === 'youtube') return <Play className={className} />
  if (category === 'wikipedia') return <BookOpen className={className} />
  if (category === 'ai_chat') return <MessageSquare className={className} />
  if (category === 'archives') return <FileText className={className} />
  return <Globe className={className} />
}

export default function ResearchCard({
  item,
  layout = 'grid',
  hasDownloader = false,
  onOpenPlayer,
  onTogglePin,
  onCycleStage,
  onDownload,
  onRequestDelete,
}) {
  const cat = CATEGORY_META[item.source_category] || CATEGORY_META.website
  const stage = STAGE_META[item.stage] || STAGE_META.inbox
  const canEmbed = Boolean(item.embed_url)
  const isShort = item.media_subtype === 'short'
  const canDownload = hasDownloader && (item.source_category === 'youtube' || item.source_category === 'social')
  const tsCount = Array.isArray(item.timestamp_notes) ? item.timestamp_notes.length : 0

  if (layout === 'list') {
    return (
      <Card className="p-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-[120px_minmax(0,1fr)_auto] gap-3 items-center">
          <button
            type="button"
            onClick={() => onOpenPlayer(item)}
            className="relative w-full h-[68px] rounded-[var(--radius-xs)] border border-line bg-stage overflow-hidden cursor-pointer flex items-center justify-center group"
            title={canEmbed ? 'Play inside Fstudio' : 'Inspect notes & summary'}
          >
            {item.thumbnail_url ? (
              <img
                src={item.thumbnail_url}
                alt={item.title}
                loading="lazy"
                className="w-full h-full object-cover studio-thumb-zoom"
              />
            ) : (
              <CategoryIcon category={item.source_category} className="w-5 h-5 text-ink-muted" />
            )}
            {canEmbed && (
              <span className="absolute inset-0 flex items-center justify-center bg-canvas/30 group-hover:bg-canvas/10 transition-colors">
                <span className="w-7 h-7 rounded-full studio-overlay-pill flex items-center justify-center">
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                </span>
              </span>
            )}
          </button>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={cat.tone} size="xxs">{cat.label}</Badge>
              {isShort && <Badge tone="danger" size="xxs">9:16 Short</Badge>}
              <button type="button" onClick={() => onCycleStage(item)} className="cursor-pointer" title="Click to advance workflow stage">
                <Badge tone={stage.tone} size="xxs">{stage.label}</Badge>
              </button>
              {item.start_sec > 0 && (
                <Badge tone="neutral" size="xxs" mono>
                  @{formatSeconds(item.start_sec)}
                </Badge>
              )}
              {tsCount > 0 && (
                <Badge tone="accent" size="xxs">
                  {tsCount} clip note{tsCount === 1 ? '' : 's'}
                </Badge>
              )}
            </div>
            <button
              type="button"
              onClick={() => onOpenPlayer(item)}
              className="block text-left text-xs font-semibold text-ink hover:text-accent truncate w-full cursor-pointer"
              title={item.title}
            >
              {item.title || item.domain || item.url}
            </button>
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink-muted">
              <span className="truncate">{item.author || item.domain}</span>
              {item.notes && <span className="truncate text-ink-2">· {item.notes}</span>}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <IconButton
              size="xs"
              variant={item.pinned ? 'warning' : 'ghost'}
              icon={Star}
              label={item.pinned ? 'Unpin' : 'Pin to top'}
              onClick={() => onTogglePin(item)}
            />
            {canDownload && (
              <IconButton
                size="xs"
                variant="subtle"
                icon={Download}
                label="Queue video in URL Downloader"
                onClick={() => onDownload(item)}
              />
            )}
            <IconButton size="xs" variant="subtle" icon={ExternalLink} href={item.url} label="Open in browser" />
            <IconButton size="xs" variant="ghost" icon={Trash2} label="Delete" onClick={() => onRequestDelete(item)} />
          </div>
        </div>
      </Card>
    )
  }

  return (
    <Card className="overflow-hidden flex flex-col">
      {/* Thumbnail / Lite-Embed Stage */}
      <button
        type="button"
        onClick={() => onOpenPlayer(item)}
        className="relative w-full aspect-video bg-stage border-b border-line-subtle overflow-hidden cursor-pointer flex items-center justify-center group"
        title={canEmbed ? 'Play inside Fstudio' : 'Inspect notes & preview'}
      >
        {item.thumbnail_url ? (
          <img
            src={item.thumbnail_url}
            alt={item.title}
            loading="lazy"
            className={`w-full h-full studio-thumb-zoom ${isShort ? 'object-contain' : 'object-cover'}`}
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-ink-muted">
            <CategoryIcon category={item.source_category} className="w-7 h-7" />
            <span className="text-[10px] font-mono">{item.domain}</span>
          </div>
        )}

        <div className="absolute top-2 left-2 flex items-center gap-1">
          <Badge tone={cat.tone} size="xxs">{cat.label}</Badge>
          {isShort && <Badge tone="danger" size="xxs">SHORT</Badge>}
        </div>

        {item.start_sec > 0 && (
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-[var(--radius-xs)] studio-overlay-pill text-[10px] font-mono inline-flex items-center gap-1">
            <Clock className="w-2.5 h-2.5" />
            {formatSeconds(item.start_sec)}
          </span>
        )}

        {canEmbed && (
          <span className="absolute inset-0 flex items-center justify-center bg-canvas/20 group-hover:bg-canvas/5 transition-colors">
            <span className="w-10 h-10 rounded-full studio-overlay-pill flex items-center justify-center shadow-md">
              <Play className="w-4 h-4 fill-current ml-0.5" />
            </span>
          </span>
        )}
      </button>

      {/* Card Body */}
      <div className="p-2.5 flex-1 flex flex-col justify-between gap-2 min-w-0">
        <div className="space-y-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onOpenPlayer(item)}
            className="block text-left text-xs font-semibold text-ink hover:text-accent line-clamp-2 leading-snug cursor-pointer w-full"
            title={item.title}
          >
            {item.title || item.domain || item.url}
          </button>

          <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-ink-muted">
            <span className="truncate">{item.author || item.domain}</span>
            <button
              type="button"
              onClick={() => onCycleStage(item)}
              className="cursor-pointer shrink-0"
              title="Click to cycle stage: Inbox → Shortlisted → Used → Archived"
            >
              <Badge tone={stage.tone} size="xxs">{stage.label}</Badge>
            </button>
          </div>

          {(item.notes || item.summary) && (
            <p className="text-[11px] text-ink-2 line-clamp-2 leading-snug">
              {item.notes || item.summary}
            </p>
          )}

          {(item.tags?.length > 0 || tsCount > 0) && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {tsCount > 0 && (
                <Badge tone="accent" size="xxs">
                  {tsCount} clip note{tsCount === 1 ? '' : 's'}
                </Badge>
              )}
              {(item.tags || []).slice(0, 3).map((tag) => (
                <Badge key={tag} tone="neutral" size="xxs">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>

        {/* Footer Actions Bar */}
        <div className="flex items-center justify-between gap-1 pt-2 border-t border-line-subtle">
          <button
            type="button"
            onClick={() => onOpenPlayer(item)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline cursor-pointer"
          >
            <Play className="w-3 h-3" />
            <span>{canEmbed ? 'Watch & Notes' : 'Open & Notes'}</span>
          </button>

          <div className="flex items-center gap-1">
            <IconButton
              size="xs"
              variant={item.pinned ? 'warning' : 'ghost'}
              icon={Star}
              label={item.pinned ? 'Unpin' : 'Pin to top'}
              onClick={() => onTogglePin(item)}
            />
            {canDownload && (
              <IconButton
                size="xs"
                variant="subtle"
                icon={Download}
                label="Queue video in URL Downloader"
                onClick={() => onDownload(item)}
              />
            )}
            <IconButton size="xs" variant="subtle" icon={ExternalLink} href={item.url} label="Open in browser" />
            <IconButton size="xs" variant="ghost" icon={Trash2} label="Delete" onClick={() => onRequestDelete(item)} />
          </div>
        </div>
      </div>
    </Card>
  )
}
