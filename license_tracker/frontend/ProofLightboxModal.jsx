import { Copy, ExternalLink, Globe, ShieldCheck } from 'lucide-react'
import { API_URL, Badge, Button, IconButton, Modal, Panel } from '@fstudio/sdk'
import { STATUS_META, buildDisputeText, buildWaybackSaveUrl } from './licenseConstants.js'

export default function ProofLightboxModal({ row, onClose, onNotify }) {
  if (!row) return null
  const imgUrl = `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.rel_path)}`
  const proofUrl = row.proof_rel_path
    ? `${API_URL}/api/projects/raw?path=${encodeURIComponent(row.proof_rel_path)}`
    : ''
  const st = STATUS_META[row.license_status] || STATUS_META.unverified
  const disputeText = buildDisputeText(row)
  const waybackUrl = buildWaybackSaveUrl(row.source_page_url)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(disputeText)
      onNotify?.('Copied YouTube Dispute text!', 'success')
    } catch {
      onNotify?.('Select and copy manually', 'error')
    }
  }

  return (
    <Modal
      open={Boolean(row)}
      onClose={onClose}
      title={row.file_name}
      subtitle={row.video_time ? `· Video Time ${row.video_time}` : '· Media & License Proof'}
      icon={ShieldCheck}
      maxWidth="max-w-4xl"
    >
      <div className="p-4 space-y-3 overflow-y-auto max-h-[82vh]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={st.tone} size="sm">{st.label}</Badge>
            {row.license_type && <Badge tone="neutral" size="sm">{row.license_type}</Badge>}
            {row.download_date && <Badge tone="neutral" size="sm">{row.download_date}</Badge>}
          </div>
          <div className="flex items-center gap-1.5">
            {waybackUrl && (
              <IconButton
                size="xs"
                variant="subtle"
                icon={Globe}
                href={waybackUrl}
                label="Save Source Page to Wayback Machine"
              />
            )}
            {row.source_page_url && (
              <IconButton
                size="xs"
                variant="secondary"
                icon={ExternalLink}
                href={row.source_page_url}
                label="Open Source Page"
              />
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-[var(--radius-sm)] border border-line bg-stage p-2 flex flex-col items-center justify-center min-h-[240px]">
            <span className="text-[10px] font-mono mb-1.5" style={{ color: 'var(--stage-ink-muted)' }}>
              Media File ({row.file_name})
            </span>
            {!row.file_missing ? (
              <img src={imgUrl} alt={row.file_name} className="max-h-[320px] object-contain rounded-[var(--radius-xs)]" />
            ) : (
              <p className="text-xs text-warning">Original media file was removed from disk (proof preserved).</p>
            )}
          </div>

          <div className="rounded-[var(--radius-sm)] border border-line bg-stage p-2 flex flex-col items-center justify-center min-h-[240px]">
            <span className="text-[10px] font-mono mb-1.5" style={{ color: 'var(--stage-ink-muted)' }}>
              Proof Screenshot ({row.proof_file || 'Not attached yet'})
            </span>
            {proofUrl ? (
              <img src={proofUrl} alt={row.proof_file} className="max-h-[320px] object-contain rounded-[var(--radius-xs)]" />
            ) : (
              <p className="text-xs text-ink-muted">No proof screenshot uploaded yet. Paste one with Ctrl+V in the table.</p>
            )}
          </div>
        </div>

        <Panel className="bg-input p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-ink">Ready-to-Paste YouTube Content ID Dispute Text</span>
            <Button size="xs" variant="primary" icon={Copy} onClick={handleCopy}>
              Copy Dispute
            </Button>
          </div>
          <pre className="text-[11px] font-mono text-ink-2 whitespace-pre-wrap select-all">{disputeText}</pre>
        </Panel>
      </div>
    </Modal>
  )
}
