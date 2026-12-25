import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, FileSpreadsheet, Save } from 'lucide-react'
import { Badge, Button, EmptyState, Panel } from '@fstudio/sdk'
import CsvVisualCard from './CsvVisualCard.jsx'
import { normalizeWebUrl } from './licenseConstants.js'

function toDraft(row) {
  return {
    video_time: row.video_time || '',
    source_page_url: row.source_page_url || '',
    original_source: row.original_source || '',
    license_type: row.license_type || '',
    download_date: row.download_date || '',
    author: row.author || '',
    changes_made: row.changes_made || '',
  }
}

export default function CsvVisualEditor({
  rows,
  highlightedIds,
  onBulkUpdate,
  onSaveSingle,
  onResolveUrl,
  onUploadProof,
  onRenameAsset,
  onOpenLightbox,
  onRequestRemove,
  onFetchCsvPreview,
  onSwitchToAllImages,
  onNotify,
}) {
  const [drafts, setDrafts] = useState({})
  const [dirtyIds, setDirtyIds] = useState(() => new Set())
  const [savingAll, setSavingAll] = useState(false)
  const [resolvingId, setResolvingId] = useState('')
  const [renamingId, setRenamingId] = useState('')
  const [renameVal, setRenameVal] = useState('')
  const [showRawCsv, setShowRawCsv] = useState(false)
  const [rawCsvText, setRawCsvText] = useState('')

  const timeInputRefs = useRef({})

  useEffect(() => {
    setDrafts((prev) => {
      const next = {}
      for (const r of rows) {
        if (dirtyIds.has(r.id) && prev[r.id]) next[r.id] = prev[r.id]
        else next[r.id] = toDraft(r)
      }
      return next
    })
  }, [rows, dirtyIds])

  const setField = (rowId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [rowId]: { ...(prev[rowId] || {}), [field]: value },
    }))
    setDirtyIds((prev) => new Set(prev).add(rowId))
  }

  const handleSaveAll = async () => {
    const ids = Array.from(dirtyIds).filter((id) => drafts[id])
    if (ids.length === 0) return
    setSavingAll(true)
    try {
      const updates = ids.map((id) => ({ id, ...drafts[id] }))
      await onBulkUpdate(updates)
      setDirtyIds(new Set())
      if (showRawCsv) setRawCsvText(await onFetchCsvPreview())
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setSavingAll(false)
    }
  }

  const handleSaveRow = async (rowId) => {
    const d = drafts[rowId]
    if (!d) return
    const normalized = {
      ...d,
      source_page_url: normalizeWebUrl(d.source_page_url),
    }
    try {
      await onSaveSingle(rowId, normalized)
      setDirtyIds((prev) => {
        const next = new Set(prev)
        next.delete(rowId)
        return next
      })
      onNotify?.('Row saved & copyright_log.csv updated', 'success')
      if (showRawCsv) setRawCsvText(await onFetchCsvPreview())
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  const handleAutoFill = async (row) => {
    const rawUrl = (drafts[row.id]?.source_page_url || '').trim()
    if (!rawUrl) return
    const url = normalizeWebUrl(rawUrl)
    setResolvingId(row.id)
    const patch = { ...(drafts[row.id] || toDraft(row)), source_page_url: url }
    try {
      const meta = await onResolveUrl(url)
      if (meta.source_page_url) patch.source_page_url = meta.source_page_url
      if (meta.original_source) patch.original_source = meta.original_source
      if (meta.license_type) patch.license_type = meta.license_type
      if (meta.author) patch.author = meta.author
      if (meta.download_date && !patch.download_date) patch.download_date = meta.download_date
      setDrafts((prev) => ({ ...prev, [row.id]: patch }))
      // Auto-save immediately so pasted website URLs & resolved metadata persist to DB & CSV right away
      await onSaveSingle(row.id, patch)
      setDirtyIds((prev) => {
        const next = new Set(prev)
        next.delete(row.id)
        return next
      })
      if (showRawCsv) setRawCsvText(await onFetchCsvPreview())
      onNotify?.(meta.warning || 'Saved URL & auto-filled metadata to CSV ✓', meta.warning ? 'info' : 'success')
    } catch (err) {
      // Even if metadata inspection fails, still save the user's pasted website link cleanly
      try {
        setDrafts((prev) => ({ ...prev, [row.id]: patch }))
        await onSaveSingle(row.id, patch)
        setDirtyIds((prev) => {
          const next = new Set(prev)
          next.delete(row.id)
          return next
        })
        onNotify?.(`Saved website URL (auto-fill unavailable: ${err.message})`, 'warning')
      } catch (saveErr) {
        onNotify?.(saveErr.message, 'error')
      }
    } finally {
      setResolvingId('')
    }
  }

  const commitRename = async (row) => {
    const next = renameVal.trim()
    setRenamingId('')
    if (!next || next === row.file_name) return
    try {
      await onRenameAsset(row.id, next)
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  const toggleCsvPreview = async () => {
    const next = !showRawCsv
    setShowRawCsv(next)
    if (next) {
      try {
        setRawCsvText(await onFetchCsvPreview())
      } catch {
        setRawCsvText('')
      }
    }
  }

  const copyText = async (txt, msg) => {
    try {
      await navigator.clipboard.writeText(txt)
      onNotify?.(msg, 'success')
    } catch {
      onNotify?.('Clipboard blocked — open Preview to copy', 'error')
    }
  }

  const handleEnterNextTime = (idx) => {
    const nextRow = rows[idx + 1]
    if (nextRow && timeInputRefs.current[nextRow.id]) {
      timeInputRefs.current[nextRow.id].focus()
      timeInputRefs.current[nextRow.id].select()
    }
  }

  const dirtyCount = dirtyIds.size

  const urlCounts = useMemo(() => {
    const map = new Map()
    for (const r of rows) {
      const u = String(drafts[r.id]?.source_page_url ?? r.source_page_url ?? '').trim().replace(/\/+$/, '').toLowerCase()
      if (u.startsWith('http')) map.set(u, (map.get(u) || 0) + 1)
    }
    return map
  }, [drafts, rows])

  return (
    <div className="space-y-2.5">
      <Panel className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
          <FileSpreadsheet className="w-4 h-4 text-accent shrink-0" />
          <span className="font-semibold text-ink">Visual CSV &amp; Timestamp Editor</span>
          {dirtyCount > 0 ? (
            <Badge tone="warning" size="sm">
              {dirtyCount} unsaved edit{dirtyCount === 1 ? '' : 's'}
            </Badge>
          ) : (
            <Badge tone="accent" size="sm">
              copyright_log.csv Synced ✓
            </Badge>
          )}
          <span className="text-[10.5px] text-ink-muted hidden md:inline">
            Press <kbd className="font-mono px-1 rounded-[var(--radius-xs)] bg-input border border-line-subtle">Enter</kbd> in Video Time to jump next
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button size="xs" variant="subtle" onClick={toggleCsvPreview}>
            {showRawCsv ? 'Hide Raw CSV' : 'Preview Raw CSV'}
          </Button>
          <Button
            size="xs"
            variant="primary"
            icon={Save}
            loading={savingAll}
            disabled={savingAll || dirtyCount === 0}
            onClick={handleSaveAll}
          >
            {dirtyCount > 0 ? `Save ${dirtyCount} to CSV` : 'Saved'}
          </Button>
        </div>
      </Panel>

      {showRawCsv && (
        <Panel className="p-2.5 bg-input space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-ink-2">
            <span className="font-mono">Licensed_Assets/license_proof/copyright_log.csv</span>
            <Button size="xs" variant="subtle" icon={Copy} onClick={() => copyText(rawCsvText, 'Copied raw CSV!')}>
              Copy CSV
            </Button>
          </div>
          <pre className="text-[10.5px] font-mono text-ink-2 overflow-x-auto max-h-44 whitespace-pre select-all">
            {rawCsvText || '(Empty CSV)'}
          </pre>
        </Panel>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title="No licensed images logged in this view yet."
          description="Drop images into Box 2 (Licensed / Public Domain) from Chrome Companion or the Add & Table tab, or scan all project images."
          action={
            onSwitchToAllImages ? (
              <Button size="xs" variant="secondary" onClick={onSwitchToAllImages}>
                Show All Project Images
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="space-y-2.5">
          {rows.map((row, idx) => {
            const d = drafts[row.id] || toDraft(row)
            const normU = String(d.source_page_url || '').trim().replace(/\/+$/, '').toLowerCase()
            const isDupUrl = normU.startsWith('http') && (urlCounts.get(normU) || 0) > 1
            return (
              <CsvVisualCard
                key={row.id}
                row={row}
                idx={idx}
                draft={d}
                isDirty={dirtyIds.has(row.id)}
                isHighlighted={highlightedIds.has(row.id)}
                isDupUrl={isDupUrl}
                resolving={resolvingId === row.id}
                renaming={renamingId === row.id}
                renameVal={renameVal}
                timeInputRef={(el) => {
                  timeInputRefs.current[row.id] = el
                }}
                onSetField={setField}
                onSaveRow={handleSaveRow}
                onAutoFill={handleAutoFill}
                onStartRename={(r) => {
                  setRenamingId(r.id)
                  setRenameVal(r.file_name)
                }}
                onChangeRename={setRenameVal}
                onCommitRename={commitRename}
                onCancelRename={() => setRenamingId('')}
                onEnterNextTime={handleEnterNextTime}
                onUploadProof={onUploadProof}
                onOpenLightbox={onOpenLightbox}
                onRequestRemove={onRequestRemove}
                onCopyText={copyText}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
