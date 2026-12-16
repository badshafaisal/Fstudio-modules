import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  FolderCog,
  FolderDown,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import { ToolDeckShell } from '@fstudio/sdk'
import {
  Alert,
  BackFolderCard,
  Button,
  EmptyState,
  FolderCard,
  IconButton,
  MediaPreviewCard,
  PillTabs,
  SearchInput,
  Select,
} from '@fstudio/sdk'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'image', label: 'Image' },
  { id: 'text', label: 'Text' },
]

function shortAutoDest(kind) {
  switch (kind) {
    case 'video':
      return 'Videos'
    case 'audio':
      return 'Audio'
    case 'image':
      return 'Images'
    case 'subtitle':
      return 'Subtitles'
    default:
      return 'Scripts'
  }
}

function shortRootLabel(rootPath = '', subpath = '') {
  const parts = String(rootPath).replace(/\\/g, '/').split('/').filter(Boolean)
  const base = parts[parts.length - 1] || 'Downloads'
  return subpath ? `${base} / ${subpath}` : base
}

export default function GlobalInboxDeck({
  currentProject,
  activeFolder,
  selectedFile,
  onSelectFile,
  inboxVersion,
  onClose,
  onOpenSettings,
  onRefreshProjects,
  onNotify,
}) {
  const [subpath, setSubpath] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [destMode, setDestMode] = useState('auto')
  const [convertMov, setConvertMov] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState(null)
  const [busyPath, setBusyPath] = useState('')
  const [activeAuditionKey, setActiveAuditionKey] = useState('')

  const loadInbox = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const qs = new URLSearchParams({
        subpath,
        kind: kindFilter,
        limit: '150',
      })
      const res = await fetch(`${API_URL}/api/inbox/files?${qs.toString()}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.detail || 'Failed to read Global Downloads folder')
      setData(json)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [subpath, kindFilter])

  useEffect(() => {
    loadInbox()
  }, [loadInbox, inboxVersion])

  const currentProjectSubfolder = useMemo(() => {
    if (!currentProject || !activeFolder) return ''
    if (activeFolder === currentProject.path) return ''
    if (activeFolder.startsWith(`${currentProject.path}/`)) {
      return activeFolder.slice(currentProject.path.length + 1)
    }
    return ''
  }, [currentProject, activeFolder])

  const filteredFolders = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = data?.folders || []
    return q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list
  }, [data, search])

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = (data?.files || []).map((f) => ({ ...f, source: 'inbox' }))
    return q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list
  }, [data, search])

  const handleGoUp = () => {
    if (!subpath) return
    const parts = subpath.split('/').filter(Boolean)
    parts.pop()
    setSubpath(parts.join('/'))
  }

  const handleTransfer = async (e, item, mode) => {
    e.stopPropagation()
    if (!currentProject) return
    setBusyPath(item.path)
    try {
      const res = await fetch(`${API_URL}/api/inbox/transfer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_rel_path: item.path,
          project_path: currentProject.path,
          target_subfolder: destMode === 'current' ? currentProjectSubfolder : '',
          mode,
          convert_to_mov: item.kind === 'video' ? convertMov : false,
          mov_profile: 'davinci_dnxhr',
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.detail || `Failed to ${mode} item`)

      if (mode === 'move' && selectedFile?.source === 'inbox' && selectedFile?.path === item.path) {
        if (onSelectFile) onSelectFile(null)
      }

      await onRefreshProjects()
      if (mode === 'move') {
        await loadInbox()
      }
      const verb = mode === 'move' ? 'Moved' : 'Copied'
      const movNote = json.converted_to_mov ? ' (converted to .mov)' : ''
      if (onNotify) {
        onNotify(`${verb} "${json.name}" → ${json.destination_folder}${movNote}`, 'success')
      }
    } catch (err) {
      if (onNotify) onNotify(err.message, 'error')
    } finally {
      setBusyPath('')
    }
  }

  const fullPath = data?.root ? `${data.root}${subpath ? `/${subpath}` : ''}` : ''
  const compactPath = data?.root ? `· ${shortRootLabel(data.root, subpath)}` : ''
  const totalCount = filteredFolders.length + filteredFiles.length
  const currentDestLabel = currentProjectSubfolder || currentProject?.name || 'Root'
  const parentLabel = useMemo(() => {
    if (!subpath) return ''
    const parts = subpath.split('/').filter(Boolean)
    parts.pop()
    return parts.length > 0 ? parts[parts.length - 1] : shortRootLabel(data?.root || '')
  }, [subpath, data?.root])

  return (
    <ToolDeckShell
      title="Global Downloads"
      subtitle={compactPath}
      subtitleTitle={fullPath}
      icon={FolderDown}
      iconClassName="text-info"
      scrollBody={false}
      bodyClassName="gap-2.5"
      onClose={onClose}
      headerLeading={
        subpath ? (
          <IconButton
            variant="subtle"
            size="xs"
            onClick={handleGoUp}
            title="Go to parent folder"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </IconButton>
        ) : null
      }
      headerExtra={
        <>
          <Select
            size="xs"
            value={destMode}
            onChange={(e) => setDestMode(e.target.value)}
            title="Destination when copying or moving items into this project"
            className="max-w-[140px]"
          >
            <option value="auto">Auto by type</option>
            <option value="current">To: {currentDestLabel}</option>
          </Select>

          <button
            type="button"
            onClick={() => setConvertMov((v) => !v)}
            data-active={convertMov ? 'true' : 'false'}
            aria-pressed={convertMov}
            title="Auto-convert imported videos into DaVinci Resolve .mov"
            className="studio-toggle-pill px-2 py-1 text-[11px]"
          >
            {convertMov && <Check className="w-3 h-3 shrink-0" />}
            <span>.mov</span>
          </button>

          <IconButton
            variant="ghost"
            size="xs"
            onClick={loadInbox}
            disabled={loading}
            title="Refresh Global Downloads"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </IconButton>

          <IconButton
            variant="ghost"
            size="xs"
            onClick={onOpenSettings}
            title="Change watched Global Downloads folder in Preferences"
          >
            <FolderCog className="w-3.5 h-3.5" />
          </IconButton>
        </>
      }
    >
      {/* Slim Minimal Filter & Search Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PillTabs
            segmented
            tone="info"
            options={FILTERS}
            value={kindFilter}
            onChange={setKindFilter}
          />
          {!loading && data?.exists && (
            <span className="text-[10px] font-mono text-ink-muted hidden sm:inline">
              {totalCount} {totalCount === 1 ? 'item' : 'items'}
            </span>
          )}
        </div>

        <SearchInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter..."
          className="w-36 sm:w-48"
        />
      </div>

      {error && (
        <Alert tone="error" compact className="shrink-0">
          {error}
        </Alert>
      )}

      {data && !data.exists ? (
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <EmptyState
            compact
            title={`Folder not found: ${data.root}`}
            action={
              <Button variant="info" size="sm" onClick={onOpenSettings}>
                Select Folder in Preferences
              </Button>
            }
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 studio-scroll space-y-3 pr-0.5">
          {totalCount === 0 && !subpath ? (
            <EmptyState
              compact
              dashed={false}
              title={loading ? 'Scanning folder...' : 'No matching files in this folder.'}
            />
          ) : (
            <>
              {/* Shared FolderCard & BackFolderCard Row */}
              {(filteredFolders.length > 0 || subpath) && (
                <div className="flex flex-wrap gap-2 items-stretch">
                  {subpath && (
                    <BackFolderCard parentLabel={parentLabel || 'Parent'} onClick={handleGoUp} />
                  )}

                  {filteredFolders.map((folder) => {
                    const isBusy = busyPath === folder.path
                    return (
                      <FolderCard
                        key={folder.path}
                        folder={folder}
                        subtitle="Folder"
                        showCountBadge={false}
                        alwaysShowActions
                        onClick={() => setSubpath(folder.path)}
                        topRightActions={
                          <>
                            <button
                              type="button"
                              disabled={Boolean(busyPath)}
                              onClick={(e) => handleTransfer(e, folder, 'copy')}
                              title="Copy folder to project"
                              className="studio-btn studio-btn-ghost p-1 hover:text-info"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyPath)}
                              onClick={(e) => handleTransfer(e, folder, 'move')}
                              title="Move folder to project"
                              className="studio-btn studio-btn-primary px-1.5 py-0.5 text-[10px]"
                            >
                              <ArrowRight className="w-2.5 h-2.5" />
                            </button>
                          </>
                        }
                      />
                    )
                  })}
                </div>
              )}

              {/* Shared MediaPreviewCard Justified Gallery (DaVinci Video Hover-Scrub + Image + Audio Preview) */}
              {filteredFiles.length > 0 ? (
                <div className="flex flex-wrap gap-2.5 items-start">
                  {filteredFiles.map((item) => {
                    const isBusy = busyPath === item.path
                    const targetHint =
                      destMode === 'current' ? currentDestLabel : shortAutoDest(item.kind)

                    return (
                      <MediaPreviewCard
                        key={item.path}
                        item={item}
                        selected={
                          selectedFile?.source === 'inbox' && selectedFile?.path === item.path
                        }
                        activeAuditionKey={activeAuditionKey}
                        onAuditionStart={setActiveAuditionKey}
                        alwaysShowActions
                        onSelect={onSelectFile}
                        topRightActions={
                          <>
                            <button
                              type="button"
                              disabled={Boolean(busyPath)}
                              onClick={(e) => handleTransfer(e, item, 'copy')}
                              title={`Copy to ${targetHint}`}
                              className="studio-overlay-pill rounded-[var(--radius-xs)] p-1 text-ink-2 hover:text-info cursor-pointer transition-colors disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyPath)}
                              onClick={(e) => handleTransfer(e, item, 'move')}
                              title={`Move to ${targetHint}`}
                              className="studio-overlay-pill rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[10px] font-medium text-accent hover:border-accent inline-flex items-center gap-0.5 cursor-pointer transition-colors disabled:opacity-40"
                            >
                              <ArrowRight className="w-2.5 h-2.5" />
                              <span>Move</span>
                            </button>
                          </>
                        }
                      />
                    )
                  })}
                </div>
              ) : (
                subpath && (
                  <EmptyState
                    compact
                    dashed={false}
                    title={loading ? 'Scanning folder...' : 'No matching files in this folder.'}
                  />
                )
              )}
            </>
          )}
        </div>
      )}
    </ToolDeckShell>
  )
}
