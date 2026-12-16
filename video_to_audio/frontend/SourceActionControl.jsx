import { AlertTriangle, ShieldCheck, Trash2 } from 'lucide-react'
import { Select } from '@fstudio/sdk'

/**
 * Original-file action control.
 * IMPORTANT: Intentionally NOT persisted in localStorage — always resets to 'keep' on page load
 * to prevent accidental irreversible deletion of HDR/10-bit or multi-track originals.
 */
export default function SourceActionControl({
  sourceAction,
  onChangeAction,
  confirmDelete,
  onChangeConfirm,
  replaceInPlace = false,
  onChangeReplace = null,
  showReplaceOption = true,
}) {
  return (
    <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-input px-2.5 py-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] text-ink-2">
          {sourceAction === 'delete' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-danger shrink-0" />
          ) : sourceAction === 'trash' ? (
            <Trash2 className="w-3.5 h-3.5 text-warning shrink-0" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0" />
          )}
          <span className="font-medium text-ink">After verified success:</span>
        </div>

        <Select
          size="xs"
          value={sourceAction}
          onChange={(e) => {
            onChangeAction(e.target.value)
            if (e.target.value !== 'delete') onChangeConfirm(false)
          }}
          className="min-w-[190px]"
          aria-label="Original file action after success"
        >
          <option value="keep">Keep original (safe default)</option>
          <option value="trash">Move original to Trash</option>
          <option value="delete">Delete original permanently</option>
        </Select>
      </div>

      {sourceAction === 'trash' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
          <span>
            Moves original to OS Trash (or <code className="font-mono">.fstudio_trash/</code>) only after ffprobe verifies duration &amp; audio tracks.
          </span>
          {showReplaceOption && onChangeReplace && (
            <label className="inline-flex items-center gap-1 text-ink-2 cursor-pointer select-none shrink-0">
              <input
                type="checkbox"
                checked={replaceInPlace}
                onChange={(e) => onChangeReplace(e.target.checked)}
                className="accent-current cursor-pointer"
              />
              <span>Reuse original filename</span>
            </label>
          )}
        </div>
      )}

      {sourceAction === 'delete' && (
        <div className="space-y-1.5 pt-0.5">
          <div className="text-[10px] text-danger">
            Permanent deletion frees disk space immediately and cannot be undone (only runs after exit 0 + ffprobe verification).
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[10px] text-ink cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmDelete}
                onChange={(e) => onChangeConfirm(e.target.checked)}
                className="accent-current cursor-pointer"
              />
              <span>I confirm: permanently delete the original after verification</span>
            </label>
            {showReplaceOption && onChangeReplace && (
              <label className="inline-flex items-center gap-1 text-[10px] text-ink-2 cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={replaceInPlace}
                  onChange={(e) => onChangeReplace(e.target.checked)}
                  className="accent-current cursor-pointer"
                />
                <span>Reuse original filename</span>
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
