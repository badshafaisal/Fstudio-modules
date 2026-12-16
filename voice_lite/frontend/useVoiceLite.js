import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_URL, rawFileUrl } from '@fstudio/sdk'

export const DEFAULT_PAUSE_CHIPS = ['[pause 0.5s]', '[pause 1s]', '[pause 1.5s]']
export const ACTIVE_STATUSES = new Set([
  'queued',
  'installing',
  'downloading',
  'loading',
  'generating',
  'mastering',
  'converting',
])

export function collectAllFiles(node) {
  if (!node?.children) return []
  const out = []
  for (const child of node.children) {
    if (child.type === 'file') out.push(child)
    else if (child.type === 'folder') out.push(...collectAllFiles(child))
  }
  return out
}

export function collectAudioFolders(project) {
  if (!project) return []
  const rootPath = `${project.path}/03_Audio`
  const audioNode = (project.children || []).find((c) => c.type === 'folder' && c.name === '03_Audio')
  const opts = []
  if (audioNode?.children) {
    for (const c of audioNode.children) {
      if (c.type === 'folder') opts.push({ label: `03_Audio/${c.name}`, path: c.path })
    }
  }
  const voIdx = opts.findIndex((o) => o.label.toLowerCase().includes('voiceover'))
  if (voIdx > 0) {
    const [vo] = opts.splice(voIdx, 1)
    opts.unshift(vo)
  }
  if (opts.length === 0) opts.push({ label: '03_Audio/Voiceover', path: `${rootPath}/Voiceover` })
  opts.push({ label: '03_Audio (Root)', path: rootPath })
  return opts
}

