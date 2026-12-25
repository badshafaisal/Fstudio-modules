import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Pencil,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { API_URL, Badge, IconButton, Input } from '@fstudio/sdk'
import ProofUploadSlot from './ProofUploadSlot.jsx'
import {
  STATUS_META,
  buildCreditText,
  buildDisputeText,
  buildWaybackSaveUrl,
  isDirectImageLink,
  normalizeWebUrl,
} from './licenseConstants.js'

export default function LicenseGridRow({
  row,
  highlighted,
  onSavePatch,
  onResolveUrl,
  onUploadProof,
  onRenameAsset,
  onOpenLightbox,
  onRequestRemove,
  onNotify,
}) {
  const [videoTime, setVideoTime] = useState(row.video_time || '')
  const [sourceUrl, setSourceUrl] = useState(row.source_page_url || '')
  const [origSource, setOrigSource] = useState(row.original_source || '')
  const [licenseType, setLicenseType] = useState(row.license_type || '')
  const [dlDate, setDlDate] = useState(row.download_date || '')

  const [renaming, setRenaming] = useState(false)
  const [renameVal, setRenameVal] = useState(row.file_name || '')
  const [resolving, setResolving] = useState(false)
  const [savingCell, setSavingCell] = useState(false)

  useEffect(() => {
    setVideoTime(row.video_time || '')
    setSourceUrl(row.source_page_url || '')
    setOrigSource(row.original_source || '')
    setLicenseType(row.license_type || '')
    setDlDate(row.download_date || '')
    setRenameVal(row.file_name || '')
  }, [row])

  const commitField = async (field, val, current) => {
    const cleanVal = field === 'source_page_url' ? normalizeWebUrl(val) : val
    if (String(cleanVal || '').trim() === String(current || '').trim()) return
    if (field === 'source_page_url' && cleanVal !== val) setSourceUrl(cleanVal)
    setSavingCell(true)
    try {
      await onSavePatch(row.id, { [field]: cleanVal })
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setSavingCell(false)
    }
  }

  const handleAutoFillRow = async () => {
    const raw = normalizeWebUrl(sourceUrl)
    if (!raw) return
    setSourceUrl(raw)
    setResolving(true)
    try {
      const meta = await onResolveUrl(raw)
      const patch = { source_page_url: meta.source_page_url || raw }
      if (meta.original_source) patch.original_source = meta.original_source
      if (meta.license_type) {
        patch.license_type = meta.license_type
        if (meta.license_status) patch.license_status = meta.license_status
      }
      if (meta.author) patch.author = meta.author
      if (meta.attribution_text) patch.attribution_text = meta.attribution_text
      await onSavePatch(row.id, patch)
      onNotify?.(meta.warning || 'Saved URL & auto-filled metadata', meta.warning ? 'info' : 'success')
    } catch (err) {
      // Never drop the user's website link even if auto-fill cannot inspect the site
      try {
        await onSavePatch(row.id, { source_page_url: raw })
        onNotify?.(`Saved website URL (${err.message})`, 'warning')
      } catch (saveErr) {
        onNotify?.(saveErr.message, 'error')
      }
    } finally {
      setResolving(false)
    }
  }

  const commitRename = async () => {
    const next = renameVal.trim()
    setRenaming(false)
    if (!next || next === row.file_name) {
      setRenameVal(row.file_name)
      return
    }
    try {
      await onRenameAsset(row.id, next)
    } catch (err) {
      setRenameVal(row.file_name)
      onNotify?.(err.message, 'error')
    }
  }

  const copyText = async (txt, label) => {
    try {
      await navigator.clipboard.writeText(txt)
      onNotify?.(label, 'success')
    } catch {
      onNotify?.('Clipboard blocked — open Preview to copy', 'error')
    }
  }

  const thumbUrl = `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.rel_path)}`
  const proofUrl = row.proof_rel_path
    ? `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.proof_rel_path)}`
    : ''
  const st = STATUS_META[row.license_status] || STATUS_META.unverified
  const directWarn = isDirectImageLink(sourceUrl)
  const waybackUrl = buildWaybackSaveUrl(sourceUrl)
  const isRisky = row.license_status === 'risky'

  return (
    <tr
      className={`border-b border-line-subtle text-[11px] align-top transition-colors ${
        isRisky
          ? 'bg-danger-soft/35'
          : highlighted
          ? 'bg-accent-soft/60'
          : row.file_missing
          ? 'bg-warning-soft/40'
          : 'hover:bg-elevated/60'
      }`}
    >
      {/* 1. File Name + Thumb */}
      <td className="p-2 min-w-[195px] max-w-[230px]">
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={() => onOpenLightbox(row)}
            className="w-10 h-10 rounded-[var(--radius-xs)] border border-line bg-stage overflow-hidden shrink-0 cursor-pointer flex items-center justify-center"
            title="Preview image & proof"
          >
            {!row.file_missing && row.media_kind === 'image' ? (
              <img src={thumbUrl} alt={row.file_name} loading="lazy" className="w-full h-full object-cover" />
            ) : (
              <span className="text-[9px] font-mono text-ink-muted">{row.file_missing ? 'GONE' : 'VID'}</span>
            )}
          </button>

          <div className="min-w-0 flex-1 space-y-1">
            {renaming ? (
              <Input
                autoFocus
                size="xs"
                mono
                fullWidth
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename()
                  if (e.key === 'Escape') {
                    setRenameVal(row.file_name)
                    setRenaming(false)
                  }
                }}
              />
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                <span className="font-mono font-medium text-ink truncate" title={row.rel_path}>
                  {row.file_name}
                </span>
                {!row.file_missing && (
                  <button
                    type="button"
                    onClick={() => setRenaming(true)}
                    className="text-ink-muted hover:text-ink cursor-pointer shrink-0"
                    title="Rename file on disk & sync CSV"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1">
              {row.file_missing ? (
                <Badge tone="warning" size="xxs">File Removed</Badge>
              ) : row.in_licensed_folder ? (
                <Badge tone="accent" size="xxs">Licensed</Badge>
              ) : (
                <Badge tone="neutral" size="xxs">Media</Badge>
              )}
              {savingCell && <span className="text-[9px] text-ink-muted">saving…</span>}
            </div>
          </div>
        </div>
      </td>

      {/* 2. Video Time */}
      <td className="p-2 w-[118px]">
        <Input
          size="xs"
          mono
          fullWidth
          value={videoTime}
          onChange={(e) => setVideoTime(e.target.value)}
          onBlur={() => commitField('video_time', videoTime, row.video_time)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="00:05 - 00:08"
        />
      </td>

      {/* 3. Source Page URL */}
      <td className="p-2 min-w-[220px]">
        <div className="flex items-center gap-1">
          <Input
            size="xs"
            mono
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            onBlur={() => commitField('source_page_url', sourceUrl, row.source_page_url)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            placeholder="Paste ANY website URL..."
            className={`flex-1 min-w-0 ${directWarn ? 'border-warning' : ''}`}
          />
          <IconButton
            size="xs"
            variant="secondary"
            icon={Sparkles}
            label="Auto-fill Source & License from URL"
            disabled={!sourceUrl.trim() || resolving}
            onClick={handleAutoFillRow}
          />
          {normalizeWebUrl(sourceUrl).startsWith('http') && (
            <IconButton
              size="xs"
              variant="subtle"
              icon={ExternalLink}
              href={normalizeWebUrl(sourceUrl)}
              label="Open Source Page"
            />
          )}
          {waybackUrl && (
            <IconButton
              size="xs"
              variant="subtle"
              icon={Globe}
              href={waybackUrl}
              label="Save page permanently on Wayback Machine"
            />
          )}
        </div>
        {directWarn && (
          <div className="text-[9.5px] text-warning mt-1">Direct image link — replace with Page URL</div>
        )}
      </td>

      {/* 4. Original Source / ID */}
      <td className="p-2 min-w-[165px]">
        <Input
          size="xs"
          fullWidth
          value={origSource}
          onChange={(e) => setOrigSource(e.target.value)}
          onBlur={() => commitField('original_source', origSource, row.original_source)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="Library of Congress / ID"
        />
      </td>

      {/* 5. License Type + Author/Edits summary */}
      <td className="p-2 min-w-[175px] space-y-1">
        <Input
          size="xs"
          fullWidth
          list="fstudio-license-presets"
          value={licenseType}
          onChange={(e) => setLicenseType(e.target.value)}
          onBlur={() => commitField('license_type', licenseType, row.license_type)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="Public Domain / CC0..."
        />
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone={st.tone} size="xxs">
            {st.label}
          </Badge>
          {row.author && (
            <span className="text-[9.5px] text-ink-muted truncate max-w-[120px]" title={`Author: ${row.author}`}>
              by {row.author}
            </span>
          )}
        </div>
        {row.changes_made && (
          <div className="text-[9px] text-ink-muted truncate max-w-[165px]" title={`Changes: ${row.changes_made}`}>
            Edits: {row.changes_made}
          </div>
        )}
      </td>

      {/* 6. Download Date */}
      <td className="p-2 w-[108px]">
        <Input
          size="xs"
          mono
          fullWidth
          value={dlDate}
          onChange={(e) => setDlDate(e.target.value)}
          onBlur={() => commitField('download_date', dlDate, row.download_date)}
          placeholder="YYYY-MM-DD"
        />
      </td>

      {/* 7. Proof Screenshot */}
      <td className="p-2 w-[134px]">
        <ProofUploadSlot
          variant="compact"
          proofUrl={proofUrl}
          proofFileName={row.proof_file}
          onUploadProof={(file) => onUploadProof(row.id, file)}
          onOpenPreview={() => onOpenLightbox(row)}
        />
      </td>

      {/* 8. Quick Dispute / Credit / Remove */}
      <td className="p-2 w-[96px]">
        <div className="flex items-center justify-end gap-1">
          <IconButton
            size="xs"
            variant="subtle"
            icon={Copy}
            label="Copy 3-line YouTube Dispute Text"
            onClick={() => copyText(buildDisputeText(row), 'Copied YouTube Dispute text!')}
          />
          {(row.license_status === 'attribution' || isRisky) && (
            <IconButton
              size="xs"
              variant="subtle"
              icon={Check}
              label="Copy Attribution Credit"
              onClick={() => copyText(buildCreditText(row), 'Copied Attribution credit!')}
            />
          )}
          <IconButton
            size="xs"
            variant="ghost"
            icon={Trash2}
            label="Remove row from copyright log"
            onClick={() => onRequestRemove(row)}
          />
        </div>
      </td>
    </tr>
  )
}
