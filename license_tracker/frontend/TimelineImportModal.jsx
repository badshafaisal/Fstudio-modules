import { useRef, useState } from 'react'
import { Check, Clock, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Alert, Badge, Button, Checkbox, DropZone, Modal, Panel } from '@fstudio/sdk'

export default function TimelineImportModal({ open, onClose, onImportTimeline }) {
  const fileRef = useRef(null)
  const [file, setFile] = useState(null)
  const [dragActive, setDragActive] = useState(false)
  const [subtractHour, setSubtractHour] = useState(true)
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')

  const runPreview = async (pickedFile, subHour) => {
    if (!pickedFile) return
    setLoading(true)
    setError('')
    try {
      const res = await onImportTimeline(pickedFile, {
        subtractOffsetSec: subHour ? 3600 : 0,
        apply: false,
      })
      setPreview(res)
    } catch (err) {
      setError(err.message)
      setPreview(null)
    } finally {
      setLoading(false)
    }
  }

  const handleFilePick = async (picked) => {
    if (!picked) return
    setFile(picked)
    setLoading(true)
    setError('')
    try {
      // First pass lets backend auto-detect DaVinci's 01:00:00:00 timeline start offset
      const res = await onImportTimeline(picked, { subtractOffsetSec: null, apply: false })
      setSubtractHour(Boolean(res?.detected_offset_sec >= 3600))
      setPreview(res)
    } catch (err) {
      setError(err.message)
      setPreview(null)
    } finally {
      setLoading(false)
    }
  }

  const handleToggleOffset = async (checked) => {
    setSubtractHour(checked)
    if (file) await runPreview(file, checked)
  }

  const handleApply = async () => {
    if (!file || !preview?.matches?.length) return
    setApplying(true)
    setError('')
    try {
      await onImportTimeline(file, {
        subtractOffsetSec: subtractHour ? 3600 : 0,
        apply: true,
      })
      handleClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setApplying(false)
    }
  }

  const handleClose = () => {
    setFile(null)
    setPreview(null)
    setError('')
    onClose?.()
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Auto-Fill Video Time from DaVinci Resolve"
      subtitle="· Edit Index (.csv) or Timeline (.edl)"
      icon={Clock}
      maxWidth="max-w-2xl"
    >
      <div className="p-4 space-y-3 overflow-y-auto max-h-[82vh]">
        <Alert tone="info" compact>
          In DaVinci Resolve: open <strong>Edit Page → Index → ⋯ → Export Edit Index (.csv)</strong> (or right-click timeline → <strong>Timelines → Export → Edit Index</strong>), then drop that file below.
        </Alert>

        <DropZone
          active={dragActive}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragActive(true)
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragActive(false)
            if (e.dataTransfer.files?.[0]) handleFilePick(e.dataTransfer.files[0])
          }}
          className="p-5 text-center cursor-pointer border-accent-border hover:bg-elevated"
        >
          <UploadCloud className="w-6 h-6 text-accent mx-auto mb-1.5" />
          <div className="text-xs font-semibold text-ink">
            {file ? file.name : 'Drop DaVinci Edit Index (.csv / .edl) or Click to Browse'}
          </div>
          <div className="text-[10.5px] text-ink-muted mt-0.5">
            Automatically matches image filenames, skips audio tracks, and merges repeat clips.
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.edl,.tsv,.txt"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.[0]) handleFilePick(e.target.files[0])
              e.target.value = ''
            }}
          />
        </DropZone>

        {error && <Alert tone="error" compact>{error}</Alert>}

        {loading && (
          <div className="text-xs text-ink-muted text-center py-3">Parsing timeline events…</div>
        )}

        {preview && !loading && (
          <div className="space-y-2.5">
            <Panel className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-accent" />
                <Badge tone="accent" size="xs">
                  Matched {preview.matches.length} image{preview.matches.length === 1 ? '' : 's'}
                </Badge>
                <Badge tone="neutral" size="xs">
                  {preview.event_count} video event{preview.event_count === 1 ? '' : 's'}
                </Badge>
              </div>
              <Checkbox
                label="Subtract 01:00:00:00 DaVinci start offset"
                checked={subtractHour}
                onChange={(e) => handleToggleOffset(e.target.checked)}
              />
            </Panel>

            {preview.matches.length > 0 ? (
              <div className="rounded-[var(--radius-sm)] border border-line bg-panel overflow-hidden max-h-60 overflow-y-auto">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="bg-elevated border-b border-line text-[10px] text-ink-2">
                      <th className="p-2">Image File</th>
                      <th className="p-2">Previous Time</th>
                      <th className="p-2">New Auto Video Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.matches.map((m) => (
                      <tr key={m.row_id} className="border-b border-line-subtle">
                        <td className="p-2 font-mono text-ink">{m.file_name}</td>
                        <td className="p-2 font-mono text-ink-muted">{m.old_video_time || '—'}</td>
                        <td className="p-2 font-mono font-semibold text-accent">
                          {m.new_video_time}
                          {m.clip_count > 1 && (
                            <span className="ml-1.5 text-[9.5px] text-ink-muted">({m.clip_count}×)</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Alert tone="warning" compact>
                No timeline clips matched your logged License Tracker filenames. Make sure your DaVinci clips use the same filenames as in License Tracker.
              </Alert>
            )}

            {preview.unmatched_clips?.length > 0 && (
              <details className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-1.5 text-[10.5px] text-ink-muted">
                <summary className="cursor-pointer font-medium text-ink-2">
                  Unmatched timeline clips ({preview.unmatched_clips.length})
                </summary>
                <div className="mt-1 font-mono flex flex-wrap gap-1">
                  {preview.unmatched_clips.slice(0, 20).map((c) => (
                    <Badge key={c} tone="neutral" size="xxs">{c}</Badge>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-line-subtle">
          <Button size="sm" variant="subtle" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={Check}
            loading={applying}
            disabled={applying || !preview?.matches?.length}
            onClick={handleApply}
          >
            Apply {preview?.matches?.length || 0} Timestamps &amp; Sync CSV
          </Button>
        </div>
      </div>
    </Modal>
  )
}