export function formatMb(mb) {
  if (!mb) return '0 MB'
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb)} MB`
}

export function estimateSpeechDuration(text, speed = 0.98) {
  const cleaned = text.replace(/\[\s*pause\s+[\d.]+\s*(?:ms|s)?\s*\]/gi, ' ').trim()
  const words = cleaned ? cleaned.split(/\s+/).length : 0
  if (!words) return ''
  const sec = Math.max(1, Math.round(((words / 145) * 60) / Math.max(0.5, speed)))
  return sec < 60 ? `~${sec}s` : `~${Math.floor(sec / 60)}m ${sec % 60}s`
}

export function useVoiceLite({ currentProject, droppedFile, onRefreshProjects, onReportJobs, onNotify, settingsVersion }) {
  const seenDoneRef = useRef(new Set())
  const initJobsRef = useRef(false)

  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [jobs, setJobs] = useState([])
  const [error, setError] = useState('')
  const [busyAction, setBusyAction] = useState('')

  const [engineId, setEngineId] = useState('kokoro_v1')
  const [voiceId, setVoiceId] = useState('af_heart')
  const [text, setText] = useState('')
  const [selectedScriptPath, setSelectedScriptPath] = useState('')
  const [pauseMs, setPauseMs] = useState(420)
  const [speed, setSpeed] = useState(0.98)
  const [targetFolder, setTargetFolder] = useState('')
  const [filename, setFilename] = useState('')
  const [outputFormat, setOutputFormat] = useState('wav')
  const [deviceMode, setDeviceMode] = useState('auto')
  const [submitting, setSubmitting] = useState(false)

  const allFiles = useMemo(() => collectAllFiles(currentProject), [currentProject])
  const projectScripts = useMemo(() => allFiles.filter((f) => f.kind === 'text'), [allFiles])
  const audioFolders = useMemo(() => collectAudioFolders(currentProject), [currentProject])

  useEffect(() => {
    if (audioFolders.length > 0 && !targetFolder) {
      setTargetFolder(audioFolders[0].path)
    }
  }, [audioFolders, targetFolder])

  const loadScriptFile = useCallback(async (relPath) => {
    if (!relPath) return
    setError('')
    try {
      const res = await fetch(rawFileUrl(relPath))
      if (!res.ok) throw new Error('Could not read script file.')
      setText(await res.text())
      setSelectedScriptPath(relPath)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    if (droppedFile?.kind === 'text' && droppedFile?.path) loadScriptFile(droppedFile.path)
  }, [droppedFile, loadScriptFile])

  const loadStatusAndJobs = useCallback(async () => {
    try {
      const [sRes, jRes] = await Promise.all([
        fetch(`${API_URL}/api/voice-lite/status`),
        fetch(`${API_URL}/api/voice-lite/jobs`),
      ])
      const sData = await sRes.json().catch(() => ({}))
      const jData = await jRes.json().catch(() => ({}))
      if (!sRes.ok) throw new Error(sData.detail || 'Failed to load Voice Lite status')
      setStatus(sData)
      if (sData?.compute?.preferred_compute_device) {
        setDeviceMode(sData.compute.preferred_compute_device)
      }

      const list = Array.isArray(jData.jobs) ? jData.jobs : []
      setJobs(list)
      onReportJobs?.({ active: list.filter((j) => ACTIVE_STATUSES.has(j.status)).length, total: list.length })

      if (!initJobsRef.current) {
        for (const j of list) if (j.status === 'completed') seenDoneRef.current.add(j.job_id)
        initJobsRef.current = true
      } else {
        let shouldRefresh = false
        for (const j of list) {
          if (j.status === 'completed' && !seenDoneRef.current.has(j.job_id)) {
            seenDoneRef.current.add(j.job_id)
            if (j.kind === 'generate') {
              shouldRefresh = true
              onNotify?.(`Saved ${j.name || 'voiceover'} (Voice Lite)`, 'success')
            }
          }
        }
        if (shouldRefresh) onRefreshProjects?.()
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [onNotify, onRefreshProjects, onReportJobs])

  useEffect(() => {
    loadStatusAndJobs()
  }, [loadStatusAndJobs, settingsVersion])

  const hasActiveJob = useMemo(() => jobs.some((j) => ACTIVE_STATUSES.has(j.status)), [jobs])
  useEffect(() => {
    if (!hasActiveJob) return undefined
    const id = setInterval(loadStatusAndJobs, 1200)
    return () => clearInterval(id)
  }, [hasActiveJob, loadStatusAndJobs])

  const engines = status?.engines || []
  const installedModels = useMemo(() => status?.installed_models || [], [status])
  const missingCatalogEngines = useMemo(() => engines.filter((e) => !e.installed), [engines])
  const selectedModel = useMemo(
    () => installedModels.find((m) => m.id === engineId) || installedModels[0] || null,
    [installedModels, engineId]
  )
  useEffect(() => {
    if (installedModels.length === 0) {
      if (engineId) setEngineId('')
    } else if (!installedModels.some((m) => m.id === engineId)) {
      setEngineId(installedModels[0].id)
    }
  }, [installedModels, engineId])

  const voiceList = useMemo(() => {
    if (!status?.voices || !selectedModel) return []
    if (selectedModel.backend === 'piper' && selectedModel.is_custom) {
      return [{ id: selectedModel.default_voice, label: selectedModel.short_label, group: 'Custom' }]
    }
    return status.voices[selectedModel.backend] || []
  }, [status, selectedModel])
  const groupedVoices = useMemo(() => {
    const groups = new Map()
    for (const v of voiceList) {
      const g = v.group || 'Voices'
      if (!groups.has(g)) groups.set(g, [])
      groups.get(g).push(v)
    }
    return Array.from(groups.entries())
  }, [voiceList])

  useEffect(() => {
    if (selectedModel && voiceList.length > 0 && !voiceList.some((v) => v.id === voiceId)) {
      setVoiceId(selectedModel.default_voice || voiceList[0].id)
    }
  }, [selectedModel, voiceList, voiceId])

  const runAction = async (key, fn) => {
    setBusyAction(key)
    setError('')
    try {
      await fn()
      await loadStatusAndJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusyAction('')
    }
  }

  const updateThreads = (nextVal) =>
    runAction('threads', async () => {
      const res = await fetch(`${API_URL}/api/voice-lite/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpu_threads: Number(nextVal) }),
      })
      if (!res.ok) throw new Error('Could not update CPU threads')
    })

  const updateDevice = (nextDev) => {
    setDeviceMode(nextDev)
    return runAction('device', async () => {
      const res = await fetch(`${API_URL}/api/voice-lite/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferred_compute_device: nextDev }),
      })
      if (!res.ok) throw new Error('Could not update compute device')
    })
  }

  const installRuntime = (enableGpuFlag = null) =>
    runAction('install', async () => {
      const qs = typeof enableGpuFlag === 'boolean' ? `?enable_gpu=${enableGpuFlag}` : ''
      const res = await fetch(`${API_URL}/api/voice-lite/install-runtime${qs}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not start runtime install')
    })

  const enableGpu = () =>
    runAction('enable_gpu', async () => {
      const res = await fetch(`${API_URL}/api/voice-lite/enable-gpu`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not enable GPU runtime')
    })

  const uninstallRuntime = () =>
    runAction('uninstall', async () => {
      const res = await fetch(`${API_URL}/api/voice-lite/uninstall-runtime`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not remove runtime')
      onNotify?.(`Removed runtime/venv-tts-cpu (${data.freed_mb || 0} MB freed)`, 'info')
    })

  const downloadModel = (targetEngineId) =>
    runAction(`dl:${targetEngineId}`, async () => {
      const res = await fetch(`${API_URL}/api/voice-lite/download-model/${encodeURIComponent(targetEngineId)}`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not start model download')
    })

  const generate = async (e) => {
    e.preventDefault()
    if (!text.trim()) return setError('Write or load a script first.')
    if (!currentProject) return setError('Open a project first to save voiceovers.')
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice-lite/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          engine: engineId,
          voice: voiceId,
          target_folder: targetFolder || `${currentProject.path}/03_Audio/Voiceover`,
          filename: filename.trim(),
          output_format: outputFormat,
          pause_ms: pauseMs,
          speed,
          device: status?.gpu_runtime_installed ? deviceMode : 'cpu',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not queue voice generation')
      await loadStatusAndJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const cancelJob = async (jobId) => {
    await fetch(`${API_URL}/api/voice-lite/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' }).catch(() => {})
    await loadStatusAndJobs()
  }

  const clearFinished = async () => {
    await fetch(`${API_URL}/api/voice-lite/jobs/clear`, { method: 'DELETE' }).catch(() => {})
    await loadStatusAndJobs()
  }

  return {
    status, loading, jobs, error, busyAction, hasActiveJob, submitting,
    engines, installedModels, missingCatalogEngines, selectedModel, voiceList, groupedVoices,
    projectScripts, audioFolders,
    engineId, setEngineId, voiceId, setVoiceId, text, setText,
    selectedScriptPath, loadScriptFile, pauseMs, setPauseMs, speed, setSpeed,
    targetFolder, setTargetFolder, filename, setFilename, outputFormat, setOutputFormat,
    deviceMode, updateDevice, enableGpu,
    refresh: loadStatusAndJobs,
    updateThreads, installRuntime, uninstallRuntime, downloadModel, generate, cancelJob, clearFinished,
  }
}
