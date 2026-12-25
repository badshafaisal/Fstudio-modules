import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Pencil,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  API_URL,
  Alert,
  Badge,
  Button,
  ChipGroup,
  FormField,
  IconButton,
  Input,
  Panel,
} from '@fstudio/sdk'
import ProofUploadSlot from './ProofUploadSlot.jsx'
import {
  CHANGE_CHIPS,
  STATUS_META,
  buildCreditText,
  buildDisputeText,
  buildWaybackSaveUrl,
  isDirectImageLink,
  normalizeWebUrl,
} from './licenseConstants.js'

export default function CsvVisualCard({
  row,
  idx,
  draft,
  isDirty,
  isHighlighted,
  isDupUrl,
  resolving,
  renaming,
  renameVal,
  timeInputRef,
  onSetField,
  onSaveRow,
  onAutoFill,
  onStartRename,
  onChangeRename,
  onCommitRename,
  onCancelRename,
  onEnterNextTime,
  onUploadProof,
  onOpenLightbox,
  onRequestRemove,
  onCopyText,
}) {
  const thumbUrl = `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.rel_path)}`
  const proofUrl = row.proof_rel_path
    ? `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.proof_rel_path)}`
    : ''
  const st = STATUS_META[row.license_status] || STATUS_META.unverified
  const directWarn = isDirectImageLink(draft.source_page_url)
  const waybackUrl = buildWaybackSaveUrl(draft.source_page_url)
  const isRisky = row.license_status === 'risky'
  const needsAttribution = row.license_status === 'attribution' || isRisky

  const handlePickChangeChip = (chip) => {
    const cur = (draft.changes_made || '').trim()
    const next =
      chip === 'No changes'
        ? chip
        : cur && cur !== 'No changes' && !cur.toLowerCase().includes(chip.toLowerCase())
        ? `${cur}, ${chip}`
        : chip
    onSetField(row.id, 'changes_made', next)
  }

  const surfaceCls = isRisky
    ? '!border-danger/60 !bg-danger-soft/30'
    : isHighlighted
    ? '!border-accent !bg-accent-soft/40'
    : isDirty
    ? '!border-warning-border'
    : ''

  return (
    <Panel as="article" className={`p-3 ${surfaceCls}`}>
      <div className="grid grid-cols-1 md:grid-cols-[152px_minmax(0,1fr)] gap-3 items-start">
        {/* Left Reference Rail: Image Preview + Proof Slot */}
        <div className="grid grid-cols-2 md:grid-cols-1 gap-2 items-stretch">
          <button
            type="button"
            onClick={() => onOpenLightbox(row)}
            className="w-full h-[100px] rounded-[var(--radius-sm)] border border-line bg-stage overflow-hidden cursor-pointer flex items-center justify-center"
            title="Click to inspect full image & proof"
          >
            {!row.file_missing && row.media_kind === 'image' ? (
              <img src={thumbUrl} alt={row.file_name} loading="lazy" className="w-full h-full object-contain" />
            ) : (
              <span className="text-[10px] font-mono text-warning">
                {row.file_missing ? 'FILE REMOVED' : 'VIDEO'}
              </span>
            )}
          </button>

          <ProofUploadSlot
            variant="card"
            proofUrl={proofUrl}
            proofFileName={row.proof_file}
            onUploadProof={(file) => onUploadProof(row.id, file)}
            onOpenPreview={() => onOpenLightbox(row)}
          />
        </div>

        {/* Right Form Column: Header + Strictly Aligned 12-Col Grid Rows */}
        <div className="min-w-0 space-y-2.5">
          {/* Card Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line-subtle">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <Badge tone="neutral" size="xxs" mono>
                #{idx + 1}
              </Badge>
              {renaming ? (
                <Input
                  autoFocus
                  size="xs"
                  mono
                  value={renameVal}
                  onChange={(e) => onChangeRename(e.target.value)}
                  onBlur={() => onCommitRename(row)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onCommitRename(row)
                    if (e.key === 'Escape') onCancelRename()
                  }}
                  className="w-56"
                />
              ) : (
                <>
                  <span className="text-xs font-mono font-semibold text-ink truncate max-w-[260px]" title={row.rel_path}>
                    {row.file_name}
                  </span>
                  {!row.file_missing && (
                    <IconButton
                      size="xs"
                      variant="ghost"
                      icon={Pencil}
                      label="Rename file on disk & sync CSV"
                      onClick={() => onStartRename(row)}
                    />
                  )}
                </>
              )}
              <Badge tone={st.tone} size="xxs">
                {st.label}
              </Badge>
              {isDupUrl && (
                <Badge tone="warning" size="xxs">
                  Duplicate URL
                </Badge>
              )}
              {row.file_missing && (
                <Badge tone="warning" size="xxs">
                  File Removed · Proof Kept
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isDirty && (
                <Button size="xs" variant="primary" icon={Check} onClick={() => onSaveRow(row.id)}>
                  Save Row
                </Button>
              )}
              {waybackUrl && (
                <IconButton
                  size="xs"
                  variant="subtle"
                  icon={Globe}
                  href={waybackUrl}
                  label="Archive Source Page on Wayback Machine"
                />
              )}
              <Button
                size="xs"
                variant="secondary"
                icon={Copy}
                onClick={() => onCopyText(buildDisputeText({ ...row, ...draft }), 'Copied YouTube Dispute text!')}
              >
                Dispute
              </Button>
              {needsAttribution && (
                <Button
                  size="xs"
                  variant="subtle"
                  onClick={() => onCopyText(buildCreditText({ ...row, ...draft }), 'Copied Attribution credit!')}
                >
                  Credit
                </Button>
              )}
              <IconButton
                size="xs"
                variant="ghost"
                icon={Trash2}
                label="Remove row from log"
                onClick={() => onRequestRemove(row)}
              />
            </div>
          </div>

          {/* Grid Row 1: Video Time · License Type · Download Date */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
            <FormField
              label="Video Time"
              icon={Clock}
              tone="accent"
              hint="Enter → next"
              className="sm:col-span-4"
            >
              <Input
                ref={timeInputRef}
                size="xs"
                mono
                value={draft.video_time}
                onChange={(e) => onSetField(row.id, 'video_time', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    onEnterNextTime(idx)
                  }
                }}
                placeholder="00:05 - 00:08"
                className="border-accent-border"
              />
            </FormField>

            <FormField label="License Type" className="sm:col-span-5">
              <Input
                size="xs"
                list="fstudio-license-presets"
                value={draft.license_type}
                onChange={(e) => onSetField(row.id, 'license_type', e.target.value)}
                placeholder="Public Domain (Pre-1931)"
              />
            </FormField>

            <FormField label="Download Date" className="sm:col-span-3">
              <Input
                size="xs"
                mono
                value={draft.download_date}
                onChange={(e) => onSetField(row.id, 'download_date', e.target.value)}
                placeholder="YYYY-MM-DD"
              />
            </FormField>
          </div>

          {/* Grid Row 2: Source Page URL · Original Source / Archive ID */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
            <FormField
              label="Source Page URL"
              hint="Any website URL · Enter to save"
              className="sm:col-span-7"
            >
              <Input
                size="xs"
                mono
                value={draft.source_page_url}
                onChange={(e) => onSetField(row.id, 'source_page_url', e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    onSaveRow(row.id)
                  }
                }}
                placeholder="Paste ANY website URL (news, archive, blog, Wikimedia, LOC…)"
                className={`flex-1 min-w-0 ${directWarn ? 'border-warning' : ''}`}
              />
              <IconButton
                size="xs"
                variant="secondary"
                icon={Sparkles}
                label="Auto-Fill metadata & save URL"
                disabled={!draft.source_page_url.trim() || resolving}
                onClick={() => onAutoFill(row)}
              />
              {normalizeWebUrl(draft.source_page_url).startsWith('http') && (
                <IconButton
                  size="xs"
                  variant="subtle"
                  icon={ExternalLink}
                  href={normalizeWebUrl(draft.source_page_url)}
                  label="Open Source Page"
                />
              )}
            </FormField>

            <FormField label="Original Source / Archive ID" className="sm:col-span-5">
              <Input
                size="xs"
                value={draft.original_source}
                onChange={(e) => onSetField(row.id, 'original_source', e.target.value)}
                placeholder="Library of Congress (hec.36880)"
              />
            </FormField>
          </div>

          {/* Grid Row 3: Author / Creator · Changes Made (Quick Chips in Footer -> Zero Drift!) */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
            <FormField
              label="Author / Creator"
              tone={needsAttribution ? 'warning' : 'default'}
              hint={needsAttribution ? 'Required for CC BY' : 'Optional'}
              className="sm:col-span-5"
            >
              <Input
                size="xs"
                value={draft.author}
                onChange={(e) => onSetField(row.id, 'author', e.target.value)}
                placeholder="Photographer / Artist / Archive Agency"
              />
            </FormField>

            <FormField
              label="Changes Made"
              tone={needsAttribution ? 'warning' : 'default'}
              hint="Attribution note"
              className="sm:col-span-7"
              footer={
                <ChipGroup
                  size="xxs"
                  prefix="+"
                  items={CHANGE_CHIPS}
                  onPick={handlePickChangeChip}
                  className="pt-0.5"
                />
              }
            >
              <Input
                size="xs"
                value={draft.changes_made}
                onChange={(e) => onSetField(row.id, 'changes_made', e.target.value)}
                placeholder="e.g. Cropped, color graded, subtle zoom"
              />
            </FormField>
          </div>

          {isRisky && (
            <Alert tone="error" compact>
              <AlertTriangle className="w-3 h-3 inline mr-1" />
              <strong>Risky / Avoid License:</strong> ShareAlike (CC BY-SA), NonCommercial (NC), NoDerivatives (ND), or Restricted media may trigger YouTube copyright issues.
            </Alert>
          )}

          {directWarn && (
            <Alert tone="warning" compact>
              Direct image link detected — replace with the webpage URL where the license is displayed (or click Auto-Fill if Wikimedia).
            </Alert>
          )}
        </div>
      </div>
    </Panel>
  )
}
