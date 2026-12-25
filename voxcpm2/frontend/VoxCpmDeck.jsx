import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, Download, RefreshCw } from 'lucide-react'
import {
  API_URL,
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  IconButton,
  Select,
  ToolDeckShell,
} from '@fstudio/sdk'
import VoiceClonePanel from './VoiceClonePanel.jsx'
import VoxCpmControlsPanel from './VoxCpmControlsPanel.jsx'
import VoxCpmJobsQueue from './VoxCpmJobsQueue.jsx'
import VoxCpmScriptPanel from './VoxCpmScriptPanel.jsx'
import VoxCpmSetupCard from './VoxCpmSetupCard.jsx'
import {
  ACTIVE_JOB_STATUSES,
  DEFAULT_PAUSE_TAGS,
  collectAudioFolders,
  collectProjectFiles,
  formatApiError,
  formatGb,
} from './voxcpmUtils.js'

export default function VoxCpmDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onNotify,
  onReportJobs,
}) {
  const seenDoneRef = useRef(new Set())
  const initJobsRef = useRef(false)
  const lowVramInitRef = useRef(false)

  const [status, setStatus] = useState(null)
  const [jobs, setJobs] = useState([])
  const [installing, setInstalling] = useState(false)
  const [showSetup, setShowSetup] = useState(false)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [error, setError] = useState('')

  // Script & output
  const [text, setText] = useState('')
  const [modelId, setModelId] = useState('voxcpm2')
  const [targetFolder, setTargetFolder] = useState('')
  const [filename, setFilename] = useState('')

  // Mode & cloning
  const [mode, setMode] = useState('clone_controllable')
  const [stylePrompt, setStylePrompt] = useState('')
  const [refPath, setRefPath] = useState('')
  const [refProbe, setRefProbe] = useState(null)
  const [promptText, setPromptText] = useState('')
  const [refStartSec, setRefStartSec] = useState('')
  const [refEndSec, setRefEndSec] = useState('')
  const [precleanRef, setPrecleanRef] = useState(false)

  // Engine controls
  const [cfgValue, setCfgValue] = useState(2.0)
  const [steps, setSteps] = useState(10)
  const [normalize, setNormalize] = useState(true)
  const [denoise, setDenoise] = useState(false)
  const [retryBadcase, setRetryBadcase] = useState(true)
  const [retryMaxTimes, setRetryMaxTimes] = useState(3)
  const [retryRatio, setRetryRatio] = useState(6.0)
  const [maxLen, setMaxLen] = useState(2048)
  const [seed, setSeed] = useState('-1')
  const [speed, setSpeed] = useState(1.0)
  const [pauseMs, setPauseMs] = useState(450)
  const [outputFormat, setOutputFormat] = useState('wav')
  const [outputMode, setOutputMode] = useState('stitch')
  const [chunkChars, setChunkChars] = useState(160)
  const [computeDevice, setComputeDevice] = useState('auto')
  const [cpuThreads, setCpuThreads] = useState(0)
  const [lowVramMode, setLowVramMode] = useState(true)
  const [optimize, setOptimize] = useState(false)

  const allFiles = useMemo(() => collectProjectFiles(currentProject), [currentProject])
  const audioFiles = useMemo(() => allFiles.filter((f) => f.kind === 'audio'), [allFiles])
  const scriptFiles = useMemo(() => allFiles.filter((f) => f.kind === 'text' || f.name.endsWith('.md') || f.name.endsWith('.txt')), [allFiles])
  const audioFolders = useMemo(() => collectAudioFolders(currentProject), [currentProject])

  useEffect(() => {
    const projPath = currentProject?.path || ''
    if (!projPath || audioFolders.length === 0) return
    setTargetFolder((prev) =>
      prev && (prev === projPath || prev.startsWith(`${projPath}/`)) ? prev : audioFolders[0].path
    )
  }, [audioFolders, currentProject?.path])

  const installedModels = status?.installed_models || []
  const selectedModel = useMemo(
    () => installedModels.find((m) => m.id === modelId) || installedModels[0] || null,
    [installedModels, modelId]
  )
  const supportsVoiceDesign = selectedModel ? selectedModel.supports_voice_design !== false : true
  const supportsRefClone = selectedModel ? selectedModel.supports_reference_clone !== false : true

  useEffect(() => {
    if (!selectedModel) return
    if (!supportsVoiceDesign && mode === 'voice_design') {
      setMode('tts')
    } else if (!supportsRefClone && mode === 'clone_controllable') {
      setMode('clone_ultimate')
    }
  }, [mode, selectedModel, supportsRefClone, supportsVoiceDesign])

  useEffect(() => {
    if (!droppedFile) return
    if (droppedFile.kind === 'audio') {
      setRefPath(droppedFile.path)
      if (mode === 'tts' || mode === 'voice_design') {
        setMode(supportsRefClone ? 'clone_controllable' : 'clone_ultimate')
      }
    }
  }, [droppedFile, supportsRefClone])

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/status`)
      if (!res.ok) return
      const data = await res.json()
      setStatus(data)
      if (Array.isArray(data.installed_models) && data.installed_models.length > 0) {
        setModelId((prev) =>
          data.installed_models.some((m) => m.id === prev) ? prev : data.installed_models[0].id
        )
      }
      if (data.recommend_low_vram !== undefined && !lowVramInitRef.current) {
        lowVramInitRef.current = true
        setLowVramMode(Boolean(data.recommend_low_vram))
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [])

  const loadJobs = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/jobs`)
      if (!res.ok) return
      const data = await res.json().catch(() => ({}))
      const list = Array.isArray(data.jobs) ? data.jobs : []
      setJobs(list)
      onReportJobs?.(list.filter((j) => ACTIVE_JOB_STATUSES.has(j.status)).length)

      if (!initJobsRef.current) {
        initJobsRef.current = true
        list.forEach((j) => {
          if (j.status === 'completed') seenDoneRef.current.add(j.job_id)
        })
      } else {
        for (const j of list) {
          if (j.status === 'completed' && !seenDoneRef.current.has(j.job_id)) {
            seenDoneRef.current.add(j.job_id)
            if (j.kind === 'install') {
              await loadStatus()
              setShowSetup(false)
              onNotify?.('VoxCPM2 Studio runtime & model installed!', 'success')
            } else {
              onRefreshProjects?.()
              onNotify?.(`VoxCPM2 voice ready: ${j.output_name || j.title}`, 'success')
            }
          }
        }
      }
    } catch {
      // Ignore transient errors
    }
  }, [loadStatus, onNotify, onRefreshProjects, onReportJobs])

  useEffect(() => {
    loadStatus()
    loadJobs()
  }, [loadJobs, loadStatus])

  const hasActiveJobs = useMemo(
    () => jobs.some((j) => ACTIVE_JOB_STATUSES.has(j.status)) || Boolean(status?.active_install_job),
    [jobs, status?.active_install_job]
  )

  useEffect(() => {
    if (!hasActiveJobs) return
    const t = setInterval(() => {
      loadJobs()
      if (status?.active_install_job) loadStatus()
    }, 900)
    return () => clearInterval(t)
  }, [hasActiveJobs, loadJobs, loadStatus, status?.active_install_job])

  // Probe selected reference audio
  useEffect(() => {
    if (!refPath) {
      setRefProbe(null)
      return
    }
    let cancelled = false
    fetch(`${API_URL}/api/voxcpm2/probe-ref?path=${encodeURIComponent(refPath)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && setRefProbe(d))
      .catch(() => !cancelled && setRefProbe(null))
    return () => {
      cancelled = true
    }
  }, [refPath])

  const handleLoadProjectScript = async (relPath) => {
    if (!relPath) return
    try {
      const res = await fetch(`${API_URL}/api/projects/raw?path=${encodeURIComponent(relPath)}`)
      if (!res.ok) throw new Error('Could not read script file')
      const content = await res.text()
      setText(content)
      if (!filename) setFilename(relPath.split('/').pop()?.replace(/\.[^.]+$/, '') || '')
      onNotify?.(`Loaded script: ${relPath.split('/').pop()}`, 'success')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleInstall = async (targetModelId) => {
    setInstalling(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/install?model_id=${encodeURIComponent(targetModelId)}`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not start VoxCPM2 install'))
      await loadStatus()
      await loadJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setInstalling(false)
    }
  }

  const handleUploadRef = async (file) => {
    if (!currentProject?.path) return
    const fd = new FormData()
    fd.append('project_path', currentProject.path)
    fd.append('file', file, file.name || 'voice_ref.wav')
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/upload-ref`, { method: 'POST', body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Reference audio upload failed'))
      setRefPath(data.path)
      setRefProbe(data)
      onRefreshProjects?.()
      onNotify?.(`Saved reference voice: ${data.name}`, 'success')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleTranscribeRef = async () => {
    if (!refPath) return
    setTranscribing(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/transcribe-ref`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: refPath,
          language: 'auto',
          ref_start_sec: refStartSec !== '' ? Number(refStartSec) : null,
          ref_end_sec: refEndSec !== '' ? Number(refEndSec) : null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Auto-transcribe failed'))
      setPromptText(data.text || '')
      onNotify?.(`Transcribed reference (${data.language || 'auto'} via ${data.model_used})`, 'success')
    } catch (err) {
      setError(err.message)
    } finally {
      setTranscribing(false)
    }
  }

  const handleSaveProfile = async (name) => {
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          reference_audio_path: refPath,
          prompt_text: promptText,
          style_prompt: stylePrompt,
          ref_start_sec: refStartSec !== '' ? Number(refStartSec) : null,
          ref_end_sec: refEndSec !== '' ? Number(refEndSec) : null,
          cfg_value: Number(cfgValue),
          inference_timesteps: Number(steps),
          mode,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not save voice profile'))
      await loadStatus()
      onNotify?.(`Saved voice profile: ${name}`, 'success')
    } catch (err) {
      setError(err.message)
    }
  }

  const handleApplyProfile = (p) => {
    setRefPath(p.reference_audio_path || '')
    setPromptText(p.prompt_text || '')
    setStylePrompt(p.style_prompt || '')
    setRefStartSec(p.ref_start_sec ?? '')
    setRefEndSec(p.ref_end_sec ?? '')
    setCfgValue(p.cfg_value ?? 2.0)
    setSteps(p.inference_timesteps ?? 10)
    const rawMode = p.mode || 'clone_controllable'
    const safeMode =
      !supportsRefClone && rawMode === 'clone_controllable'
        ? 'clone_ultimate'
        : !supportsVoiceDesign && rawMode === 'voice_design'
          ? 'tts'
          : rawMode
    setMode(safeMode)
    onNotify?.(`Loaded voice profile: ${p.name}`, 'success')
  }

  const handleDeleteProfile = async (id) => {
    await fetch(`${API_URL}/api/voxcpm2/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
    await loadStatus()
  }

  const handleGenerate = async () => {
    if (!text.trim()) {
      setError('Enter script text first.')
      return
    }
    if (!targetFolder) {
      setError('Open a project so Fstudio knows where to save generated audio.')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/voxcpm2/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.trim(),
          target_folder: targetFolder,
          filename: filename.trim(),
          model_id: modelId,
          mode,
          style_prompt: supportsVoiceDesign ? stylePrompt.trim() : '',
          reference_audio_path: refPath || null,
          prompt_text: promptText.trim(),
          ref_start_sec: refStartSec !== '' ? Number(refStartSec) : null,
          ref_end_sec: refEndSec !== '' ? Number(refEndSec) : null,
          preclean_reference: precleanRef,
          cfg_value: Number(cfgValue),
          inference_timesteps: Number(steps),
          normalize,
          denoise,
          retry_badcase: retryBadcase,
          retry_badcase_max_times: Number(retryMaxTimes) || 3,
          retry_badcase_ratio_threshold: Number(retryRatio) || 6.0,
          max_len: Number(maxLen) || 2048,
          seed: seed === '' ? -1 : Number(seed),
          pause_ms: Number(pauseMs),
          speed: Number(speed),
          output_format: outputFormat,
          output_mode: outputMode,
          chunk_chars: Number(chunkChars) || 160,
          compute_device: computeDevice,
          cpu_threads: Number(cpuThreads) || 0,
          low_vram_mode: lowVramMode,
          optimize,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(formatApiError(data, 'Could not start VoxCPM2 generation'))
      await loadJobs()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const isReady = Boolean(status?.engine_installed && installedModels.length > 0)
  const gpuVramGb = status?.gpu?.vram_mb ? Number((status.gpu.vram_mb / 1024).toFixed(1)) : 0
  const pauseTags = status?.pause_tags || DEFAULT_PAUSE_TAGS

  return (
    <>
      <ToolDeckShell
        title="VoxCPM2 Studio"
        subtitle="· 48kHz Studio TTS · Voice Design · Zero-Transcript & Ultimate Cloning"
        icon={AudioLines}
        iconClassName="text-accent"
        onClose={onClose}
        headerExtra={
          <div className="flex flex-wrap items-center gap-1.5">
            {installedModels.length > 0 && (
              <Select size="xs" value={modelId} onChange={(e) => setModelId(e.target.value)} title="Installed VoxCPM model">
                {installedModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Select>
            )}
            <Badge tone="accent" size="xxs">Apache 2.0</Badge>
            <Button size="xs" variant="subtle" icon={Download} onClick={() => setShowSetup((v) => !v)}>
              {isReady ? 'Models / Setup' : 'Install'}
            </Button>
            <IconButton size="xs" variant="ghost" icon={RefreshCw} label="Refresh status" onClick={() => { loadStatus(); loadJobs() }} />
          </div>
        }
      >
        <div className="space-y-3">
          {error && <Alert tone="error" compact>{error}</Alert>}

          {(!isReady || showSetup) && (
            <VoxCpmSetupCard
              status={status}
              installing={installing}
              onInstall={handleInstall}
              onSaveHfToken={async (tok) => {
                await fetch(`${API_URL}/api/voxcpm2/settings`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ hf_token: tok }),
                })
                await loadStatus()
                onNotify?.('Saved Hugging Face token', 'success')
              }}
              onUninstall={() => setConfirmUninstall(true)}
            />
          )}

          <VoxCpmScriptPanel
            text={text}
            setText={setText}
            speed={speed}
            scriptFiles={scriptFiles}
            pauseTags={pauseTags}
            audioFolders={audioFolders}
            targetFolder={targetFolder}
            setTargetFolder={setTargetFolder}
            filename={filename}
            setFilename={setFilename}
            isReady={isReady}
            submitting={submitting}
            onLoadProjectScript={handleLoadProjectScript}
            onGenerate={handleGenerate}
          />

          {/* Voice Cloning & Voice Design Panel */}
          <VoiceClonePanel
            projectPath={currentProject?.path || ''}
            mode={mode}
            setMode={setMode}
            supportsVoiceDesign={supportsVoiceDesign}
            supportsRefClone={supportsRefClone}
            stylePrompt={stylePrompt}
            setStylePrompt={setStylePrompt}
            refPath={refPath}
            setRefPath={setRefPath}
            refProbe={refProbe}
            promptText={promptText}
            setPromptText={setPromptText}
            refStartSec={refStartSec}
            setRefStartSec={setRefStartSec}
            refEndSec={refEndSec}
            setRefEndSec={setRefEndSec}
            precleanRef={precleanRef}
            setPrecleanRef={setPrecleanRef}
            audioFiles={audioFiles}
            profiles={status?.profiles || []}
            canAutoTranscribe={Boolean(status?.can_auto_transcribe_ref)}
            transcribing={transcribing}
            onUploadRefFile={handleUploadRef}
            onTranscribeRef={handleTranscribeRef}
            onSaveProfile={handleSaveProfile}
            onApplyProfile={handleApplyProfile}
            onDeleteProfile={handleDeleteProfile}
            onNotify={onNotify}
          />

          {/* Full Engine & 6GB VRAM Controls */}
          <VoxCpmControlsPanel
            cfgValue={cfgValue}
            setCfgValue={setCfgValue}
            steps={steps}
            setSteps={setSteps}
            normalize={normalize}
            setNormalize={setNormalize}
            denoise={denoise}
            setDenoise={setDenoise}
            retryBadcase={retryBadcase}
            setRetryBadcase={setRetryBadcase}
            retryMaxTimes={retryMaxTimes}
            setRetryMaxTimes={setRetryMaxTimes}
            retryRatio={retryRatio}
            setRetryRatio={setRetryRatio}
            maxLen={maxLen}
            setMaxLen={setMaxLen}
            seed={seed}
            setSeed={setSeed}
            speed={speed}
            setSpeed={setSpeed}
            pauseMs={pauseMs}
            setPauseMs={setPauseMs}
            outputFormat={outputFormat}
            setOutputFormat={setOutputFormat}
            outputMode={outputMode}
            setOutputMode={setOutputMode}
            chunkChars={chunkChars}
            setChunkChars={setChunkChars}
            computeDevice={computeDevice}
            setComputeDevice={setComputeDevice}
            cpuThreads={cpuThreads}
            setCpuThreads={setCpuThreads}
            lowVramMode={lowVramMode}
            setLowVramMode={setLowVramMode}
            optimize={optimize}
            setOptimize={setOptimize}
            gpuVramGb={gpuVramGb}
          />

          <VoxCpmJobsQueue
            jobs={jobs}
            onCancel={async (jid) => {
              await fetch(`${API_URL}/api/voxcpm2/cancel/${encodeURIComponent(jid)}`, { method: 'POST' }).catch(() => {})
              await loadJobs()
            }}
            onClear={async () => {
              await fetch(`${API_URL}/api/voxcpm2/jobs/clear`, { method: 'DELETE' }).catch(() => {})
              await loadJobs()
            }}
          />
        </div>
      </ToolDeckShell>

      <ConfirmDialog
        open={confirmUninstall}
        title="Uninstall VoxCPM2 Runtime & Models?"
        message={`This removes runtime/venv-voxcpm/ and downloaded VoxCPM models (~${formatGb(status?.disk_usage?.total_mb)}). Chatterbox & Voice Lite are NOT affected.`}
        confirmLabel="Uninstall VoxCPM2"
        tone="danger"
        onCancel={() => setConfirmUninstall(false)}
        onConfirm={async () => {
          setConfirmUninstall(false)
          await fetch(`${API_URL}/api/voxcpm2/uninstall?remove_models=true`, { method: 'DELETE' })
          await loadStatus()
          onNotify?.('Uninstalled VoxCPM2 runtime & models', 'info')
        }}
      />
    </>
  )
}
