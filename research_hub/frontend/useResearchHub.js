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

export function useResearchHub({ currentProject, onNotify }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [restoredNotice, setRestoredNotice] = useState('')
  const [hasDownloader, setHasDownloader] = useState(false)

  const projectPath = currentProject?.path || ''

  useEffect(() => {
    let active = true
    fetch(`${API_URL}/api/system/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return
        const feats = Array.isArray(data.loaded_features) ? data.loaded_features : []
        setHasDownloader(feats.includes('downloader'))
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const loadItems = useCallback(async () => {
    if (!projectPath) {
      setItems([])
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/research/list?project=${encodeURIComponent(projectPath)}`)
      const data = await parseJson(res, 'Failed to load Research Hub items')
      setItems(Array.isArray(data.items) ? data.items : [])
      setRestoredNotice(
        data.restored_from_backup > 0
          ? `Restored ${data.restored_from_backup} research item(s) automatically from project backup!`
          : ''
      )
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [projectPath])

  useEffect(() => {
    loadItems()
  }, [loadItems])

  const stats = useMemo(() => {
    const byCategory = { youtube: 0, wikipedia: 0, archives: 0, social: 0, ai_chat: 0, website: 0 }
    const byStage = { inbox: 0, shortlisted: 0, used: 0, archived: 0 }
    let ytShorts = 0
    let ytVideos = 0
    for (const it of items) {
      const c = it.source_category || 'website'
      byCategory[c] = (byCategory[c] || 0) + 1
      const s = it.stage || 'inbox'
      byStage[s] = (byStage[s] || 0) + 1
      if (c === 'youtube') {
        if (it.media_subtype === 'short') ytShorts += 1
        else ytVideos += 1
      }
    }
    return {
      total: items.length,
      pinned: items.filter((it) => it.pinned).length,
      ytShorts,
      ytVideos,
      byCategory,
      byStage,
    }
  }, [items])

  const addItem = useCallback(
    async ({ url, title = '', sourceCategory = null, stage = 'inbox', tags = [], notes = '' }) => {
      if (!projectPath) throw new Error('Select a project first.')
      const res = await fetch(`${API_URL}/api/research/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_path: projectPath,
          url,
          title,
          source_category: sourceCategory || null,
          stage,
          tags,
          notes,
          fetch_metadata: true,
        }),
      })
      const data = await parseJson(res, 'Could not save link')
      if (data.item) {
        setItems((prev) => {
          const exists = prev.some((x) => x.id === data.item.id)
          if (exists) return prev.map((x) => (x.id === data.item.id ? data.item : x))
          return [data.item, ...prev]
        })
      }
      onNotify?.(
        data.duplicate ? `Already saved — updated existing card: ${data.item?.title}` : `Saved to Research Hub: ${data.item?.title}`,
        data.duplicate ? 'info' : 'success'
      )
      return data
    },
    [onNotify, projectPath]
  )

  const bulkAddUrls = useCallback(
    async ({ urls, stage = 'inbox', tags = [] }) => {
      if (!projectPath) throw new Error('Select a project first.')
      const res = await fetch(`${API_URL}/api/research/items/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_path: projectPath, urls, stage, tags, fetch_metadata: true }),
      })
      const data = await parseJson(res, 'Bulk import failed')
      await loadItems()
      onNotify?.(
        `Added ${data.added_count || 0} link(s)${data.duplicate_count ? ` (${data.duplicate_count} already saved)` : ''}`,
        'success'
      )
      return data
    },
    [loadItems, onNotify, projectPath]
  )

  const updateItem = useCallback(
    async (itemId, patch) => {
      const res = await fetch(`${API_URL}/api/research/items/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const data = await parseJson(res, 'Failed to update research item')
      if (data.item) {
        setItems((prev) => prev.map((x) => (x.id === itemId ? data.item : x)))
      }
      return data.item
    },
    []
  )

  const refreshItem = useCallback(
    async (itemId) => {
      const res = await fetch(`${API_URL}/api/research/items/${encodeURIComponent(itemId)}/refresh`, {
        method: 'POST',
      })
      const data = await parseJson(res, 'Could not refresh metadata')
      if (data.item) {
        setItems((prev) => prev.map((x) => (x.id === itemId ? data.item : x)))
      }
      onNotify?.('Refreshed title & thumbnail', 'success')
      return data.item
    },
    [onNotify]
  )

  const deleteItem = useCallback(
    async (itemId) => {
      const res = await fetch(`${API_URL}/api/research/items/${encodeURIComponent(itemId)}`, {
        method: 'DELETE',
      })
      await parseJson(res, 'Failed to delete item')
      setItems((prev) => prev.filter((x) => x.id !== itemId))
      onNotify?.('Removed from Research Hub', 'success')
    },
    [onNotify]
  )

  const sendToDownloader = useCallback(
    async (item, mediaType = 'video') => {
      if (!projectPath || !item?.url) return
      const targetFolder = mediaType === 'audio' ? `${projectPath}/03_Audio/Music` : `${projectPath}/02_Videos/Downloads`
      const res = await fetch(`${API_URL}/api/downloader/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: item.url,
          media_type: mediaType,
          target_folder: targetFolder,
          create_subfolder: '',
          mode: mediaType === 'audio' ? 'audio_wav' : null,
          quality: 'best',
          keep_original: false,
        }),
      })
      await parseJson(res, 'Could not queue download')
      onNotify?.(`Queued ${mediaType.toUpperCase()} download → ${targetFolder}`, 'success')
    },
    [onNotify, projectPath]
  )

  const exportFile = useCallback(
    (fmt = 'md') => {
      if (!projectPath) return
      window.open(
        `${API_URL}/api/research/export?project=${encodeURIComponent(projectPath)}&format=${encodeURIComponent(fmt)}`,
        '_blank',
        'noopener'
      )
    },
    [projectPath]
  )

  return {
    items,
    stats,
    loading,
    error,
    restoredNotice,
    hasDownloader,
    loadItems,
    addItem,
    bulkAddUrls,
    updateItem,
    refreshItem,
    deleteItem,
    sendToDownloader,
    exportFile,
  }
}
