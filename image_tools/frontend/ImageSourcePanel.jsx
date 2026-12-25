import { FolderOpen, Loader2, UploadCloud, X } from 'lucide-react'
import { API_URL, Badge, Checkbox, DropZone, FormField, IconButton, Panel, Select } from '@fstudio/sdk'
import { formatBytesDec, getFileExt } from './imageToolsUtils.js'

export default function ImageSourcePanel({
  isBatch,
  dragActive,
  setDragActive,
  source,
  setSource,
  meta,
  probing,
  projectImages,
  webpImages,
  folders,
  batchFolder,
  setBatchFolder,
  batchSelected,
  setBatchSelected,
  batchCount,
  onlyWebp,
  setOnlyWebp,
  onDrop,
  onClearError,
}) {
  const previewUrl = source?.path ? `${API_URL}/api/projects/raw?path=${encodeURIComponent(source.path)}` : ''

  return (
    <Panel className="lg:col-span-5 p-3 space-y-2.5">
      {!isBatch ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">1. Source Image</span>
            {source && (
              <IconButton
                size="xs"
                variant="ghost"
                icon={X}
                label="Clear selected image"
                onClick={() => setSource(null)}
              />
            )}
          </div>

          <DropZone
            active={dragActive}
            onDragOver={(e) => {
              e.preventDefault()
              setDragActive(true)
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDrop}
            className="p-3 min-h-[156px] flex flex-col items-center justify-center text-center gap-2"
          >
            {source ? (
              <>
                <img
                  src={previewUrl}
                  alt={source.name}
                  className="max-h-32 max-w-full rounded-[var(--radius-xs)] border border-line-subtle object-contain bg-stage"
                />
                <div className="text-xs font-mono font-medium text-ink truncate max-w-full" title={source.path}>
                  {source.name}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-1">
                  {probing ? (
                    <Badge tone="neutral" size="xxs">
                      <Loader2 className="w-2.5 h-2.5 animate-spin inline mr-1" />
                      Inspecting…
                    </Badge>
                  ) : meta ? (
                    <>
                      <Badge tone="accent" mono size="xxs">{meta.format}</Badge>
                      <Badge tone="neutral" mono size="xxs">{meta.width}×{meta.height}</Badge>
                      <Badge tone="neutral" mono size="xxs">{formatBytesDec(meta.size_bytes)}</Badge>
                      {meta.has_alpha && <Badge tone="info" size="xxs">Alpha</Badge>}
                    </>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <UploadCloud className="w-6 h-6 text-ink-muted" />
                <div className="text-xs font-medium text-ink">Drop an image from Media Bin</div>
                <div className="text-[10.5px] text-ink-muted">
                  Supports WebP, PNG, JPG, TIFF, BMP, GIF, ICO, AVIF
                </div>
              </>
            )}
          </DropZone>

          <FormField label="Or pick from active project">
            <Select
              size="xs"
              fullWidth
              value={source?.path || ''}
              onChange={(e) => {
                const found = projectImages.find((im) => im.path === e.target.value)
                setSource(found || null)
                onClearError?.()
              }}
            >
              <option value="">Select an image ({projectImages.length})…</option>
              {projectImages.map((im) => (
                <option key={im.path} value={im.path}>
                  {im.name} ({getFileExt(im.name).replace('.', '').toUpperCase() || 'IMG'})
                </option>
              ))}
            </Select>
          </FormField>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-accent" />
              1. Batch / Folder Source
            </span>
            <Badge tone="accent" mono size="xxs">
              {batchCount} image{batchCount === 1 ? '' : 's'}
            </Badge>
          </div>

          <FormField label="Convert entire folder">
            <Select
              size="xs"
              fullWidth
              value={batchFolder}
              onChange={(e) => {
                setBatchFolder(e.target.value)
                if (e.target.value) setBatchSelected([])
              }}
            >
              <option value="">Pick custom images below…</option>
              {folders.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.label}
                </option>
              ))}
            </Select>
          </FormField>

          <Checkbox
            label={`Only .webp files (${webpImages.length} in project)`}
            checked={onlyWebp}
            onChange={(e) => setOnlyWebp(e.target.checked)}
          />

          {!batchFolder && (
            <div className="space-y-1 max-h-[190px] studio-scroll border border-line-subtle rounded-[var(--radius-xs)] p-2 bg-input">
              {projectImages.length === 0 ? (
                <div className="text-[11px] text-ink-muted py-4 text-center">No images in project yet.</div>
              ) : (
                projectImages
                  .filter((im) => (!onlyWebp ? true : getFileExt(im.name) === '.webp'))
                  .map((im) => {
                    const checked = batchSelected.includes(im.path)
                    return (
                      <label
                        key={im.path}
                        className="flex items-center gap-2 text-[11px] text-ink py-0.5 cursor-pointer hover:text-accent"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setBatchSelected((prev) =>
                              checked ? prev.filter((x) => x !== im.path) : [...prev, im.path]
                            )
                          }
                        />
                        <span className="truncate flex-1 font-mono">{im.name}</span>
                        <Badge tone="neutral" mono size="xxs">
                          {getFileExt(im.name).replace('.', '').toUpperCase()}
                        </Badge>
                      </label>
                    )
                  })
              )}
            </div>
          )}

          <div className="text-[10px] text-ink-muted">
            Protected copyright proofs (<code className="font-mono">license_proof/</code>) are automatically excluded from batch sweeps.
          </div>
        </>
      )}
    </Panel>
  )
}
