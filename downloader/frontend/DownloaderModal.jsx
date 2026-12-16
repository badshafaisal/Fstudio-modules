import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, Film, Globe, Image as ImageIcon, Music, Shield } from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  PillTabs,
  Select,
} from '@fstudio/sdk'
import DownloadQueue from './DownloadQueue.jsx'

const MEDIA_TABS = [
  { id: 'video', label: 'Video', icon: Film, rootFolder: '02_Videos', defaultSub: 'Downloads' },
  { id: 'audio', label: 'Audio', icon: Music, rootFolder: '03_Audio', defaultSub: 'Music' },
  {
    id: 'image',
    label: 'Image',
    icon: ImageIcon,
    rootFolder: '04_Images_and_Thumbnails',
    defaultSub: 'Assets',
  },
]

const VIDEO_FORMATS = [
  { value: 'davinci_dnxhr', label: 'DaVinci .mov (DNxHR)' },
  { value: 'davinci_h264', label: 'DaVinci .mov (H.264)' },
]

const AUDIO_FORMATS = [
  { value: 'audio_wav', label: 'WAV 48kHz PCM' },
  { value: 'audio_mp3', label: 'MP3 High Quality' },
]

const QUALITY_OPTIONS = [
  { value: 'best', label: 'Best' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
]

function collectSubfolders(node, prefix = '') {
  if (!node || !node.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'folder') {
      const rel = prefix ? `${prefix}/${child.name}` : child.name
      list.push({ label: rel, path: child.path })
      list.push(...collectSubfolders(child, rel))
    }
  }
  return list
}

