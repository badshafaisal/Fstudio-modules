import { useEffect, useMemo, useState } from 'react'
import { FileAudio, Film, UploadCloud, X } from 'lucide-react'
import { API_URL, Alert, Button, DropZone, IconButton, Select, ToolDeckShell } from '@fstudio/sdk'

function collectVideos(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file' && child.kind === 'video') list.push(child)
    else if (child.type === 'folder') list.push(...collectVideos(child))
  }
  return list
}

function collectAudioSubfolders(project) {
  if (!project) return []
  const rootPath = `${project.path}/03_Audio`
  const audioNode = (project.children || []).find(
    (c) => c.type === 'folder' && c.name === '03_Audio'
  )
  const opts = []
  if (audioNode?.children) {
    for (const c of audioNode.children) {
      if (c.type === 'folder') opts.push({ label: `03_Audio/${c.name}`, path: c.path })
    }
  }
  if (opts.length === 0) {
    opts.push({ label: '03_Audio/Voiceover', path: `${rootPath}/Voiceover` })
  }
  opts.push({ label: '03_Audio (Root)', path: rootPath })
  return opts
}

export default function VideoToAudioDeck({
  currentProject,
  droppedFile,
  onDropFile,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const [dragActive, setDragActive] = useState(false)
  const [audioSource, setAudioSource] = useState(null)
  const [audioFormat, setAudioFormat] = useState('audio_wav')
  const [audioTarget, setAudioTarget] = useState('')
  const [converting, setConverting] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const projectVideos = useMemo(() => collectVideos(currentProject), [currentProject])
  const audioFolders = useMemo(() => collectAudioSubfolders(currentProject), [currentProject])

  useEffect(() => {
    if (audioFolders.length > 0 && !audioTarget) {
      setAudioTarget(audioFolders[0].path)
    }
  }, [audioFolders, audioTarget])

  useEffect(() => {
    if (droppedFile && droppedFile.kind === 'video') {
      setAudioSource(droppedFile)
      setResult(null)
      setError('')
    }
  }, [droppedFile])

  const handleDragOver = (e) => {
    if (e.dataTransfer.types.includes('application/x-fstudio-file')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setDragActive(true)
    }
  }

  const handleDrop = (e) => {
    setDragActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      onDropFile?.(file)
      if (file.kind === 'video') {
        setAudioSource(file)
        setResult(null)
        setError('')
      } else {
        setError('Drop a video file (.mov, .mp4, .mkv) for Video → Audio.')
      }
    } catch {
      // Ignore
    }
  }

  const handleConvert = async () => {
    if (!audioSource) {
      setError('Drop a video card or pick one from the dropdown.')
      return
    }
    setConverting(true)
    setError('')
    setResult(null)
    try {
      const res = await fetch(`${API_URL}/api/tools/video-to-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_path: audioSource.path,
          target_folder: audioTarget || `${currentProject.path}/03_Audio`,
          format: audioFormat,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Audio extraction failed')
      setResult(data)
      await onRefreshProjects?.()
      onNotify?.(`Extracted ${data.name} into audio folder`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setConverting(false)
    }
  }

  return (
    <ToolDeckShell
      title="Video → Audio"
      subtitle="· Drop any video card here"
      icon={FileAudio}
      iconClassName="text-warning"
      dropActive={dragActive}
      onClose={onClose}
      onDragOver={handleDragOver}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      <div className="flex flex-wrap items-center gap-2">
        <DropZone
          active={dragActive}
          className="flex-1 min-w-[200px] px-2.5 py-1.5 flex items-center justify-between gap-2"
        >
          {audioSource ? (
            <div className="flex items-center gap-1.5 min-w-0">
              <Film className="w-3.5 h-3.5 text-info shrink-0" />
              <span className="text-xs text-ink truncate">{audioSource.name}</span>
              <IconButton variant="ghost" size="xs" onClick={() => setAudioSource(null)} className="shrink-0">
                <X className="w-3 h-3" />
              </IconButton>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-ink-muted">
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Drop video here</span>
            </div>
          )}

          {projectVideos.length > 0 && (
            <Select
              size="xs"
              value={audioSource?.path || ''}
              onChange={(e) => {
                const match = projectVideos.find((v) => v.path === e.target.value)
                setAudioSource(match || null)
                setResult(null)
                setError('')
              }}
              className="max-w-[160px]"
            >
              <option value="">Pick clip...</option>
              {projectVideos.map((v) => (
                <option key={v.path} value={v.path}>
                  {v.name}
                </option>
              ))}
            </Select>
          )}
        </DropZone>

        <Select value={audioFormat} onChange={(e) => setAudioFormat(e.target.value)}>
          <option value="audio_wav">WAV 48kHz</option>
          <option value="audio_mp3">MP3</option>
        </Select>

        <Select value={audioTarget} onChange={(e) => setAudioTarget(e.target.value)}>
          {audioFolders.map((f) => (
            <option key={f.path} value={f.path}>
              {f.label}
            </option>
          ))}
        </Select>

        <Button
          variant="primary"
          size="md"
          icon={FileAudio}
          loading={converting}
          onClick={handleConvert}
          disabled={converting || !audioSource}
          className="shrink-0"
        >
          {converting ? 'Extracting...' : 'Extract'}
        </Button>
      </div>

      {result && (
        <Alert tone="success" compact>
          Saved: {result.output_file}
        </Alert>
      )}
      {error && (
        <Alert tone="error" compact>
          {error}
        </Alert>
      )}
    </ToolDeckShell>
  )
}
