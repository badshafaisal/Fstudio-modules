import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  Box,
  Cpu,
  Download,
  FileAudio,
  Info,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react'
import { API_URL, rawFileUrl } from '@fstudio/sdk'
import { ToolDeckShell } from '@fstudio/sdk'
import {
  Alert,
  Badge,
  Button,
  DropZone,
  IconButton,
  Input,
  PillTabs,
  ProgressBar,
  Select,
  Textarea,
} from '@fstudio/sdk'
import VoiceQueuePanel from './VoiceQueuePanel.jsx'
import VoiceProfileBar from './VoiceProfileBar.jsx'
import VoiceProfileJsonModal from './VoiceProfileJsonModal.jsx'
import { VOICE_BODY_OPTIONS } from './voiceProfileSchema.js'

const VOICE_PRESETS = [
  {
    id: 'natural',
    label: 'Natural',
    exaggeration: 0.50,
    cfg_weight: 0.45,
    temperature: 0.80,
    repetition_penalty: 1.20,
    pause_ms: 420,
    speed: 0.98,
  },
  {
    id: 'expressive',
    label: 'Expressive',
    exaggeration: 0.72,
    cfg_weight: 0.35,
    temperature: 0.85,
    repetition_penalty: 1.18,
    pause_ms: 480,
    speed: 0.96,
  },
  {
    id: 'calm',
    label: 'Documentary',
    exaggeration: 0.40,
    cfg_weight: 0.32,
    temperature: 0.72,
    repetition_penalty: 1.22,
    pause_ms: 580,
    speed: 0.93,
  },
]

const DEFAULT_PAUSE_CHIPS = ['[pause 0.5s]', '[pause 1s]', '[pause 1.5s]']

function collectAllFiles(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file') list.push(child)
    else if (child.type === 'folder') list.push(...collectAllFiles(child))
  }
  return list
}

function collectAudioFolders(project) {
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
  const voIdx = opts.findIndex((o) => o.label.toLowerCase().includes('voiceover'))
  if (voIdx > 0) {
    const [vo] = opts.splice(voIdx, 1)
    opts.unshift(vo)
  }
  if (opts.length === 0) {
    opts.push({ label: '03_Audio/Voiceover', path: `${rootPath}/Voiceover` })
  }
  opts.push({ label: '03_Audio (Root)', path: rootPath })
  return opts
}

function formatGb(mb) {
  if (!mb) return '0 MB'
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  return `${Math.round(mb)} MB`
}

function estimateSpeechDuration(text, speed = 0.95) {
  const cleaned = text.replace(/\[\s*pause\s+[\d.]+\s*(?:ms|s)?\s*\]/gi, ' ').trim()
  const words = cleaned ? cleaned.split(/\s+/).length : 0
  if (!words) return ''
  const sec = Math.max(1, Math.round(((words / 140) * 60) / Math.max(0.5, speed)))
  return sec < 60 ? `~${sec}s` : `~${Math.floor(sec / 60)}m ${sec % 60}s`
}

