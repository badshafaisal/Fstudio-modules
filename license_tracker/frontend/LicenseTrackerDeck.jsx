import { useMemo, useState } from 'react'
import {
  Archive,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Table2,
  Trash2,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ChipGroup,
  ConfirmDialog,
  IconButton,
  Panel,
  PillTabs,
  SearchInput,
  Select,
  ToolDeckShell,
} from '@fstudio/sdk'
import CsvVisualEditor from './CsvVisualEditor.jsx'
import DualUploadZone from './DualUploadZone.jsx'
import LicenseGridRow from './LicenseGridRow.jsx'
import ProofLightboxModal from './ProofLightboxModal.jsx'
import TimelineImportModal from './TimelineImportModal.jsx'
import {
  LICENSE_PRESETS,
  SCOPE_OPTIONS,
  buildAllYouTubeCredits,
  parseSingleTimestamp,
  rowMatchesTimestamp,
} from './licenseConstants.js'
import { useLicenseTracker } from './useLicenseTracker.js'

const VIEW_TABS = [
  { id: 'csv_editor', label: 'Visual CSV Editor', icon: FileSpreadsheet },
  { id: 'table_upload', label: 'Add & Table View', icon: Table2 },
]

export default function LicenseTrackerDeck({
  currentProject,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const [viewMode, setViewMode] = useState('csv_editor')
  const [scope, setScope] = useState('licensed_only')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [claimTime, setClaimTime] = useState('')
  const [includeZipImages, setIncludeZipImages] = useState(false)
  const [exportingZip, setExportingZip] = useState(false)
  const [lightboxRow, setLightboxRow] = useState(null)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState(null)
  const [confirmCleanMissing, setConfirmCleanMissing] = useState(false)

  const lt = useLicenseTracker({
    currentProject,
    scope,
    onRefreshProjects,
    onNotify,
  })

  const claimSec = useMemo(() => parseSingleTimestamp(claimTime), [claimTime])

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lt.rows.filter((r) => {
      if (filter === 'risky' && (r.license_status !== 'risky' || r.file_missing)) return false
      if (filter === 'missing_time' && (r.video_time || r.file_missing)) return false
      if (filter === 'missing_proof' && (r.proof_file || r.file_missing)) return false
      if (filter === 'unverified' && r.license_status !== 'unverified') return false
      if (filter === 'safe_pd' && r.license_status !== 'safe_pd') return false
      if (filter === 'attribution' && r.license_status !== 'attribution') return false
      if (filter === 'file_missing' && !r.file_missing) return false
      if (claimSec !== null && !rowMatchesTimestamp(r, claimSec)) return false
      if (q) {
        const hay = `${r.file_name} ${r.original_source} ${r.license_type} ${r.source_page_url} ${r.video_time} ${r.author}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [claimSec, filter, lt.rows, search])

  const missingIds = useMemo(
    () => lt.rows.filter((r) => r.file_missing).map((r) => r.id),
    [lt.rows]
  )

  const highlightedIds = useMemo(
    () => new Set(claimSec !== null ? visibleRows.filter((r) => rowMatchesTimestamp(r, claimSec)).map((r) => r.id) : []),
    [claimSec, visibleRows]
  )

  const missingTimeCount = useMemo(
    () => lt.rows.filter((r) => !r.video_time && !r.file_missing).length,
    [lt.rows]
  )

  const filterChips = useMemo(
    () => [
      { id: 'all', label: 'All', count: lt.stats.total },
      { id: 'risky', label: 'Risky / Avoid', count: lt.stats.risky || 0, tone: 'danger' },
      { id: 'missing_time', label: 'No Timestamp', count: missingTimeCount },
      { id: 'missing_proof', label: 'Missing Proof', count: lt.stats.missing_proof },
      { id: 'unverified', label: 'Unverified', count: lt.stats.unverified },
      { id: 'safe_pd', label: 'Safe PD/CC0', count: lt.stats.safe_pd },
      { id: 'attribution', label: 'Attribution', count: lt.stats.attribution },
      { id: 'file_missing', label: 'Removed Files', count: lt.stats.file_missing },
    ],
    [lt.stats, missingTimeCount]
  )

  const handleExportZip = async () => {
    setExportingZip(true)
    try {
      await lt.exportFile('package', includeZipImages)
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setExportingZip(false)
    }
  }

  const handleCopyAllCredits = async () => {
    const res = buildAllYouTubeCredits(lt.rows)
    if (res.count === 0) {
      onNotify?.('No Attribution / CC BY rows found in this project.', 'info')
      return
    }
    try {
      await navigator.clipboard.writeText(res.text)
      onNotify?.(
        res.riskyCount > 0
          ? `Copied ${res.count} YouTube credits (note: ${res.riskyCount} Risky/CC BY-SA row included!)`
          : `Copied all ${res.count} YouTube Description credits!`,
        res.riskyCount > 0 ? 'warning' : 'success'
      )
    } catch {
      onNotify?.('Clipboard blocked — copy from Export Package DISPUTE_TEMPLATES.txt', 'error')
    }
  }

  return (
    <>
      <ToolDeckShell
        title="License Tracker"
        subtitle="· Proof Vault · Visual CSV · DaVinci Auto-Time"
        icon={FileText}
        iconClassName="text-accent"
        onClose={onClose}
        headerExtra={
          <div className="flex flex-wrap items-center gap-1.5">
            <PillTabs segmented options={VIEW_TABS} value={viewMode} onChange={setViewMode} />
            <Select size="xs" value={scope} onChange={(e) => setScope(e.target.value)}>
              {SCOPE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
            <IconButton size="xs" variant="subtle" icon={RefreshCw} label="Rescan folder & sync CSV" onClick={lt.loadRows} />
            <Button
              size="xs"
              variant="secondary"
              icon={Clock}
              onClick={() => setTimelineOpen(true)}
              title="Auto-fill Video Time from DaVinci Resolve Edit Index (.csv / .edl)"
            >
              Import Timeline
            </Button>
            <Button
              size="xs"
              variant="secondary"
              icon={Copy}
              onClick={handleCopyAllCredits}
              title="Copy ready-to-paste YouTube Description credits for all Attribution images"
            >
              Copy All Credits
            </Button>
            <Button size="xs" variant="secondary" icon={FileSpreadsheet} onClick={() => lt.exportFile('xlsx')}>
              Excel
            </Button>
            <Button size="xs" variant="secondary" icon={Download} onClick={() => lt.exportFile('csv')}>
              CSV
            </Button>
            <Button
              size="xs"
              variant="primary"
              icon={Archive}
              loading={exportingZip}
              onClick={handleExportZip}
              title="Export complete copyright package (.xlsx + .csv + .json + proofs + dispute text) and save to 06_Exports/"
            >
              Export ZIP
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          {lt.error && <Alert tone="error" compact>{lt.error}</Alert>}
          {lt.backupNotice && <Alert tone="warning" compact>{lt.backupNotice}</Alert>}
          {lt.stats.risky > 0 && (
            <Alert tone="error" compact>
              <strong>{lt.stats.risky} Risky / Avoid file{lt.stats.risky === 1 ? '' : 's'} detected</strong> (e.g. CC BY-SA, NonCommercial, or Restricted). Review before exporting your video!
            </Alert>
          )}

          {/* 1. Dual Drop Boxes (shown on Add & Table View tab) */}
          {viewMode === 'table_upload' && (
            <DualUploadZone
              disabled={!currentProject}
              onUploadNormal={lt.uploadNormalAssets}
              onCaptureLicensed={lt.captureLicensed}
              onResolveUrl={lt.resolveUrl}
              onCheckDuplicateUrl={lt.checkDuplicateUrl}
            />
          )}

          {/* 2. Unified Filter & Lookup Toolbar (Grid-Aligned Controls) */}
          <Panel className="p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ChipGroup items={filterChips} value={filter} onChange={setFilter} />

              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  size="xs"
                  icon={Clock}
                  iconClassName="text-accent"
                  mono
                  value={claimTime}
                  onChange={(e) => setClaimTime(e.target.value)}
                  placeholder="Claim 00:27"
                  className="w-36"
                  title="Type YouTube Content ID claim timestamp (e.g. 00:27) to find the exact image"
                />
                <SearchInput
                  size="xs"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search file, source, author..."
                  className="w-48"
                />
                <Checkbox
                  label="ZIP + Images"
                  checked={includeZipImages}
                  onChange={(e) => setIncludeZipImages(e.target.checked)}
                  title="Include actual image files inside Export Package (.zip)"
                />
                {missingIds.length > 0 && (
                  <Button
                    size="xs"
                    variant="subtle"
                    icon={Trash2}
                    onClick={() => setConfirmCleanMissing(true)}
                  >
                    Clean {missingIds.length} Removed
                  </Button>
                )}
              </div>
            </div>
          </Panel>

          {/* 3. Main View: Visual CSV & Timestamp Editor OR Compact Table */}
          {viewMode === 'csv_editor' ? (
            <CsvVisualEditor
              rows={visibleRows}
              highlightedIds={highlightedIds}
              onBulkUpdate={lt.bulkUpdateRows}
              onSaveSingle={lt.updateRow}
              onResolveUrl={lt.resolveUrl}
              onUploadProof={lt.uploadProof}
              onRenameAsset={lt.renameAsset}
              onOpenLightbox={setLightboxRow}
              onRequestRemove={setRemoveTarget}
              onFetchCsvPreview={lt.fetchCsvPreview}
              onSwitchToAllImages={scope === 'licensed_only' ? () => setScope('licensed_and_images') : null}
              onNotify={onNotify}
            />
          ) : (
            <Panel className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-elevated text-[10px] font-semibold text-ink-2 uppercase tracking-wide">
                    <th className="p-2">File Name</th>
                    <th className="p-2">Video Time</th>
                    <th className="p-2">Source Page URL</th>
                    <th className="p-2">Original Source / ID</th>
                    <th className="p-2">License &amp; Author</th>
                    <th className="p-2">Date</th>
                    <th className="p-2">Proof (Ctrl+V)</th>
                    <th className="p-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {lt.loading && visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-xs text-ink-muted">
                        Scanning project media &amp; syncing live CSV backup…
                      </td>
                    </tr>
                  ) : visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-xs text-ink-muted">
                        No matching rows. Drop an image into Box 2 above (or use Chrome Companion) to log your first asset.
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((row) => (
                      <LicenseGridRow
                        key={row.id}
                        row={row}
                        highlighted={claimSec !== null && rowMatchesTimestamp(row, claimSec)}
                        onSavePatch={lt.updateRow}
                        onResolveUrl={lt.resolveUrl}
                        onUploadProof={lt.uploadProof}
                        onRenameAsset={lt.renameAsset}
                        onOpenLightbox={setLightboxRow}
                        onRequestRemove={setRemoveTarget}
                        onNotify={onNotify}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </Panel>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted px-0.5">
            <span>
              Hard backup auto-saved on every edit to{' '}
              <code className="font-mono text-ink-2">Licensed_Assets/license_proof/copyright_log.csv</code> &amp;{' '}
              <code className="font-mono text-ink-2">.json</code> (survives DB delete).
            </span>
            <Badge tone="neutral" size="xxs">
              Tip: Click any Proof box &amp; press Ctrl+V to paste a screenshot
            </Badge>
          </div>
        </div>

        <datalist id="fstudio-license-presets">
          {LICENSE_PRESETS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </ToolDeckShell>

      <ProofLightboxModal
        row={lightboxRow}
        onClose={() => setLightboxRow(null)}
        onNotify={onNotify}
      />

      <TimelineImportModal
        open={timelineOpen}
        onClose={() => setTimelineOpen(false)}
        onImportTimeline={lt.importTimeline}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove Copyright Row?"
        message={
          removeTarget
            ? `Remove "${removeTarget.file_name}" and its proof screenshot from the copyright log? (The original image file itself is NOT deleted from your project.)`
            : ''
        }
        confirmLabel="Remove Row & Proof"
        tone="danger"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          const id = removeTarget?.id
          setRemoveTarget(null)
          if (id) await lt.cleanupRows([id], true)
        }}
      />

      <ConfirmDialog
        open={confirmCleanMissing}
        title={`Clean up ${missingIds.length} Removed File Row(s)?`}
        message="Only remove these rows if those deleted images were NOT used in any published video. Their proof screenshots will also be removed."
        confirmLabel="Remove All Missing Rows"
        tone="danger"
        onCancel={() => setConfirmCleanMissing(false)}
        onConfirm={async () => {
          setConfirmCleanMissing(false)
          await lt.cleanupRows(missingIds, true)
        }}
      />
    </>
  )
}