export function DownloaderPanel({
  currentProject,
  projects,
  projectsRootName,
  jobs,
  onRefreshJobs,
  compact = false,
  autoFocus = false,
}) {
  const urlInputRef = useRef(null)

  const [mediaType, setMediaType] = useState('video')
  const [selectedProjectPath, setSelectedProjectPath] = useState('')
  const [selectedSubfolderPath, setSelectedSubfolderPath] = useState('')
  const [createSubfolder, setCreateSubfolder] = useState('')

  const [url, setUrl] = useState('')
  const [videoMode, setVideoMode] = useState('davinci_dnxhr')
  const [audioMode, setAudioMode] = useState('audio_wav')
  const [quality, setQuality] = useState('best')
  const [keepOriginal, setKeepOriginal] = useState(false)

  const [proxyOpen, setProxyOpen] = useState(false)
  const [proxyUrl, setProxyUrl] = useState('')
  const [useProxy, setUseProxy] = useState(false)
  const [savingProxy, setSavingProxy] = useState(false)
  const [proxySavedMsg, setProxySavedMsg] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const effectiveProject = useMemo(() => {
    if (currentProject) return currentProject
    if (selectedProjectPath) {
      return projects.find((p) => p.path === selectedProjectPath) || null
    }
    return projects[0] || null
  }, [currentProject, selectedProjectPath, projects])

  const activeTabMeta = useMemo(
    () => MEDIA_TABS.find((t) => t.id === mediaType) || MEDIA_TABS[0],
    [mediaType]
  )

  const scopedSubfolderOptions = useMemo(() => {
    if (!effectiveProject) return []
    const rootName = activeTabMeta.rootFolder
    const defaultSub = activeTabMeta.defaultSub
    const mediaRootPath = `${effectiveProject.path}/${rootName}`
    const defaultPath = `${mediaRootPath}/${defaultSub}`

    const mediaNode = (effectiveProject.children || []).find(
      (c) => c.type === 'folder' && c.name === rootName
    )

    const options = []
    if (mediaNode) {
      for (const s of collectSubfolders(mediaNode)) options.push(s)
      options.push({ label: `${rootName} (Root)`, path: mediaRootPath })
    } else {
      options.push({ label: `${defaultSub}`, path: defaultPath })
      options.push({ label: `${rootName} (Root)`, path: mediaRootPath })
    }

    const defaultIdx = options.findIndex((o) => o.path === defaultPath)
    if (defaultIdx > 0) {
      const [item] = options.splice(defaultIdx, 1)
      options.unshift(item)
    }
    return options
  }, [effectiveProject, activeTabMeta])

  useEffect(() => {
    if (scopedSubfolderOptions.length > 0) {
      setSelectedSubfolderPath(scopedSubfolderOptions[0].path)
    } else {
      setSelectedSubfolderPath('')
    }
  }, [scopedSubfolderOptions])

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/downloader/settings`)
      if (!res.ok) return
      const data = await res.json()
      const savedProxy = data.download_proxy || ''
      setProxyUrl(savedProxy)
      setUseProxy(Boolean(savedProxy))
      if (data.default_mode === 'davinci_dnxhr' || data.default_mode === 'davinci_h264') {
        setVideoMode(data.default_mode)
      }
      setKeepOriginal(Boolean(data.keep_original_file))
    } catch {
      // Ignore
    }
  }, [])

  useEffect(() => {
    loadSettings()
    if (autoFocus) setTimeout(() => urlInputRef.current?.focus(), 0)
  }, [loadSettings, autoFocus])

  const handleSaveProxy = async () => {
    setSavingProxy(true)
    setError('')
    setProxySavedMsg('')
    try {
      const res = await fetch(`${API_URL}/api/downloader/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          download_proxy: proxyUrl.trim(),
          default_mode: videoMode,
          keep_original_file: keepOriginal,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Failed to save proxy settings')
      setProxyUrl(data.download_proxy || '')
      setUseProxy(Boolean(data.download_proxy))
      setProxySavedMsg(data.download_proxy ? 'Saved' : 'Cleared')
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingProxy(false)
    }
  }

  const handleStartDownload = async (e) => {
    e.preventDefault()
    const trimmedUrl = url.trim()
    if (!trimmedUrl) {
      setError('Paste a URL first.')
      return
    }
    if (!effectiveProject) {
      setError('Open or create a project first.')
      return
    }

    const mode =
      mediaType === 'video'
        ? videoMode
        : mediaType === 'audio'
        ? audioMode
        : 'image_auto'

    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/downloader/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmedUrl,
          media_type: mediaType,
          target_folder: selectedSubfolderPath,
          create_subfolder: createSubfolder.trim(),
          mode,
          quality,
          keep_original: mediaType === 'video' ? keepOriginal : false,
          proxy_override: useProxy ? proxyUrl.trim() : '',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Failed to queue download')

      setUrl('')
      setCreateSubfolder('')
      if (onRefreshJobs) await onRefreshJobs()
      urlInputRef.current?.focus()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const resolvedPreview = [
    projectsRootName || 'Fstudio_Projects',
    selectedSubfolderPath,
    createSubfolder.trim(),
  ]
    .filter(Boolean)
    .join('/')

  const proxyActive = Boolean(useProxy && proxyUrl.trim())

  // Compact side-by-side layout for top workspace deck
  if (compact) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch flex-1 min-h-0">
        <form onSubmit={handleStartDownload} className="lg:col-span-8 space-y-1.5">
          {/* Row 1: Type Switch + URL Input + Add to Queue */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
            <PillTabs
              segmented
              options={MEDIA_TABS}
              value={mediaType}
              onChange={setMediaType}
              containerClassName="shrink-0"
            />

            <Input
              ref={urlInputRef}
              size="sm"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={
                mediaType === 'image'
                  ? 'Paste image or YouTube URL...'
                  : 'Paste YouTube / video / audio URL...'
              }
              className="flex-1 min-w-[180px]"
            />

            <Button
              type="submit"
              variant="primary"
              size="md"
              icon={Download}
              loading={submitting}
              disabled={submitting || !effectiveProject}
              className="shrink-0"
            >
              + Queue
            </Button>
          </div>

          {/* Row 2: Scoped Subfolder + Format + Quality + +Sub + Proxy */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <Select
              size="xs"
              value={selectedSubfolderPath}
              onChange={(e) => setSelectedSubfolderPath(e.target.value)}
              title={`Save to: ${resolvedPreview}/`}
            >
              {scopedSubfolderOptions.map((opt) => (
                <option key={opt.path} value={opt.path}>
                  {opt.label}
                </option>
              ))}
            </Select>

            {mediaType === 'video' && (
              <>
                <Select
                  size="xs"
                  value={videoMode}
                  onChange={(e) => setVideoMode(e.target.value)}
                >
                  {VIDEO_FORMATS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
                <Select
                  size="xs"
                  value={quality}
                  onChange={(e) => setQuality(e.target.value)}
                >
                  {QUALITY_OPTIONS.map((q) => (
                    <option key={q.value} value={q.value}>
                      {q.label}
                    </option>
                  ))}
                </Select>
              </>
            )}

            {mediaType === 'audio' && (
              <Select
                size="xs"
                value={audioMode}
                onChange={(e) => setAudioMode(e.target.value)}
              >
                {AUDIO_FORMATS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            )}

            <Input
              size="xs"
              mono
              type="text"
              value={createSubfolder}
              onChange={(e) => setCreateSubfolder(e.target.value)}
              placeholder="+subfolder"
              className="w-24"
            />

            {mediaType === 'video' && (
              <Checkbox
                label="Keep .mp4"
                checked={keepOriginal}
                onChange={(e) => setKeepOriginal(e.target.checked)}
                className="text-[11px] px-1"
              />
            )}

            <Button
              variant={proxyActive ? 'primary' : 'subtle'}
              size="xs"
              icon={Globe}
              iconClassName="w-3 h-3 text-info"
              onClick={() => setProxyOpen((p) => !p)}
              className="ml-auto"
            >
              Proxy {proxyActive ? 'ON' : 'OFF'}
            </Button>
          </div>

          {proxyOpen && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-line-subtle">
              <Checkbox
                label="Use"
                checked={useProxy}
                onChange={(e) => setUseProxy(e.target.checked)}
                className="text-[11px]"
              />
              <Input
                size="xs"
                mono
                type="text"
                value={proxyUrl}
                onChange={(e) => {
                  setProxyUrl(e.target.value)
                  if (e.target.value.trim() && !useProxy) setUseProxy(true)
                }}
                placeholder="http://127.0.0.1:7890 or socks5://user:pass@host:1080"
                className="flex-1 min-w-[180px]"
              />
              <Button
                variant="secondary"
                size="xs"
                onClick={handleSaveProxy}
                disabled={savingProxy}
              >
                {savingProxy ? '...' : 'Save'}
              </Button>
              {proxySavedMsg && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-accent">
                  <Check className="w-3 h-3" />
                  {proxySavedMsg}
                </span>
              )}
            </div>
          )}

          {error && (
            <Alert tone="error" compact>
              {error}
            </Alert>
          )}
        </form>

        {/* Right: Side-by-Side Compact Background Queue */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-line-subtle pt-2 lg:pt-0 lg:pl-2.5 min-h-0 flex flex-col">
          <DownloadQueue jobs={jobs} onRefreshJobs={onRefreshJobs} compact />
        </div>
      </div>
    )
  }

  // Full modal layout
  return (
    <div className="space-y-3.5">
      <form onSubmit={handleStartDownload} className="space-y-3">
        <PillTabs
          segmented
          fullWidth
          size="sm"
          options={MEDIA_TABS.map((t) => ({
            ...t,
            label: t.id === 'video' ? 'Video (.mov)' : t.label,
          }))}
          value={mediaType}
          onChange={setMediaType}
        />

        {!currentProject && projects.length > 0 && (
          <Select
            value={effectiveProject?.path || ''}
            onChange={(e) => setSelectedProjectPath(e.target.value)}
            className="w-full"
          >
            {projects.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name}
              </option>
            ))}
          </Select>
        )}

        <div className="flex gap-2">
          <Input
            ref={urlInputRef}
            size="md"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=..."
            className="flex-1 min-w-0"
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            icon={Download}
            loading={submitting}
            disabled={submitting || !effectiveProject}
            className="shrink-0"
          >
            Add to Queue
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Select
            value={selectedSubfolderPath}
            onChange={(e) => setSelectedSubfolderPath(e.target.value)}
          >
            {scopedSubfolderOptions.map((opt) => (
              <option key={opt.path} value={opt.path}>
                {opt.label}
              </option>
            ))}
          </Select>

          {mediaType === 'video' ? (
            <>
              <Select value={videoMode} onChange={(e) => setVideoMode(e.target.value)}>
                {VIDEO_FORMATS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
              <div className="flex gap-1.5">
                <Select
                  value={quality}
                  onChange={(e) => setQuality(e.target.value)}
                  className="w-24"
                >
                  {QUALITY_OPTIONS.map((q) => (
                    <option key={q.value} value={q.value}>
                      {q.label}
                    </option>
                  ))}
                </Select>
                <Input
                  mono
                  type="text"
                  value={createSubfolder}
                  onChange={(e) => setCreateSubfolder(e.target.value)}
                  placeholder="+sub"
                  className="flex-1 min-w-0"
                />
              </div>
            </>
          ) : mediaType === 'audio' ? (
            <>
              <Select value={audioMode} onChange={(e) => setAudioMode(e.target.value)}>
                {AUDIO_FORMATS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
              <Input
                mono
                type="text"
                value={createSubfolder}
                onChange={(e) => setCreateSubfolder(e.target.value)}
                placeholder="+subfolder"
              />
            </>
          ) : (
            <Input
              mono
              type="text"
              value={createSubfolder}
              onChange={(e) => setCreateSubfolder(e.target.value)}
              placeholder="+subfolder (optional)"
              className="sm:col-span-2"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-2">
          <span className="font-mono truncate">Save to: {resolvedPreview}/</span>
          <div className="flex items-center gap-3">
            {mediaType === 'video' && (
              <Checkbox
                label="Keep original"
                checked={keepOriginal}
                onChange={(e) => setKeepOriginal(e.target.checked)}
                className="text-[11px]"
              />
            )}
            <Button
              variant={proxyActive ? 'primary' : 'subtle'}
              size="xs"
              icon={Shield}
              iconClassName="w-3 h-3 text-info"
              onClick={() => setProxyOpen((p) => !p)}
            >
              Proxy {proxyActive ? 'ON' : 'OFF'}
            </Button>
          </div>
        </div>

        {proxyOpen && (
          <div className="p-2.5 rounded-[var(--radius-xs)] border border-line bg-input flex flex-wrap items-center gap-2">
            <Checkbox
              label="Use Proxy"
              checked={useProxy}
              onChange={(e) => setUseProxy(e.target.checked)}
            />
            <Input
              size="xs"
              mono
              type="text"
              value={proxyUrl}
              onChange={(e) => {
                setProxyUrl(e.target.value)
                if (e.target.value.trim() && !useProxy) setUseProxy(true)
              }}
              placeholder="http://127.0.0.1:7890 or socks5://user:pass@host:1080"
              className="flex-1 min-w-[180px]"
            />
            <Button
              variant="secondary"
              size="xs"
              onClick={handleSaveProxy}
              disabled={savingProxy}
            >
              {savingProxy ? '...' : 'Save Default'}
            </Button>
            {proxySavedMsg && <span className="text-[11px] text-accent">{proxySavedMsg}</span>}
          </div>
        )}

        {error && <Alert tone="error">{error}</Alert>}
      </form>

      <div className="pt-2.5 border-t border-line-subtle">
        <DownloadQueue jobs={jobs} onRefreshJobs={onRefreshJobs} />
      </div>
    </div>
  )
}

export default function DownloaderModal({
  open,
  onClose,
  currentProject,
  projects,
  projectsRootName,
  jobs,
  onRefreshJobs,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Download Media URL"
      subtitle="· Runs in background queue"
      icon={Download}
      maxWidth="max-w-2xl"
    >
      <div className="p-4 overflow-y-auto">
        <DownloaderPanel
          currentProject={currentProject}
          projects={projects}
          projectsRootName={projectsRootName}
          jobs={jobs}
          onRefreshJobs={onRefreshJobs}
          autoFocus
        />
      </div>
    </Modal>
  )
}
