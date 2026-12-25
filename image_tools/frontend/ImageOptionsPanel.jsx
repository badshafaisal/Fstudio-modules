import { ArrowLeftRight, Trash2 } from 'lucide-react'
import { Alert, Button, Checkbox, FormField, Input, Panel, Select } from '@fstudio/sdk'
import { BG_SWATCHES, OUTPUT_FORMATS } from './imageToolsUtils.js'

export default function ImageOptionsPanel({
  isBatch,
  source,
  batchCount,
  meta,
  folders,
  outputFormat,
  setOutputFormat,
  quality,
  setQuality,
  losslessWebp,
  setLosslessWebp,
  targetKb,
  setTargetKb,
  resizeMode,
  setResizeMode,
  maxWidth,
  setMaxWidth,
  maxHeight,
  setMaxHeight,
  bgColor,
  setBgColor,
  stripMetadata,
  setStripMetadata,
  targetFolder,
  setTargetFolder,
  sourceAction,
  setSourceAction,
  confirmDelete,
  setConfirmDelete,
  submitting,
  onRun,
}) {
  const fmtMeta = OUTPUT_FORMATS.find((f) => f.id === outputFormat) || OUTPUT_FORMATS[0]
  const showQuality = fmtMeta.lossy && !(outputFormat === 'webp' && losslessWebp)
  const showBgColor = !fmtMeta.alpha && (isBatch || meta?.has_alpha || outputFormat === 'jpg' || outputFormat === 'bmp')

  return (
    <Panel className="lg:col-span-7 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-line-subtle">
        <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
          <ArrowLeftRight className="w-3.5 h-3.5 text-accent" />
          2. Target Format &amp; Quality
        </span>
        <span className="text-[10.5px] text-ink-muted">{fmtMeta.hint}</span>
      </div>

      {/* Format Grid */}
      <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
        {OUTPUT_FORMATS.map((f) => {
          const active = outputFormat === f.id
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setOutputFormat(f.id)}
              className={`py-1.5 px-2 rounded-[var(--radius-xs)] border text-xs font-mono font-semibold uppercase cursor-pointer transition-colors ${
                active
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-input text-ink-2 hover:text-ink hover:border-line-strong'
              }`}
            >
              {f.id}
            </button>
          )
        })}
      </div>

      {/* Quality / Target KB / Lossless / Alpha Background */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        {showQuality && (
          <>
            <FormField label={`Quality (${quality}%)`} className="sm:col-span-5">
              <input
                type="range"
                min={15}
                max={100}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
            </FormField>
            <FormField label="Target Max KB" hint="Optional" className="sm:col-span-4">
              <Input
                size="xs"
                mono
                type="number"
                min={10}
                max={50000}
                value={targetKb}
                onChange={(e) => setTargetKb(e.target.value)}
                placeholder="Auto"
              />
            </FormField>
          </>
        )}

        {outputFormat === 'webp' && (
          <div className="sm:col-span-3 pb-1">
            <Checkbox
              label="Lossless WebP"
              checked={losslessWebp}
              onChange={(e) => setLosslessWebp(e.target.checked)}
            />
          </div>
        )}

        {showBgColor && (
          <FormField label="Alpha Background" hint="For JPG/BMP" className="sm:col-span-6">
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={bgColor}
                onChange={(e) => setBgColor(e.target.value)}
                className="w-7 h-6 rounded-[var(--radius-xs)] border border-line bg-input cursor-pointer"
              />
              {BG_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  onClick={() => setBgColor(s.hex)}
                  className={`px-2 py-0.5 text-[10px] rounded-[var(--radius-xs)] border cursor-pointer ${
                    bgColor.toLowerCase() === s.hex ? 'border-accent text-accent bg-accent-soft' : 'border-line text-ink-2 bg-input'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </FormField>
        )}
      </div>

      {/* Resize Row */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <FormField label="Resize" className="sm:col-span-4">
          <Select size="xs" fullWidth value={resizeMode} onChange={(e) => setResizeMode(e.target.value)}>
            <option value="none">Keep Original Size</option>
            <option value="max_width">Max Width (Proportional)</option>
            <option value="max_height">Max Height (Proportional)</option>
            <option value="fit_box">Fit Inside Box (W × H)</option>
          </Select>
        </FormField>
        {(resizeMode === 'max_width' || resizeMode === 'fit_box') && (
          <FormField label="Max Width (px)" className="sm:col-span-3">
            <Input size="xs" mono type="number" min={16} max={16000} value={maxWidth} onChange={(e) => setMaxWidth(e.target.value)} />
          </FormField>
        )}
        {(resizeMode === 'max_height' || resizeMode === 'fit_box') && (
          <FormField label="Max Height (px)" className="sm:col-span-3">
            <Input size="xs" mono type="number" min={16} max={16000} value={maxHeight} onChange={(e) => setMaxHeight(e.target.value)} />
          </FormField>
        )}
        <div className="sm:col-span-5 pb-1">
          <Checkbox
            label="Strip EXIF / camera metadata"
            checked={stripMetadata}
            onChange={(e) => setStripMetadata(e.target.checked)}
          />
        </div>
      </div>

      {/* Output Folder & Original File Action */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1 border-t border-line-subtle">
        <FormField label="Save Output To" className="sm:col-span-6">
          <Select size="xs" fullWidth value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)}>
            <option value="">Same folder as source (Recommended)</option>
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="After Verified Conversion" className="sm:col-span-6">
          <Select
            size="xs"
            fullWidth
            value={sourceAction}
            onChange={(e) => {
              setSourceAction(e.target.value)
              setConfirmDelete(false)
            }}
          >
            <option value="keep">Keep Original (Safe default)</option>
            <option value="trash">Move Original to Trash (Save space)</option>
            <option value="delete">Delete Original Permanently</option>
          </Select>
        </FormField>
      </div>

      {sourceAction === 'delete' && (
        <Alert tone="warning" compact>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5">
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              Original image(s) will be permanently deleted AFTER the new file is verified.
            </span>
            <Checkbox
              label="Yes, permanently delete original"
              checked={confirmDelete}
              onChange={(e) => setConfirmDelete(e.target.checked)}
            />
          </div>
        </Alert>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          size="sm"
          variant="primary"
          icon={ArrowLeftRight}
          loading={submitting}
          disabled={submitting || (!isBatch && !source) || (isBatch && batchCount === 0)}
          onClick={onRun}
        >
          {isBatch
            ? `Convert ${batchCount} Image${batchCount === 1 ? '' : 's'} → .${outputFormat.toUpperCase()}`
            : `Convert to .${outputFormat.toUpperCase()}`}
        </Button>
      </div>
    </Panel>
  )
}
