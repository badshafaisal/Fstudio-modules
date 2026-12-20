import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  BookMarked,
  Check,
  Copy,
  FilePlus,
  FileText,
  FolderPlus,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import {
  API_URL,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Modal,
  PillTabs,
  SearchInput,
  ToolDeckShell,
  formatBytes,
} from '@fstudio/sdk'
import ScriptEditor from './ScriptEditor.jsx'

const FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'master', label: 'Master Library' },
  { id: 'script', label: 'Scripts' },
  { id: 'prompt', label: 'Prompts' },
  { id: 'subtitle', label: 'Subtitles' },
]

function formatReadSec(sec) {
  if (!sec || sec <= 0) return ''
  if (sec < 60) return `~${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s > 0 ? `~${m}m ${s}s` : `~${m}m`
}

export default function ScriptEditorDeck({
  currentProject,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const [masterItems, setMasterItems] = useState([])
  const [projectItems, setProjectItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [activeFile, setActiveFile] = useState(null)
  const [copiedKey, setCopiedKey] = useState('')
  const [createModal, setCreateModal] = useState(null) // null | { target: 'project' | 'master' }
  const [newFilename, setNewFilename] = useState('')
  const [creating, setCreating] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(null)

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true)
    try {
      const [mRes, pRes] = await Promise.all([
        fetch(`${API_URL}/api/scripts/master`),
        currentProject?.path
          ? fetch(`${API_URL}/api/scripts/list?project=${encodeURIComponent(currentProject.path)}`)
          : Promise.resolve(null),
      ])
      if (mRes?.ok) {
        const mData = await mRes.json()
        setMasterItems(mData.items || [])
      }
      if (pRes?.ok) {
        const pData = await pRes.json()
        setProjectItems(pData.items || [])
      } else {
        setProjectItems([])
      }
    } catch {
      // Ignore transient load errors
    } finally {
      setLoading(false)
    }
  }, [currentProject?.path])

  useEffect(() => {
    setActiveFile(null)
    loadAll()
  }, [loadAll])

  const combinedItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const pool =
      filter === 'master'
        ? masterItems
        : filter === 'all'
        ? [...masterItems, ...projectItems.filter((p) => p.category !== 'subtitle')]
        : projectItems.filter((p) => p.category === filter)
    if (!q) return pool
    return pool.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.snippet || '').toLowerCase().includes(q) ||
        (item.folder_label || '').toLowerCase().includes(q)
    )
  }, [masterItems, projectItems, filter, query])

  const handleCopyContent = async (e, item) => {
    e?.stopPropagation()
    try {
      const url =
        item.source === 'master'
          ? `${API_URL}/api/scripts/master/text?name=${encodeURIComponent(item.name)}`
          : `${API_URL}/api/scripts/text?path=${encodeURIComponent(item.path)}`
      const res = await fetch(url)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not read script')
      await navigator.clipboard.writeText(data.content || '')
      const key = `${item.source}:${item.path}`
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 1600)
      onNotify?.(`Copied "${item.name}" — paste into Gemini or ChatGPT!`, 'success')
    } catch (err) {
      onNotify?.(err.message || 'Copy failed', 'error')
    }
  }

  const handleCloneMasterToProject = async (e, item) => {
    e?.stopPropagation()
    if (!currentProject?.path) return
    try {
      const res = await fetch(`${API_URL}/api/scripts/master/copy-to-project`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: item.name, project_path: currentProject.path }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not copy master script')
      await loadAll({ silent: true })
      await onRefreshProjects?.()
      onNotify?.(`Copied "${item.name}" into ${currentProject.name}`, 'success')
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  const handlePromoteToMaster = async (e, item) => {
    e?.stopPropagation()
    try {
      const res = await fetch(`${API_URL}/api/scripts/promote-to-master`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.path }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not save to Master Library')
      await loadAll({ silent: true })
      onNotify?.(`Saved "${data.name || item.name}" to Master Library`, 'success')
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  const handleDeleteMaster = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setPendingDelete(null)
    try {
      const res = await fetch(
        `${API_URL}/api/scripts/master?name=${encodeURIComponent(target.name)}`,
        { method: 'DELETE' }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Delete failed')
      if (activeFile?.source === 'master' && activeFile?.name === target.name) {
        setActiveFile(null)
      }
      await loadAll({ silent: true })
      onNotify?.(`Deleted master script "${target.name}"`, 'info')
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  const openCreateModal = (target) => {
    setNewFilename(target === 'master' ? 'Master_Prompt.md' : 'new_script.md')
    setCreateModal({ target })
  }

  const handleCreateSubmit = async (e) => {
    e.preventDefault()
    const trimmed = newFilename.trim()
    if (!trimmed || !createModal) return
    setCreating(true)
    try {
      if (createModal.target === 'master') {
        const res = await fetch(`${API_URL}/api/scripts/master`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: trimmed, content: `# ${trimmed.replace(/\.[^.]+$/, '')}\n\n` }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.detail || 'Failed to create master script')
        setCreateModal(null)
        await loadAll({ silent: true })
        setActiveFile({ name: data.name, path: data.name, source: 'master', kind: 'text' })
        onNotify?.(`Created master script "${data.name}"`, 'success')
      } else {
        const scriptsFolderExists = (currentProject?.children || []).some(
          (c) => c.type === 'folder' && c.name === '01_Scripts_and_Prompts'
        )
        const folder = scriptsFolderExists
          ? `${currentProject.path}/01_Scripts_and_Prompts`
          : currentProject?.path || ''
        const targetPath = `${folder}/${trimmed}`
        const res = await fetch(`${API_URL}/api/projects/file`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: targetPath, content: '' }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.detail || 'Failed to create script')
        setCreateModal(null)
        await loadAll({ silent: true })
        await onRefreshProjects?.()
        setActiveFile({
          name: trimmed,
          path: data.path || targetPath,
          source: 'project',
          kind: 'text',
        })
        onNotify?.(`Created "${trimmed}"`, 'success')
      }
    } catch (err) {
      onNotify?.(err.message, 'error')
    } finally {
      setCreating(false)
    }
  }

  return (
    <ToolDeckShell
      title="Script & Prompt Studio"
      subtitle={
        activeFile
          ? `· Editing ${activeFile.source === 'master' ? 'Master Library' : activeFile.folder_label || 'Project'} / ${activeFile.name}`
          : `· ${masterItems.length} Master · ${projectItems.length} Project files`
      }
      icon={FileText}
      iconClassName="text-info"
      onClose={onClose}
      headerExtra={
        <div className="flex items-center gap-1.5">
          {activeFile && (
            <Button
              variant="secondary"
              size="xs"
              icon={ArrowLeft}
              onClick={() => {
                setActiveFile(null)
                loadAll({ silent: true })
              }}
            >
              All Scripts
            </Button>
          )}
          <Button
            variant="warning"
            size="xs"
            icon={Star}
            onClick={() => openCreateModal('master')}
            title="Create a global Master Script / Prompt accessible in all projects and Chrome Extension"
          >
            New Master
          </Button>
          <Button variant="primary" size="xs" icon={FilePlus} onClick={() => openCreateModal('project')}>
            New Script
          </Button>
          <IconButton
            variant="ghost"
            size="xs"
            icon={RefreshCw}
            label="Refresh scripts"
            onClick={() => loadAll()}
          />
        </div>
      }
    >
      {activeFile ? (
        <div className="flex-1 min-h-0 flex flex-col rounded-[var(--radius-sm)] border border-line-subtle overflow-hidden">
          <ScriptEditor
            key={`${activeFile.source}:${activeFile.path}`}
            file={activeFile}
            maximized
            extraToolbarActions={
              activeFile.source === 'master' ? (
                <Button
                  size="xs"
                  variant="secondary"
                  icon={FolderPlus}
                  onClick={(e) => handleCloneMasterToProject(e, activeFile)}
                  title="Copy this Master Script into the current project"
                >
                  Clone to Project
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="warning"
                  icon={Star}
                  onClick={(e) => handlePromoteToMaster(e, activeFile)}
                  title="Save a copy to the global Master Library"
                >
                  Save as Master
                </Button>
              )
            }
            onSaved={() => {
              loadAll({ silent: true })
              if (activeFile.source !== 'master') onRefreshProjects?.()
            }}
            onNotify={onNotify}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
          {/* Filter Tabs + Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <PillTabs options={FILTER_TABS} value={filter} onChange={setFilter} />
            <SearchInput
              size="xs"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles or script text..."
              className="w-56"
            />
          </div>

          {/* Rich Card Grid */}
          <div className="flex-1 min-h-0 studio-scroll pr-0.5">
            {loading && combinedItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-ink-muted">Loading scripts &amp; Master Library...</div>
            ) : combinedItems.length === 0 ? (
              <EmptyState
                title={query ? `No scripts match "${query}"` : 'No scripts in this view yet'}
                description="Create a global Master Script (shared across all projects & Chrome Extension) or a project script."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-2">
                {combinedItems.map((item) => {
                  const isMaster = item.source === 'master'
                  const key = `${item.source}:${item.path}`
                  const isCopied = copiedKey === key
                  const lines = Array.isArray(item.lines) ? item.lines : []
                  const readLabel = formatReadSec(item.read_sec)

                  return (
                    <Card
                      key={key}
                      role="button"
                      tabIndex={0}
                      onClick={() => setActiveFile(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setActiveFile(item)
                        }
                      }}
                      className="group p-3.5 flex flex-col justify-between gap-2.5 cursor-pointer min-h-[168px]"
                    >
                      {/* Top Meta Row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          {isMaster ? (
                            <Badge tone="warning" size="xxs">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              MASTER
                            </Badge>
                          ) : item.category === 'prompt' ? (
                            <Badge tone="purple" size="xxs">
                              <Sparkles className="w-2.5 h-2.5" />
                              PROMPT
                            </Badge>
                          ) : (
                            <Badge tone={item.category === 'subtitle' ? 'accent' : 'info'} mono size="xxs">
                              {(item.extension || '.md').replace('.', '').toUpperCase()}
                            </Badge>
                          )}
                          <span className="text-[10px] text-ink-muted truncate max-w-[140px]">
                            {item.folder_label}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <IconButton
                            size="xs"
                            variant="ghost"
                            icon={isCopied ? Check : Copy}
                            label="Copy full text for Gemini / ChatGPT"
                            className={isCopied ? 'text-accent' : 'hover:text-accent'}
                            onClick={(e) => handleCopyContent(e, item)}
                          />
                          {isMaster ? (
                            <>
                              <IconButton
                                size="xs"
                                variant="ghost"
                                icon={FolderPlus}
                                label="Clone to current project"
                                className="hover:text-info"
                                onClick={(e) => handleCloneMasterToProject(e, item)}
                              />
                              <IconButton
                                size="xs"
                                variant="ghost"
                                icon={Trash2}
                                label="Delete master script"
                                className="hover:text-danger"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setPendingDelete(item)
                                }}
                              />
                            </>
                          ) : (
                            <IconButton
                              size="xs"
                              variant="ghost"
                              icon={BookMarked}
                              label="Save to Master Library"
                              className="hover:text-warning"
                              onClick={(e) => handlePromoteToMaster(e, item)}
                            />
                          )}
                        </div>
                      </div>

                      {/* First-Lines Document Preview Box */}
                      <div className="flex-1 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 overflow-hidden relative">
                        {lines.length > 0 ? (
                          <div className="space-y-0.5 text-[11px] leading-snug text-ink-2">
                            {lines.slice(0, 4).map((ln, idx) => (
                              <p
                                key={idx}
                                className={`truncate ${idx === 0 ? 'font-medium text-ink' : ''}`}
                              >
                                {ln}
                              </p>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-ink-muted italic">Empty file — click to start writing...</p>
                        )}
                      </div>

                      {/* Footer: Filename & Word / Read Time Metrics */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-line-subtle">
                        <span
                          className="text-xs font-semibold text-ink group-hover:text-accent truncate transition-colors"
                          title={item.name}
                        >
                          {item.name}
                        </span>
                        <span className="text-[10px] font-mono text-ink-muted shrink-0">
                          {item.words > 0
                            ? `${item.words}w${readLabel ? ` · ${readLabel}` : ''}`
                            : formatBytes(item.size)}
                        </span>
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Script / New Master Modal */}
      <Modal
        open={Boolean(createModal)}
        onClose={() => !creating && setCreateModal(null)}
        title={createModal?.target === 'master' ? 'New Master Script / Prompt' : 'New Project Script'}
        icon={createModal?.target === 'master' ? Star : FilePlus}
        maxWidth="max-w-xs"
      >
        <form onSubmit={handleCreateSubmit} className="p-4 space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-ink-2">Filename</label>
            <Input
              size="sm"
              fullWidth
              autoFocus
              value={newFilename}
              onChange={(e) => setNewFilename(e.target.value)}
              placeholder={createModal?.target === 'master' ? 'Master_Hook_Prompt.md' : 'episode_script.md'}
            />
            <p className="text-[10px] text-ink-muted">
              {createModal?.target === 'master'
                ? 'Saved globally in Master Library — accessible from every project & Chrome Extension.'
                : `Saved inside ${currentProject?.name}/01_Scripts_and_Prompts/`}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCreateModal(null)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={creating} disabled={creating || !newFilename.trim()}>
              Create &amp; Edit
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleDeleteMaster}
        tone="danger"
        title="Delete Master Script?"
        message={
          pendingDelete
            ? `Permanently delete "${pendingDelete.name}" from your global Master Library?`
            : ''
        }
        confirmLabel="Delete"
        confirmIcon={Trash2}
      />
    </ToolDeckShell>
  )
}
