import { useCallback, useEffect, useMemo, useState } from 'react'
import { API_URL } from '@fstudio/sdk'

async function parseJson(res, fallback) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = typeof data?.detail === 'string' ? data.detail : fallback
    throw new Error(msg || `HTTP ${res.status}`)
  }
  return data
}

export function useLicenseTracker({ currentProject, scope, onRefreshProjects, onNotify }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [backupNotice, setBackupNotice] = useState('')
  const [error, setError] = useState('')

  // Derived reactively from rows so inline edits, bulk CSV saves, and proof uploads
  // update every filter chip count and the Risky alert banner instantly.
  const stats = useMemo(
    () => ({
      total: rows.length,
      safe_pd: rows.filter((r) => r.license_status === 'safe_pd').length,
      attribution: rows.filter((r) => r.license_status === 'attribution').length,
      risky: rows.filter((r) => r.license_status === 'risky' && !r.file_missing).length,
      licensed: rows.filter((r) => ['licensed', 'ai_generated', 'fair_use'].includes(r.license_status)).length,
      missing_proof: rows.filter((r) => !r.proof_file && !r.file_missing).length,
      unverified: rows.filter((r) => r.license_status === 'unverified' && !r.file_missing).length,
      file_missing: rows.filter((r) => r.file_missing).length,
    }),
    [rows]
  )

  const projectPath = currentProject?.path || ''

  const loadRows = useCallback(async () => {
    if (!projectPath) {
      setRows([])
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch(
        `${API_URL}/api/licenses/list?project=${encodeURIComponent(projectPath)}&scope=${encodeURIComponent(scope)}`
      )
      const data = await parseJson(res, 'Failed to load license table')
      setRows(Array.isArray(data.rows) ? data.rows : [])
      if (data.backup?.csv_warning) {
        setBackupNotice(data.backup.csv_warning)
      } else if (data.restored_from_backup > 0) {
        setBackupNotice(`Restored ${data.restored_from_backup} rows automatically from project backup!`)
      } else {
        setBackupNotice('')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [projectPath, scope])

  useEffect(() => {
    loadRows()
  }, [loadRows])

  const updateRow = useCallback(
    async (rowId, patch) => {
      const res = await fetch(`${API_URL}/api/licenses/rows/${encodeURIComponent(rowId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const data = await parseJson(res, 'Failed to save row')
      if (data.row) {
        setRows((prev) => prev.map((r) => (r.id === rowId ? data.row : r)))
      }
      if (data.backup?.csv_warning) setBackupNotice(data.backup.csv_warning)
      return data.row
    },
    []
  )

  const bulkUpdateRows = useCallback(
    async (updates) => {
      if (!projectPath || !updates?.length) return null
      const res = await fetch(`${API_URL}/api/licenses/bulk-update`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_path: projectPath, updates }),
      })
      const data = await parseJson(res, 'Failed to save CSV changes')
      if (Array.isArray(data.rows)) setRows(data.rows)
      if (data.backup?.csv_warning) setBackupNotice(data.backup.csv_warning)
      onNotify?.(`Updated ${data.updated || updates.length} row(s) & synced copyright_log.csv`, 'success')
      return data
    },
    [onNotify, projectPath]
  )

  const fetchCsvPreview = useCallback(async () => {
    if (!projectPath) return ''
    const res = await fetch(`${API_URL}/api/licenses/csv-preview?project=${encodeURIComponent(projectPath)}`)
    const data = await parseJson(res, 'Failed to load CSV preview')
    return data.csv || ''
  }, [projectPath])

  const resolveUrl = useCallback(async (url) => {
    const res = await fetch(`${API_URL}/api/licenses/resolve-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    return parseJson(res, 'Could not inspect URL')
  }, [])

  const uploadProof = useCallback(
    async (rowId, file) => {
      const fd = new FormData()
      fd.append('proof_file', file, file.name || 'proof.png')
      const res = await fetch(`${API_URL}/api/licenses/rows/${encodeURIComponent(rowId)}/proof`, {
        method: 'POST',
        body: fd,
      })
      const data = await parseJson(res, 'Proof upload failed')
      if (data.row) {
        setRows((prev) => prev.map((r) => (r.id === rowId ? data.row : r)))
      }
      onNotify?.(`Saved proof: ${data.row?.proof_file || 'proof.png'}`, 'success')
      await onRefreshProjects?.()
      return data.row
    },
    [onNotify, onRefreshProjects]
  )

  const renameAsset = useCallback(
    async (rowId, newName) => {
      const res = await fetch(`${API_URL}/api/licenses/rename-asset`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row_id: rowId, new_name: newName }),
      })
      const data = await parseJson(res, 'Rename failed')
      if (data.row) {
        setRows((prev) => prev.map((r) => (r.id === rowId ? data.row : r)))
      }
      onNotify?.(`Renamed & synced CSV: ${data.row?.file_name}`, 'success')
      await onRefreshProjects?.()
      return data.row
    },
    [onNotify, onRefreshProjects]
  )

  const uploadNormalAssets = useCallback(
    async (files) => {
      const fd = new FormData()
      fd.append('project_path', projectPath)
      for (const f of files) fd.append('files', f, f.name || 'asset.png')
      const res = await fetch(`${API_URL}/api/licenses/upload-normal`, { method: 'POST', body: fd })
      const data = await parseJson(res, 'Upload failed')
      onNotify?.(`Saved ${data.uploaded?.length || files.length} normal asset(s) to Assets/`, 'success')
      await onRefreshProjects?.()
      await loadRows()
      return data
    },
    [loadRows, onNotify, onRefreshProjects, projectPath]
  )

  const captureLicensed = useCallback(
    async (payload) => {
      const fd = new FormData()
      fd.append('project_path', projectPath)
      if (payload.imageFile) fd.append('image_file', payload.imageFile, payload.imageFile.name || 'image.jpg')
      if (payload.proofFile) fd.append('proof_file', payload.proofFile, payload.proofFile.name || 'proof.png')
      fd.append('file_name', payload.fileName || '')
      fd.append('video_time', payload.videoTime || '')
      fd.append('source_page_url', payload.sourcePageUrl || '')
      fd.append('original_source', payload.originalSource || '')
      fd.append('license_type', payload.licenseType || '')
      fd.append('download_date', payload.downloadDate || '')
      fd.append('author', payload.author || '')
      fd.append('attribution_text', payload.attributionText || '')
      fd.append('changes_made', payload.changesMade || '')
      fd.append('wayback_url', payload.waybackUrl || '')
      fd.append('notes', payload.notes || '')
      fd.append('image_download_url', payload.imageDownloadUrl || '')

      const res = await fetch(`${API_URL}/api/licenses/capture`, { method: 'POST', body: fd })
      const data = await parseJson(res, 'Failed to save licensed asset')
      onNotify?.(`Saved licensed asset: ${data.row?.file_name}`, 'success')
      await onRefreshProjects?.()
      await loadRows()
      return data.row
    },
    [loadRows, onNotify, onRefreshProjects, projectPath]
  )

  const cleanupRows = useCallback(
    async (rowIds, deleteProofFiles = true) => {
      const res = await fetch(`${API_URL}/api/licenses/cleanup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_path: projectPath,
          row_ids: rowIds,
          delete_proof_files: deleteProofFiles,
        }),
      })
      const data = await parseJson(res, 'Cleanup failed')
      onNotify?.(`Removed ${data.removed || 0} row(s) & synced backup`, 'success')
      await onRefreshProjects?.()
      await loadRows()
      return data
    },
    [loadRows, onNotify, onRefreshProjects, projectPath]
  )

  const exportFile = useCallback(
    async (kind, includeImages = false) => {
      if (!projectPath) return
      if (kind === 'csv' || kind === 'xlsx') {
        const url = `${API_URL}/api/licenses/export/${kind}?project=${encodeURIComponent(projectPath)}`
        window.open(url, '_blank', 'noopener')
        return
      }
      const res = await fetch(`${API_URL}/api/licenses/export/package`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_path: projectPath,
          include_images: includeImages,
          save_to_exports: true,
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.detail || 'Package export failed')
      }
      const savedPath = res.headers.get('X-Fstudio-Export-Path') || ''
      const blob = await res.blob()
      const dlUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = dlUrl
      a.download = savedPath.split('/').pop() || 'copyright_package.zip'
      a.click()
      setTimeout(() => URL.revokeObjectURL(dlUrl), 3000)
      onNotify?.(
        savedPath ? `Exported ZIP & saved copy to ${savedPath}` : 'Copyright package ZIP downloaded',
        'success'
      )
      await onRefreshProjects?.()
    },
    [onNotify, onRefreshProjects, projectPath]
  )

  const checkDuplicateUrl = useCallback(
    async (url) => {
      if (!projectPath || !String(url || '').trim()) return { duplicate: false, matches: [] }
      const res = await fetch(
        `${API_URL}/api/licenses/check-duplicate?project=${encodeURIComponent(projectPath)}&url=${encodeURIComponent(url.trim())}`
      )
      return parseJson(res, 'Duplicate check failed')
    },
    [projectPath]
  )

  const importTimeline = useCallback(
    async (file, { subtractOffsetSec = null, apply = false } = {}) => {
      if (!projectPath || !file) return null
      const fd = new FormData()
      fd.append('project_path', projectPath)
      fd.append('timeline_file', file, file.name || 'edit_index.csv')
      if (subtractOffsetSec !== null && subtractOffsetSec !== undefined) {
        fd.append('subtract_offset_sec', String(subtractOffsetSec))
      }
      fd.append('apply', String(Boolean(apply)))
      const res = await fetch(`${API_URL}/api/licenses/import-timeline`, { method: 'POST', body: fd })
      const data = await parseJson(res, 'Timeline import failed')
      if (apply) {
        onNotify?.(`Updated ${data.applied || 0} video timestamps & synced CSV!`, 'success')
        await loadRows()
      }
      return data
    },
    [loadRows, onNotify, projectPath]
  )

  return {
    rows,
    stats,
    loading,
    backupNotice,
    error,
    loadRows,
    updateRow,
    bulkUpdateRows,
    fetchCsvPreview,
    resolveUrl,
    checkDuplicateUrl,
    importTimeline,
    uploadProof,
    renameAsset,
    uploadNormalAssets,
    captureLicensed,
    cleanupRows,
    exportFile,
  }
}