export default function VoiceStudioDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onNotify,
  onOpenManager,
  settingsVersion,
}) {
  const textareaRef = useRef(null)
  const seenCompletedRef = useRef(new Set())
  const jobsInitializedRef = useRef(false)

  const [status, setStatus] = useState(null)
  const [loadingStatus, setLoadingStatus] = useState(true)
  const [jobs, setJobs] = useState([])
  const [error, setError] = useState('')
  const [activePlayJobId, setActivePlayJobId] = useState('')

  // Token & Setup state
  const [tokenOpen, setTokenOpen] = useState(false)
  const [hfTokenInput, setHfTokenInput] = useState('')
  const [savingToken, setSavingToken] = useState(false)
  const [installingClick, setInstallingClick] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)

  // Chatterbox Main 500M native controls
  const [text, setText] = useState('')
  const [selectedScriptPath, setSelectedScriptPath] = useState('')
  const [presetId, setPresetId] = useState('natural')
  const [exaggeration, setExaggeration] = useState(0.50)
  const [cfgWeight, setCfgWeight] = useState(0.45)
  const [temperature, setTemperature] = useState(0.80)
  const [repetitionPenalty, setRepetitionPenalty] = useState(1.20)
  const [pauseMs, setPauseMs] = useState(450)
  const [speed, setSpeed] = useState(0.95)
  const [pitchSemitones, setPitchSemitones] = useState(0.0)
  const [voiceBody, setVoiceBody] = useState('natural')

  // Global Master Voice Profiles & JSON Studio
  const [activeProfileId, setActiveProfileId] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [jsonModalOpen, setJsonModalOpen] = useState(false)

  // Reference clip + live ffprobe duration state
  const [refClip, setRefClip] = useState(null)
  const [refProbe, setRefProbe] = useState(null)
  const [probingRef, setProbingRef] = useState(false)
  const [refDragActive, setRefDragActive] = useState(false)

  const [deviceMode, setDeviceMode] = useState('auto')
  const [selectedModelId, setSelectedModelId] = useState('')
  const [rescanning, setRescanning] = useState(false)
  const [targetFolder, setTargetFolder] = useState('')
  const [filename, setFilename] = useState('')
  const [outputFormat, setOutputFormat] = useState('wav')
  const [submitting, setSubmitting] = useState(false)
  const [finalizingId, setFinalizingId] = useState('')
  const [discardingId, setDiscardingId] = useState('')
  const [remasteringId, setRemasteringId] = useState('')

  const allFiles = useMemo(() => collectAllFiles(currentProject), [currentProject])
  const projectScripts = useMemo(() => allFiles.filter((f) => f.kind === 'text'), [allFiles])
  const projectVoiceRefs = useMemo(
    () => allFiles.filter((f) => f.kind === 'audio' || f.kind === 'video'),
    [allFiles]
  )
  const audioFolders = useMemo(() => collectAudioFolders(currentProject), [currentProject])

  useEffect(() => {
    const projPath = currentProject?.path || ''
    if (!projPath || audioFolders.length === 0) return
    setTargetFolder((prev) =>
      prev && (prev === projPath || prev.startsWith(`${projPath}/`)) ? prev : audioFolders[0].path
    )
  }, [audioFolders, currentProject?.path])

  useEffect(() => {
    if (droppedFile && (droppedFile.kind === 'audio' || droppedFile.kind === 'video')) {
      setRefClip(droppedFile)
    }
  }, [droppedFile])

  useEffect(() => {
    if (!refClip?.path) {
      setRefProbe(null)
      setProbingRef(false)
      return
    }
    let active = true
    setProbingRef(true)
    fetch(`${API_URL}/api/voice/probe-ref?path=${encodeURIComponent(refClip.path)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active) setRefProbe(data)
      })
      .catch(() => {
        if (active) setRefProbe(null)
      })
      .finally(() => {
        if (active) setProbingRef(false)
      })
    return () => {
      active = false
    }
  }, [refClip?.path])

  const loadStatusAndJobs = useCallback(async () => {
    try {
      const [statusRes, jobsRes] = await Promise.all([
        fetch(`${API_URL}/api/voice/status`),
        fetch(`${API_URL}/api/voice/jobs`),
      ])
      if (statusRes.ok) {
        const sData = await statusRes.json()
        setStatus(sData)
        if (sData?.compute?.preferred_compute_device) {
          setDeviceMode(sData.compute.preferred_compute_device)
        }
      }
      if (jobsRes.ok) {
        const jData = await jobsRes.json()
        const list = jData.jobs || []
        setJobs(list)

        if (!jobsInitializedRef.current) {
          jobsInitializedRef.current = true
          for (const j of list) {
            if (j.status === 'completed') seenCompletedRef.current.add(j.job_id)
          }
        } else {
          for (const j of list) {
            if (j.status === 'completed' && !seenCompletedRef.current.has(j.job_id)) {
              seenCompletedRef.current.add(j.job_id)
              if (j.kind === 'generate') {
                if (j.is_draft && !j.saved) {
                  if (onNotify) onNotify('Voice draft ready in cache — preview & click Finalize to save', 'info')
                } else {
                  if (onRefreshProjects) onRefreshProjects()
                  if (onNotify) onNotify(`Voice saved: ${j.name || j.output_file}`, 'success')
                }
              } else if (j.kind === 'install') {
                if (onNotify) onNotify('Chatterbox Main (500M) GPU engine is ready!', 'success')
              }
            }
          }
        }
      }
    } catch {
      // Ignore transient polling errors
    } finally {
      setLoadingStatus(false)
    }
  }, [onRefreshProjects, onNotify])

  useEffect(() => {
    loadStatusAndJobs()
  }, [loadStatusAndJobs, settingsVersion])

  const activeJobs = useMemo(
    () =>
      jobs.filter((j) =>
        [
          'queued',
          'installing',
          'downloading',
          'loading',
          'conditioning',
          'generating',
          'mastering',
          'converting',
        ].includes(j.status)
      ),
    [jobs]
  )

  useEffect(() => {
    if (activeJobs.length === 0) return
    const timer = setInterval(loadStatusAndJobs, 1200)
    return () => clearInterval(timer)
  }, [activeJobs.length, loadStatusAndJobs])

  const activeInstallJob = useMemo(
    () =>
      jobs.find((j) => j.kind === 'install' && ['queued', 'installing'].includes(j.status)) || null,
    [jobs]
  )
  const latestInstallJob = useMemo(
    () => jobs.find((j) => j.kind === 'install') || null,
    [jobs]
  )
  const generateJobs = useMemo(() => jobs.filter((j) => j.kind === 'generate'), [jobs])

  const handleSaveToken = async () => {
    setSavingToken(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hf_token: hfTokenInput.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not save token')
      setHfTokenInput('')
      setTokenOpen(false)
      await loadStatusAndJobs()
      if (onNotify) {
        onNotify(
          data.has_hf_token ? 'Hugging Face token saved' : 'Hugging Face token cleared',
          'success'
        )
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingToken(false)
    }
  }

  const handleInstallEngine = async (modelId = 'chatterbox-main') => {
    setInstallingClick(true)
    setError('')
    try {
      const qs = modelId ? `?model_id=${encodeURIComponent(modelId)}` : ''
      const res = await fetch(`${API_URL}/api/voice/install${qs}`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Installation could not start')
      await loadStatusAndJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setInstallingClick(false)
    }
  }

  const handleRescanModels = async () => {
    setRescanning(true)
    await loadStatusAndJobs()
    setRescanning(false)
  }

  const handleUninstallEngine = async () => {
    const sizeText = formatGb(status?.disk_usage?.total_mb)
    if (
      !window.confirm(
        `Remove isolated Voice Engine & Chatterbox Main weights (${sizeText}) to free disk space?`
      )
    ) {
      return
    }
    setUninstalling(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/uninstall`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not uninstall Voice Engine')
      await loadStatusAndJobs()
      if (onNotify) onNotify(`Freed ${formatGb(data.freed_mb)} disk space`, 'info')
    } catch (err) {
      setError(err.message)
    } finally {
      setUninstalling(false)
    }
  }

  const handleLoadScript = async (scriptPath) => {
    setSelectedScriptPath(scriptPath)
    if (!scriptPath) return
    setError('')
    try {
      const res = await fetch(rawFileUrl(scriptPath))
      if (!res.ok) throw new Error(`Failed to read script (${res.status})`)
      const content = await res.text()
      setText(content || '')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleInsertTag = (tag) => {
    const el = textareaRef.current
    if (!el) {
      setText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${tag} `)
      return
    }
    const start = el.selectionStart ?? text.length
    const end = el.selectionEnd ?? text.length
    const prefix = start > 0 && !/\s/.test(text[start - 1]) ? ' ' : ''
    const suffix = end < text.length && !/\s/.test(text[end]) ? ' ' : ' '
    const inserted = `${prefix}${tag}${suffix}`
    const next = `${text.slice(0, start)}${inserted}${text.slice(end)}`
    setText(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + inserted.length
      el.selectionStart = el.selectionEnd = caret
    })
  }

  const applyPreset = (id) => {
    const preset = VOICE_PRESETS.find((p) => p.id === id)
    if (!preset) return
    setPresetId(id)
    setExaggeration(preset.exaggeration)
    setCfgWeight(preset.cfg_weight)
    setTemperature(preset.temperature)
    setRepetitionPenalty(preset.repetition_penalty)
    setPauseMs(preset.pause_ms)
    setSpeed(preset.speed)
  }

  const handleRefDrop = (e) => {
    setRefDragActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      if (file.kind === 'audio' || file.kind === 'video') {
        setRefClip(file)
        setError('')
      } else {
        setError('Drop an audio (.wav/.mp3) or video clip to clone its voice.')
      }
    } catch {
      // Ignore
    }
  }

  const refTooShort = Boolean(refClip && refProbe?.status === 'too_short')

  const handleGenerate = async (e) => {
    e.preventDefault()
    if (!text.trim()) {
      setError('Write or load a script first.')
      return
    }
    if (refTooShort) {
      setError(refProbe.message)
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          target_folder: targetFolder || `${currentProject.path}/03_Audio/Voiceover`,
          filename: filename.trim(),
          ref_audio_path: refClip?.path || '',
          output_format: outputFormat,
          exaggeration,
          cfg_weight: cfgWeight,
          temperature,
          top_p: 1.0,
          repetition_penalty: repetitionPenalty,
          pause_ms: pauseMs,
          speed,
          pitch_semitones: pitchSemitones,
          voice_body: voiceBody,
          device: deviceMode,
          model_id: selectedModel?.id || '',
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

  const masterProfiles = useMemo(() => status?.master_profiles || [], [status])
  const activeProfile = useMemo(
    () => masterProfiles.find((p) => p.id === activeProfileId) || null,
    [masterProfiles, activeProfileId]
  )

  const currentVoiceSettings = useMemo(
    () => ({
      exaggeration,
      cfg_weight: cfgWeight,
      temperature,
      repetition_penalty: repetitionPenalty,
      pause_ms: pauseMs,
      speed,
      pitch_semitones: pitchSemitones,
      voice_body: voiceBody,
      output_format: outputFormat,
    }),
    [exaggeration, cfgWeight, temperature, repetitionPenalty, pauseMs, speed, pitchSemitones, voiceBody, outputFormat]
  )

  const applyProfileSettings = (p, notifyLabel = '') => {
    if (!p) return
    if (p.exaggeration !== undefined) setExaggeration(Number(p.exaggeration))
    if (p.cfg_weight !== undefined) setCfgWeight(Number(p.cfg_weight))
    if (p.temperature !== undefined) setTemperature(Number(p.temperature))
    if (p.repetition_penalty !== undefined) setRepetitionPenalty(Number(p.repetition_penalty))
    if (p.pause_ms !== undefined) setPauseMs(Math.round(Number(p.pause_ms)))
    if (p.speed !== undefined) setSpeed(Number(p.speed))
    if (p.pitch_semitones !== undefined) setPitchSemitones(Number(p.pitch_semitones))
    if (p.voice_body) setVoiceBody(String(p.voice_body))
    if (p.output_format === 'wav' || p.output_format === 'mp3') setOutputFormat(p.output_format)
    if (notifyLabel && onNotify) onNotify(notifyLabel, 'success')
  }

  const handleSelectMasterProfile = (profileId) => {
    setActiveProfileId(profileId)
    if (!profileId) return
    const found = masterProfiles.find((p) => p.id === profileId)
    if (found) applyProfileSettings(found, `Loaded Master Profile: ${found.name}`)
  }

  const persistMasterProfile = async (payloadObj, targetId = '') => {
    setSavingProfile(true)
    setError('')
    try {
      const url = targetId
        ? `${API_URL}/api/voice/profiles/${encodeURIComponent(targetId)}`
        : `${API_URL}/api/voice/profiles`
      const res = await fetch(url, {
        method: targetId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...currentVoiceSettings,
          ...payloadObj,
          model_id: selectedModel?.id || '',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not save Master Voice Profile')
      if (data.profile?.id) setActiveProfileId(data.profile.id)
      await loadStatusAndJobs()
      if (onNotify) {
        onNotify(
          targetId
            ? `Updated Master Profile: ${data.profile?.name}`
            : `Saved Master Profile: ${data.profile?.name}`,
          'success'
        )
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingProfile(false)
    }
  }

  const handleDeleteMasterProfile = async (prof) => {
    if (!prof?.id) return
    if (!window.confirm(`Delete Master Voice Profile "${prof.name}"?`)) return
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/profiles/${encodeURIComponent(prof.id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Could not delete profile')
      if (activeProfileId === prof.id) setActiveProfileId('')
      await loadStatusAndJobs()
      if (onNotify) onNotify(`Deleted profile: ${prof.name}`, 'info')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleRemasterDraft = async (job) => {
    setRemasteringId(job.job_id)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/jobs/${encodeURIComponent(job.job_id)}/remaster`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          speed,
          pitch_semitones: pitchSemitones,
          voice_body: voiceBody,
          output_format: outputFormat,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not re-tone draft')
      await loadStatusAndJobs()
      if (onNotify) {
        onNotify(
          `Re-toned draft (${pitchSemitones >= 0 ? '+' : ''}${pitchSemitones.toFixed(1)}st · ${voiceBody})`,
          'success'
        )
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setRemasteringId('')
    }
  }

  const handleFinalizeDraft = async (job, customFilename, destFolder) => {
    setFinalizingId(job.job_id)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/jobs/${encodeURIComponent(job.job_id)}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_folder: destFolder || targetFolder || job.target_folder || '',
          filename: (customFilename || '').trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not finalize voice draft')
      await loadStatusAndJobs()
      if (onRefreshProjects) onRefreshProjects()
      if (onNotify) onNotify(`Finalized & saved: ${data.name || data.output_file}`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setFinalizingId('')
    }
  }

  const handleDiscardDraft = async (job) => {
    setDiscardingId(job.job_id)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voice/jobs/${encodeURIComponent(job.job_id)}/draft`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not discard voice draft')
      await loadStatusAndJobs()
      if (onNotify) onNotify('Draft discarded from cache', 'info')
    } catch (err) {
      setError(err.message)
    } finally {
      setDiscardingId('')
    }
  }

  const handleCancelJob = async (jobId) => {
    try {
      await fetch(`${API_URL}/api/voice/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' })
      await loadStatusAndJobs()
    } catch {
      // Ignore
    }
  }

  const handleClearFinished = async () => {
    try {
      await fetch(`${API_URL}/api/voice/jobs/clear`, { method: 'DELETE' })
      await loadStatusAndJobs()
    } catch {
      // Ignore
    }
  }

  const handleDeviceChange = async (nextDev) => {
    setDeviceMode(nextDev)
    try {
      const res = await fetch(`${API_URL}/api/voice/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferred_compute_device: nextDev }),
      })
      if (res.ok) await loadStatusAndJobs()
    } catch {
      // Ignore transient error
    }
  }

  const gpu = status?.gpu
  const installedModels = useMemo(() => status?.installed_models || [], [status])
  const selectedModel = useMemo(
    () => installedModels.find((m) => m.id === selectedModelId) || installedModels[0] || null,
    [installedModels, selectedModelId]
  )
  useEffect(() => {
    if (installedModels.length === 0) {
      if (selectedModelId) setSelectedModelId('')
    } else if (!installedModels.some((m) => m.id === selectedModelId)) {
      setSelectedModelId(installedModels[0].id)
    }
  }, [installedModels, selectedModelId])

  const isTurbo = Boolean(selectedModel?.supports_expression_tags)
  const vramFreeMb = Number(status?.hardware?.vram_free_mb || 0)
  const effectiveDevice = status?.effective_device || (deviceMode === 'cpu' ? 'cpu' : 'cuda')
  const lowVram = Boolean(gpu?.eligible && effectiveDevice === 'cuda' && vramFreeMb > 0 && vramFreeMb < (isTurbo ? 3500 : 4200))
  const isReady = Boolean(gpu?.eligible && status?.engine_installed && installedModels.length > 0)
  const pauseChips = status?.pause_tags || DEFAULT_PAUSE_CHIPS
  const expressionChips = isTurbo ? status?.expression_tags || [] : []
  const durationHint = estimateSpeechDuration(text, speed)

  return (
    <ToolDeckShell
      title="Voice Studio Pro"
      subtitle={selectedModel ? `· ${selectedModel.label}` : '· Chatterbox'}
      icon={AudioLines}
      iconClassName="text-accent"
      onClose={onClose}
      headerExtra={
        <>
          {gpu?.eligible && status?.engine_installed && (
            <div className="inline-flex items-center gap-1">
              {installedModels.length > 0 && (
                <Select
                  size="xs"
                  value={selectedModel?.id || ''}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  title="Installed voice models (from models/voice/ — deleted models are hidden)"
                  aria-label="Voice model"
                  className="max-w-[190px]"
                >
                  {installedModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              )}
              <IconButton
                size="xs"
                variant="ghost"
                disabled={rescanning}
                onClick={handleRescanModels}
                title="Rescan installed models"
              >
                <RefreshCw className={`w-3 h-3 ${rescanning ? 'animate-spin' : ''}`} />
              </IconButton>
              {onOpenManager && (
                <IconButton
                  size="xs"
                  variant="ghost"
                  onClick={() => onOpenManager('models')}
                  title="Download or delete voice models in Model Manager"
                >
                  <Box className="w-3.5 h-3.5 text-ink-muted" />
                </IconButton>
              )}
            </div>
          )}
          {gpu?.eligible && (
            <Select
              size="xs"
              value={deviceMode}
              onChange={(e) => handleDeviceChange(e.target.value)}
              title="Execution device (synced with Preferences)"
              aria-label="Compute device"
            >
              <option value="auto">Auto (GPU)</option>
              <option value="cuda">GPU (CUDA)</option>
              <option value="cpu">CPU (Slow · RAM)</option>
            </Select>
          )}
          {gpu?.eligible && (
            <Badge
              tone={activeJobs.length > 0 ? 'info' : 'accent'}
              size="xs"
              className="hidden sm:inline-flex"
              title={`GPU: ${gpu.gpu_name} | Utilization: ${gpu.gpu_util_pct || 0}% | VRAM: ${gpu.vram_used_mb || 0} / ${gpu.vram_mb || 0} MB`}
            >
              <Cpu className="w-3 h-3" />
              <span>
                {gpu.gpu_name}
                {activeJobs.length > 0 && gpu.vram_mb
                  ? ` · GPU ${gpu.gpu_util_pct || 0}% · ${(gpu.vram_used_mb / 1024).toFixed(1)}/${(gpu.vram_mb / 1024).toFixed(0)}GB`
                  : gpu.vram_mb
                  ? ` · ${(gpu.vram_mb / 1024).toFixed(0)}GB`
                  : ''}
              </span>
            </Badge>
          )}
          {status?.disk_usage?.total_mb > 0 && (
            <Badge tone="neutral" mono size="xs" title="Isolated runtime/venv-tts + Main 500M model size">
              {formatGb(status.disk_usage.total_mb)}
            </Badge>
          )}
          {gpu?.eligible && (
            <IconButton
              variant="ghost"
              size="xs"
              active={tokenOpen}
              onClick={() => setTokenOpen((o) => !o)}
              title={
                status?.has_hf_token
                  ? 'Hugging Face Token configured (click to update)'
                  : 'Optional Hugging Face Read Token'
              }
            >
              <KeyRound className={`w-3.5 h-3.5 ${status?.has_hf_token ? 'text-accent' : ''}`} />
            </IconButton>
          )}
          {gpu?.eligible && (status?.engine_installed || status?.disk_usage?.total_mb > 0) && (
            <IconButton
              variant="ghost"
              size="xs"
              disabled={uninstalling || activeJobs.length > 0}
              onClick={handleUninstallEngine}
              title="Uninstall Voice Engine & model cache to free disk space"
              className="hover:text-danger"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </IconButton>
          )}
        </>
      }
    >
      {/* Optional Hugging Face Read Token Bar */}
      {tokenOpen && (
        <div className="p-2.5 rounded-[var(--radius-sm)] border border-line-subtle bg-input flex flex-wrap items-center gap-2 studio-animate-deck">
          <span className="text-[11px] text-ink-2 shrink-0">
            Hugging Face Read Token {status?.has_hf_token ? '(Saved)' : '(Optional)'}:
          </span>
          <Input
            size="xs"
            mono
            type="password"
            value={hfTokenInput}
            onChange={(e) => setHfTokenInput(e.target.value)}
            placeholder="hf_xxxxxxxxxxxxxxxxxxxxxxxxx (leave empty + Save to clear)"
            className="flex-1 min-w-[200px]"
          />
          <Button variant="primary" size="xs" loading={savingToken} onClick={handleSaveToken}>
            Save Token
          </Button>
          <IconButton variant="ghost" size="xs" onClick={() => setTokenOpen(false)}>
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}

      {loadingStatus ? (
        <div className="py-5 flex items-center justify-center gap-2 text-xs text-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          <span>Checking NVIDIA GPU &amp; Chatterbox Main (500M) status...</span>
        </div>
      ) : !gpu?.eligible ? (
        /* STATE 1: STRICT GPU LOCK */
        <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-input p-3.5 flex items-start gap-3">
          <div
            className="w-8 h-8 rounded-[var(--radius-xs)] flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--warning-soft)' }}
          >
            <ShieldAlert className="w-4 h-4 text-warning" />
          </div>
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold text-ink">NVIDIA CUDA GPU Required</p>
            <p className="text-[11px] text-ink-2 leading-relaxed">{gpu?.message}</p>
            <p className="text-[10px] text-ink-muted">
              No voice libraries or AI models have been downloaded to keep your disk clean.
            </p>
          </div>
        </div>
      ) : !isReady ? (
        /* STATE 2: GPU READY -> ON-DEMAND 1-CLICK INSTALL OR MODEL DOWNLOAD */
        <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-input p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
                <p className="text-xs font-semibold text-ink">
                  {status.engine_installed
                    ? 'No Chatterbox Model Installed'
                    : 'Install Chatterbox Engine (On-Demand)'}
                </p>
              </div>
              <p className="text-[11px] text-ink-2 leading-relaxed">
                {status.engine_installed
                  ? 'PyTorch CUDA is ready. Download Main (500M, emotion/CFG) or Turbo (350M, faster + [chuckle]/[laugh] tags) into models/voice/, or drop your own model folder and click Rescan.'
                  : 'Installs PyTorch 2.6 CUDA 12.4 + Chatterbox inside isolated runtime/venv-tts/ with --no-cache (supports both Main 500M and Turbo 350M).'}
              </p>
            </div>

            {!activeInstallJob && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <Button
                  variant="primary"
                  size="sm"
                  icon={Download}
                  loading={installingClick}
                  disabled={installingClick}
                  onClick={() => handleInstallEngine('chatterbox-main')}
                >
                  {status.engine_installed ? 'Main (500M)' : 'Install + Main'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Download}
                  loading={installingClick}
                  disabled={installingClick}
                  onClick={() => handleInstallEngine('chatterbox-turbo')}
                >
                  {status.engine_installed ? 'Turbo (350M)' : 'Install + Turbo'}
                </Button>
                {onOpenManager && (
                  <Button variant="ghost" size="sm" icon={Box} onClick={() => onOpenManager('models')}>
                    Models
                  </Button>
                )}
              </div>
            )}
          </div>

          {activeInstallJob && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-ink truncate">
                  <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
                  <span className="truncate">{activeInstallJob.detail || 'Downloading...'}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-ink-2">
                    {Math.round(Number(activeInstallJob.percent || 0))}%
                  </span>
                  <IconButton
                    variant="ghost"
                    size="xs"
                    onClick={() => handleCancelJob(activeInstallJob.job_id)}
                    title="Cancel download"
                    className="hover:text-danger"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                  </IconButton>
                </div>
              </div>
              <ProgressBar value={activeInstallJob.percent} tone="accent" />
            </div>
          )}

          {latestInstallJob?.status === 'error' && !activeInstallJob && (
            <Alert tone="error" compact>
              {latestInstallJob.error}
            </Alert>
          )}
        </div>
      ) : (
        /* STATE 3: READY -> ELEVENLABS-STYLE MAIN 500M VOICE STUDIO */
        <>
          {effectiveDevice === 'cpu' ? (
            <Alert tone="info" compact>
              Running Chatterbox on CPU ({status?.effective_threads || 2} threads, system RAM) — slower, keeps GPU VRAM free. For fast CPU speech, use{' '}
              <strong className="text-ink">Voice Studio Lite</strong>.
            </Alert>
          ) : lowVram ? (
            <Alert tone="warning" compact>
              <span className="inline-flex flex-wrap items-center gap-2">
                <span>
                  Low free VRAM ({(vramFreeMb / 1024).toFixed(1)} GB free; Chatterbox needs ~4.2 GB).
                </span>
                <button
                  type="button"
                  onClick={() => handleDeviceChange('cpu')}
                  className="underline font-medium cursor-pointer"
                >
                  Switch to CPU
                </button>
                {onOpenManager && (
                  <button
                    type="button"
                    onClick={() => onOpenManager('modules')}
                    className="underline cursor-pointer"
                  >
                    Voice Studio Lite
                  </button>
                )}
              </span>
            </Alert>
          ) : null}
          <form onSubmit={handleGenerate} className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch min-h-0 flex-1">
          {/* Left 7 cols: Script + Pause Cues + Reference Voice Clone DropZone */}
          <div className="lg:col-span-7 flex flex-col gap-2 min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-ink-muted mr-0.5">{isTurbo ? 'Insert tag:' : 'Insert pause:'}</span>
                {pauseChips.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => handleInsertTag(tag)}
                    title={`Insert exact ${tag} silence at cursor`}
                    className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border studio-badge-info text-[10px] font-mono cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    {tag}
                  </button>
                ))}
                {expressionChips.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => handleInsertTag(tag)}
                    title={`Turbo expressive cue: ${tag}`}
                    className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border studio-badge-accent text-[10px] font-mono cursor-pointer hover:opacity-90 transition-opacity"
                  >
                    {tag}
                  </button>
                ))}
              </div>

              {projectScripts.length > 0 && (
                <Select
                  size="xs"
                  value={selectedScriptPath}
                  onChange={(e) => handleLoadScript(e.target.value)}
                  className="max-w-[165px]"
                  title="Load text directly from a project script"
                >
                  <option value="">Load from script...</option>
                  {projectScripts.map((s) => (
                    <option key={s.path} value={s.path}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            <div className="relative flex-1 min-h-[98px] flex flex-col">
              <Textarea
                ref={textareaRef}
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Write or load your English script... Use [pause 0.5s] or [pause 1s] for natural storytelling breaths."
                className="w-full flex-1 min-h-[98px]"
              />
              {durationHint && (
                <span className="absolute bottom-2 right-2.5 text-[10px] font-mono text-ink-muted pointer-events-none">
                  {durationHint}
                </span>
              )}
            </div>

            {/* Zero-Shot Voice Cloning Reference DropZone + Live Duration Badge */}
            <div className="space-y-1.5">
              <DropZone
                active={refDragActive}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-fstudio-file')) {
                    e.preventDefault()
                    setRefDragActive(true)
                  }
                }}
                onDragLeave={() => setRefDragActive(false)}
                onDrop={handleRefDrop}
                className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
              >
                {refClip ? (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Mic className="w-3.5 h-3.5 text-accent shrink-0" />
                    <span className="text-[11px] text-ink truncate" title={refClip.path}>
                      <strong>{refClip.name}</strong>
                    </span>
                    {probingRef ? (
                      <Loader2 className="w-3 h-3 animate-spin text-ink-muted shrink-0" />
                    ) : refProbe?.duration > 0 ? (
                      <Badge
                        mono
                        size="xxs"
                        tone={
                          refProbe.status === 'too_short'
                            ? 'danger'
                            : refProbe.status === 'auto_extend'
                            ? 'warning'
                            : 'accent'
                        }
                      >
                        {refProbe.duration.toFixed(1)}s
                      </Badge>
                    ) : null}
                    <IconButton
                      variant="ghost"
                      size="xs"
                      onClick={() => setRefClip(null)}
                      title="Use default Chatterbox voice"
                    >
                      <X className="w-3 h-3" />
                    </IconButton>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-[11px] text-ink-muted min-w-0">
                    <UploadCloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      Voice Clone (optional): drop any 6–15s audio/video clip here
                    </span>
                  </div>
                )}

                {projectVoiceRefs.length > 0 && (
                  <Select
                    size="xs"
                    value={refClip?.path || ''}
                    onChange={(e) => {
                      const found = projectVoiceRefs.find((f) => f.path === e.target.value)
                      setRefClip(found || null)
                    }}
                    className="max-w-[165px]"
                  >
                    <option value="">Default Main Voice</option>
                    {projectVoiceRefs.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.name}
                      </option>
                    ))}
                  </Select>
                )}
              </DropZone>

              {refClip && refProbe?.status === 'too_short' && (
                <Alert tone="error" compact>
                  {refProbe.message}
                </Alert>
              )}

              {refClip && refProbe?.status === 'auto_extend' && (
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--radius-xs)] border studio-badge-info text-[10px]">
                  <Info className="w-3 h-3 shrink-0" />
                  <span>{refProbe.message}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right 5 cols: Master Profiles + Delivery Presets + Sliders + Voice Shape + Output + Queue */}
          <div className="lg:col-span-5 flex flex-col gap-2 min-h-0 lg:border-l lg:border-line-subtle lg:pl-3">
            {/* Global Master Voice Profiles + AI JSON Studio */}
            <VoiceProfileBar
              profiles={masterProfiles}
              activeProfileId={activeProfileId}
              onSelectProfile={handleSelectMasterProfile}
              onCreateProfile={(name, description) =>
                persistMasterProfile({ name, description })
              }
              onUpdateProfile={(id, name, description) =>
                persistMasterProfile({ name, description }, id)
              }
              onDeleteProfile={handleDeleteMasterProfile}
              onOpenJson={() => setJsonModalOpen(true)}
              savingProfile={savingProfile}
            />

            {/* Delivery Presets */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-ink-muted shrink-0">Delivery</span>
              <PillTabs
                segmented
                options={VOICE_PRESETS.map((p) => ({ id: p.id, label: p.label }))}
                value={presetId}
                onChange={applyPreset}
              />
            </div>

            {/* Compact 4-Slider Strip: Emotion (Exaggeration), Pacing (CFG), Pause, Speed */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 text-[10px] text-ink-2">
              <label
                className="space-y-1"
                title={isTurbo ? 'Turbo expressiveness temperature (0.72 calm, 0.80 natural, 0.92 lively)' : 'Native emotion exaggeration (0.5 = balanced, 0.7+ = dramatic)'}
              >
                <div className="flex justify-between gap-1">
                  <span>{isTurbo ? 'Temp' : 'Emotion'}</span>
                  <span className="font-mono text-ink">{(isTurbo ? temperature : exaggeration).toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={isTurbo ? '0.50' : '0.25'}
                  max={isTurbo ? '0.98' : '1.00'}
                  step={isTurbo ? '0.02' : '0.05'}
                  value={isTurbo ? temperature : exaggeration}
                  onChange={(e) =>
                    isTurbo
                      ? setTemperature(parseFloat(e.target.value))
                      : setExaggeration(parseFloat(e.target.value))
                  }
                  className="w-full studio-range"
                />
              </label>

              <label
                className={`space-y-1 ${isTurbo ? 'opacity-45' : ''}`}
                title={isTurbo ? 'Turbo uses Temperature instead of CFG pacing' : 'CFG pacing weight (lower 0.30 = slower natural cadence; higher 0.55 = tighter to reference)'}
              >
                <div className="flex justify-between gap-1">
                  <span>Pacing</span>
                  <span className="font-mono text-ink">{isTurbo ? '—' : cfgWeight.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0.20"
                  max="0.75"
                  step="0.05"
                  disabled={isTurbo}
                  value={cfgWeight}
                  onChange={(e) => setCfgWeight(parseFloat(e.target.value))}
                  className="w-full studio-range"
                />
              </label>

              <label className="space-y-1" title="Base silence gap between sentences (1.3x on ?/!, 1.8x on paragraphs)">
                <div className="flex justify-between gap-1">
                  <span>Pause</span>
                  <span className="font-mono text-ink">{pauseMs}ms</span>
                </div>
                <input
                  type="range"
                  min="150"
                  max="1200"
                  step="10"
                  value={pauseMs}
                  onChange={(e) => setPauseMs(parseInt(e.target.value, 10))}
                  className="w-full studio-range"
                />
              </label>

              <label className="space-y-1" title="Pitch-preserving speaking speed (0.92x–0.96x ideal for storytelling)">
                <div className="flex justify-between gap-1">
                  <span>Speed</span>
                  <span className="font-mono text-ink">{speed.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0.85"
                  max="1.15"
                  step="0.01"
                  value={speed}
                  onChange={(e) => setSpeed(parseFloat(e.target.value))}
                  className="w-full studio-range"
                />
              </label>
            </div>

            {/* Voice Shape Strip: Pitch (Deep <-> Light) + Voice Body EQ (No Cloning Needed!) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 text-[10px] text-ink-2">
              <label
                className="sm:col-span-7 space-y-1"
                title="Shift pitch without changing speed (-1.5 = deeper/thicker voice, +1.5 = lighter/thinner voice, double-click value to reset)"
              >
                <div className="flex items-center justify-between gap-1">
                  <span>Voice Pitch (Deep ↔ Light)</span>
                  <button
                    type="button"
                    onClick={() => setPitchSemitones(0.0)}
                    title="Click to reset pitch to 0.0st"
                    className="font-mono text-ink hover:text-accent cursor-pointer"
                  >
                    {pitchSemitones > 0 ? `+${pitchSemitones.toFixed(2)}` : pitchSemitones.toFixed(2)}st
                  </button>
                </div>
                <input
                  type="range"
                  min="-4.0"
                  max="4.0"
                  step="0.25"
                  value={pitchSemitones}
                  onChange={(e) => setPitchSemitones(parseFloat(e.target.value))}
                  className="w-full studio-range"
                />
              </label>

              <div className="sm:col-span-5 space-y-1">
                <span className="block">Voice Body</span>
                <Select
                  size="xs"
                  fullWidth
                  value={voiceBody}
                  onChange={(e) => setVoiceBody(e.target.value)}
                  title="Subtle formant & EQ voice shaping (Deep/Warm/Natural/Light/Crisp)"
                >
                  {VOICE_BODY_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Destination + Filename + Format + Generate Button */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                size="xs"
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
                className="flex-1 min-w-[115px]"
              >
                {audioFolders.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.label}
                  </option>
                ))}
              </Select>

              <Input
                size="xs"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="Auto (1st 3 lines)"
                title="Leave empty to auto-name from the first 3 lines of your script"
                className="w-32"
              />

              <Select
                size="xs"
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value)}
                className="w-20"
              >
                <option value="wav">WAV</option>
                <option value="mp3">MP3</option>
              </Select>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                icon={FileAudio}
                loading={submitting}
                disabled={submitting || !text.trim() || refTooShort || probingRef}
                title="Generates into cache first — listen and click Finalize to move into your project folder"
                className="w-full sm:w-auto sm:ml-auto"
              >
                Generate Draft
              </Button>
            </div>

            <p className="text-[10px] text-ink-muted">
              Generates as a <strong className="text-ink">Draft in cache</strong> first — preview below &amp; click <strong className="text-ink">Save to Project</strong> when ready.
            </p>

            {/* Live Voice Queue with Draft Cache Preview, 1s Re-Tone, Finalize & Discard */}
            <VoiceQueuePanel
              jobs={generateJobs}
              activeTargetFolder={targetFolder}
              activePlayJobId={activePlayJobId}
              onPlayStart={setActivePlayJobId}
              finalizingId={finalizingId}
              discardingId={discardingId}
              remasteringId={remasteringId}
              onRemasterDraft={handleRemasterDraft}
              onFinalizeDraft={handleFinalizeDraft}
              onDiscardDraft={handleDiscardDraft}
              onCancelJob={handleCancelJob}
              onClearFinished={handleClearFinished}
            />
          </div>
        </form>
        </>
      )}

      {error && (
        <Alert tone="error" compact>
          {error}
        </Alert>
      )}

      <VoiceProfileJsonModal
        open={jsonModalOpen}
        currentSettings={currentVoiceSettings}
        activeProfile={activeProfile}
        onClose={() => setJsonModalOpen(false)}
        onApplySettings={(prof) =>
          applyProfileSettings(prof, `Applied JSON preset: ${prof.name}`)
        }
        onSaveAsProfile={(prof, targetId) => persistMasterProfile(prof, targetId)}
        onNotify={onNotify}
      />
    </ToolDeckShell>
  )
}
