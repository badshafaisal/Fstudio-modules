import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Square,
  Volume2,
} from 'lucide-react'
import {
  API_URL,
  Alert,
  Badge,
  Button,
  Checkbox,
  IconButton,
  Input,
  PillTabs,
  Select,
  ToolDeckShell,
} from '@fstudio/sdk'
import PolishSettingsPanel from './PolishSettingsPanel.jsx'
import RecentTakesList from './RecentTakesList.jsx'
import TeleprompterPane from './TeleprompterPane.jsx'
import WaveformTrimPlayer from './WaveformTrimPlayer.jsx'
import {
  DEFAULT_DSP,
  collectAudioDestinations,
  collectAudioFiles,
  collectScriptFiles,
  deriveScriptTitleStem,
  findDefaultVoiceFolder,
  formatBytes,
  formatTime,
} from './recorderConstants.js'
import { useAudioRecorder } from './useAudioRecorder.js'

const VIEW_TABS = [
  { id: 'record', label: 'Record Voiceover', icon: Mic },
  { id: 'edit', label: 'Edit / Polish Audio', icon: Sliders },
]

export default function VoiceRecorderDeck({
  currentProject,
  droppedFile,
  onDropFile,
  onClose,
  onRefreshProjects,
  onNotify,
}) {
  const rec = useAudioRecorder()
  const meterCanvasRef = useRef(null)

  const [tab, setTab] = useState('record')

  // Teleprompter + smart filename state
  const scriptFiles = useMemo(() => collectScriptFiles(currentProject), [currentProject])
  const audioFiles = useMemo(() => collectAudioFiles(currentProject), [currentProject])
  const destinations = useMemo(() => collectAudioDestinations(currentProject), [currentProject])
  const defaultDest = useMemo(() => findDefaultVoiceFolder(currentProject), [currentProject])

  const [selectedScriptPath, setSelectedScriptPath] = useState('')
  const [scriptText, setScriptText] = useState('')
  const [namingSource, setNamingSource] = useState('auto')
  const [filename, setFilename] = useState('voice_take')
  const [filenameManual, setFilenameManual] = useState(false)
  const [targetFolder, setTargetFolder] = useState('')
  const [subfolder, setSubfolder] = useState('')

  // Format, bit depth & DSP options (shared across Record and Edit/Polish)
  const [format, setFormat] = useState('wav')
  const [bitDepth, setBitDepth] = useState('24')
  const [sampleRate, setSampleRate] = useState(48000)
  const [channels, setChannels] = useState('mono')
  const [dsp, setDsp] = useState(DEFAULT_DSP)
  const [keepRawBackup, setKeepRawBackup] = useState(false)

  // Trim & save state
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(0)
  const [saving, setSaving] = useState(false)
  const [savedTakes, setSavedTakes] = useState([])
  const [actionError, setActionError] = useState('')

  // Existing audio edit mode
  const [editSourcePath, setEditSourcePath] = useState('')
  const [editName, setEditName] = useState('')
  const [editResult, setEditResult] = useState(null)

  // Reset folder default when project switches
  useEffect(() => {
    setTargetFolder(defaultDest)
    setSelectedScriptPath('')
    setEditSourcePath('')
    setEditResult(null)
    setActionError('')
  }, [currentProject?.path, defaultDest])

  // Accept audio or script drops directly from Media Bin
  useEffect(() => {
    if (!droppedFile) return
    if (droppedFile.kind === 'audio') {
      setTab('edit')
      setEditSourcePath(droppedFile.path)
      setEditName(droppedFile.name.replace(/\.[^.]+$/, '') + '_polished')
      onDropFile?.(null)
    } else if (droppedFile.kind === 'text' || droppedFile.kind === 'subtitle') {
      setTab('record')
      setSelectedScriptPath(droppedFile.path)
      fetch(`${API_URL}/api/projects/raw?path=${encodeURIComponent(droppedFile.path)}`)
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => {
          if (txt) setScriptText(txt)
        })
        .catch(() => {})
      onDropFile?.(null)
    }
  }, [droppedFile, onDropFile])

  // Sync trim range when a new recording finishes
  useEffect(() => {
    if (rec.status === 'recorded') {
      setTrimStart(0)
      setTrimEnd(rec.recordedDuration)
    }
  }, [rec.recordedDuration, rec.status])

  // Keep FLAC bit depth compatible (FLAC supports 16/24, not 32f)
  const handleFormatChange = (nextFmt) => {
    setFormat(nextFmt)
    if (nextFmt === 'flac' && bitDepth === '32f') {
      setBitDepth('24')
    }
  }

  // Smart auto-rename from teleprompter filename or first line
  const selectedScriptObj = useMemo(
    () => scriptFiles.find((f) => f.path === selectedScriptPath) || null,
    [scriptFiles, selectedScriptPath]
  )
  useEffect(() => {
    if (filenameManual) return
    if (!selectedScriptObj && !scriptText.trim()) return
    const derived = deriveScriptTitleStem(selectedScriptObj, scriptText, namingSource)
    if (derived) setFilename(derived)
  }, [filenameManual, namingSource, scriptText, selectedScriptObj])

  const handleForceSyncFilename = () => {
    const derived = deriveScriptTitleStem(selectedScriptObj, scriptText, namingSource)
    setFilenameManual(false)
    setFilename(derived || 'voice_take')
  }

  // Draw live waveform during recording
  useEffect(() => {
    const canvas = meterCanvasRef.current
    if (!canvas) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const w = canvas.clientWidth || 360
    const h = canvas.clientHeight || 48
    canvas.width = w * dpr
    canvas.height = h * dpr
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)

    const cs = getComputedStyle(document.documentElement)
    const accent = cs.getPropertyValue('--accent').trim() || '#22d3c5'
    const danger = cs.getPropertyValue('--danger').trim() || '#f67373'
    const muted = cs.getPropertyValue('--text-muted').trim() || '#686875'

    ctx.clearRect(0, 0, w, h)
    const peaks = rec.livePeaks
    if (peaks.length === 0) {
      ctx.strokeStyle = muted
      ctx.globalAlpha = 0.35
      ctx.beginPath()
      ctx.moveTo(0, h / 2)
      ctx.lineTo(w, h / 2)
      ctx.stroke()
      return
    }
    const step = w / 120
    peaks.forEach((p, idx) => {
      const x = w - (peaks.length - idx) * step
      if (x < 0) return
      const bh = Math.max(3, p * (h - 8))
      ctx.fillStyle = p > 0.92 ? danger : accent
      ctx.fillRect(x, (h - bh) / 2, Math.max(1.5, step - 1), bh)
    })
  }, [rec.livePeaks])

  const handleSaveTake = async () => {
    if (!rec.recordedBlob || !currentProject) return
    setSaving(true)
    setActionError('')
    try {
      const ext = rec.recordedBlob.type.includes('ogg') ? '.ogg' : rec.recordedBlob.type.includes('mp4') ? '.m4a' : '.webm'
      const fd = new FormData()
      fd.append('audio_file', rec.recordedBlob, `capture${ext}`)
      fd.append('target_folder', targetFolder || currentProject.path)
      fd.append('create_subfolder', subfolder.trim())
      fd.append('filename', filename.trim() || 'voice_take')
      fd.append('format', format)
      fd.append('bit_depth', bitDepth)
      fd.append('sample_rate', String(sampleRate))
      fd.append('channels', channels)
      fd.append('keep_raw_backup', String(Boolean(keepRawBackup)))
      fd.append(
        'dsp_json',
        JSON.stringify({
          ...dsp,
          trim_start_sec: trimStart,
          trim_end_sec: trimEnd > trimStart + 0.05 && trimEnd < rec.recordedDuration - 0.05 ? trimEnd : null,
        })
      )

      const res = await fetch(`${API_URL}/api/recorder/save`, { method: 'POST', body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Failed to save recording')

      setSavedTakes((prev) => [data, ...prev].slice(0, 10))
      onNotify?.(`Saved: ${data.name} (${data.format_label})`, 'success')
      await onRefreshProjects?.()
      rec.discardTake()
    } catch (err) {
      setActionError(err.message)
      onNotify?.(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleProcessExisting = async () => {
    if (!editSourcePath || !currentProject) return
    setSaving(true)
    setActionError('')
    setEditResult(null)
    try {
      const res = await fetch(`${API_URL}/api/recorder/process-existing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_path: editSourcePath,
          target_folder: targetFolder || '',
          filename: editName.trim(),
          format: format === 'raw_capture' ? 'wav' : format,
          bit_depth: bitDepth,
          sample_rate: sampleRate,
          channels,
          dsp,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Audio processing failed')
      setEditResult(data)
      setSavedTakes((prev) => [data, ...prev].slice(0, 10))
      onNotify?.(`Processed: ${data.name}`, 'success')
      await onRefreshProjects?.()
    } catch (err) {
      setActionError(err.message)
      onNotify?.(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const isBusyMic = rec.status === 'recording' || rec.status === 'paused' || rec.status === 'countdown'
  const meterPct = Math.max(0, Math.min(100, ((rec.levelDb + 60) / 60) * 100))

  const allFolderOptions = useMemo(() => {
    const list = [...destinations]
    if (defaultDest && !list.some((o) => o.path === defaultDest)) {
      list.unshift({ label: `${defaultDest.replace(`${currentProject?.path || ''}/`, '')} (auto-create)`, path: defaultDest })
    }
    return list
  }, [currentProject?.path, defaultDest, destinations])

  return (
    <ToolDeckShell
      title="Voice Recorder"
      subtitle="· Mic Studio · Teleprompter · FFmpeg Polish"
      icon={Mic}
      iconClassName="text-accent"
      onClose={onClose}
      headerExtra={
        <div className="flex items-center gap-2">
          <PillTabs segmented options={VIEW_TABS} value={tab} onChange={setTab} />
          <Select
            size="xs"
            value={rec.deviceId}
            disabled={isBusyMic}
            onChange={(e) => rec.setDeviceId(e.target.value)}
            className="max-w-[180px]"
            title="Select microphone input"
          >
            {rec.devices.length === 0 ? (
              <option value="">Default Microphone</option>
            ) : (
              rec.devices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Microphone ${idx + 1}`}
                </option>
              ))
            )}
          </Select>
          <IconButton size="xs" icon={RefreshCw} label="Refresh microphones" onClick={rec.refreshDevices} />
        </div>
      }
    >
      <div className="space-y-3">
        {(rec.error || actionError) && (
          <Alert tone="error" compact>
            {rec.error || actionError}
          </Alert>
        )}

        {tab === 'record' ? (
          <>
            {/* 1. Mini Teleprompter */}
            <TeleprompterPane
              scriptFiles={scriptFiles}
              selectedScriptPath={selectedScriptPath}
              onSelectScriptPath={(path) => {
                setSelectedScriptPath(path)
                setFilenameManual(false)
              }}
              scriptText={scriptText}
              onChangeScriptText={setScriptText}
              namingSource={namingSource}
              onChangeNamingSource={(val) => {
                setNamingSource(val)
                setFilenameManual(false)
              }}
              isRecording={rec.status === 'recording'}
              onSyncFilename={handleForceSyncFilename}
            />

            {/* 2. Recording Transport & Live Meter */}
            <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {rec.status === 'idle' && (
                    <Button variant="primary" size="sm" icon={Mic} onClick={rec.startRecording}>
                      Start Recording
                    </Button>
                  )}
                  {rec.status === 'countdown' && (
                    <Button variant="danger" size="sm" icon={Square} onClick={rec.stopRecording}>
                      Starting in {rec.countdownSec}… (Cancel)
                    </Button>
                  )}
                  {(rec.status === 'recording' || rec.status === 'paused') && (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={rec.status === 'paused' ? Play : Pause}
                        onClick={rec.pauseOrResume}
                      >
                        {rec.status === 'paused' ? 'Resume' : 'Pause'}
                      </Button>
                      <Button variant="danger" size="sm" icon={Square} onClick={rec.stopRecording}>
                        Stop &amp; Preview
                      </Button>
                    </>
                  )}
                  {rec.status === 'recorded' && (
                    <>
                      <Button variant="secondary" size="sm" icon={RotateCcw} onClick={rec.discardTake}>
                        Retake
                      </Button>
                      <Badge tone="accent" size="sm">
                        Ready to Save
                      </Badge>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                  <Checkbox
                    label="3s Countdown"
                    checked={rec.countdownEnabled}
                    onChange={(e) => rec.setCountdownEnabled(e.target.checked)}
                  />
                  <Checkbox
                    label="Studio Raw Mic"
                    checked={rec.studioRawMic}
                    onChange={(e) => rec.setStudioRawMic(e.target.checked)}
                    title="Disables browser WebRTC noise suppression & AGC for cleaner raw capture"
                  />
                  <span className="font-mono text-sm font-semibold text-ink px-2 py-0.5 rounded-[var(--radius-xs)] bg-input border border-line-subtle">
                    {formatTime(rec.status === 'recorded' ? rec.recordedDuration : rec.elapsedSec)}
                  </span>
                </div>
              </div>

              {/* Live Meter & Rolling Waveform */}
              {rec.status !== 'recorded' ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[10px] font-mono text-ink-2">
                    <Volume2 className="w-3.5 h-3.5 text-accent shrink-0" />
                    <div className="flex-1 h-2 rounded-full bg-input overflow-hidden border border-line-subtle">
                      <div
                        className="h-full transition-all duration-75"
                        style={{
                          width: `${meterPct}%`,
                          backgroundColor: rec.levelDb > -2 ? 'var(--danger)' : rec.levelDb > -10 ? 'var(--warning)' : 'var(--accent)',
                        }}
                      />
                    </div>
                    <span className="w-14 text-right">{rec.levelDb.toFixed(0)} dBFS</span>
                    {rec.peakClipped && <Badge tone="danger" size="xxs">CLIP</Badge>}
                  </div>
                  <canvas
                    ref={meterCanvasRef}
                    className="w-full h-[46px] rounded-[var(--radius-xs)] bg-input border border-line-subtle block"
                  />
                </div>
              ) : (
                <WaveformTrimPlayer
                  audioUrl={rec.recordedUrl}
                  duration={rec.recordedDuration}
                  peaks={rec.recordedPeaks}
                  trimStart={trimStart}
                  trimEnd={trimEnd}
                  onChangeTrim={(s, e) => {
                    setTrimStart(s)
                    setTrimEnd(e)
                  }}
                />
              )}
            </div>
          </>
        ) : (
          /* Edit / Polish Existing Project Audio Sub-Tab */
          <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 space-y-2.5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <label className="space-y-0.5 text-[10px] text-ink-2">
                <span>Select Audio File from Project (or drag &amp; drop)</span>
                <Select
                  size="xs"
                  value={editSourcePath}
                  onChange={(e) => {
                    const p = e.target.value
                    setEditSourcePath(p)
                    const f = audioFiles.find((x) => x.path === p)
                    if (f) setEditName(f.name.replace(/\.[^.]+$/, '') + '_polished')
                  }}
                  className="w-full"
                >
                  <option value="">Choose audio file…</option>
                  {audioFiles.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.name} ({formatBytes(f.size)})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="space-y-0.5 text-[10px] text-ink-2">
                <span>Output Filename (never overwrites)</span>
                <Input
                  size="xs"
                  mono
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="voice_polished"
                />
              </label>
            </div>

            {editSourcePath && (
              <audio
                controls
                src={`${API_URL}/api/projects/raw?path=${encodeURIComponent(editSourcePath)}`}
                className="w-full h-9"
              />
            )}

            {editResult && (
              <Alert tone="success" compact>
                Saved <strong>{editResult.name}</strong> ({editResult.format_label} · {editResult.dsp_applied.join(', ')})
              </Alert>
            )}
          </div>
        )}

        {/* 3. Shared Format, Bit Depth & Audio Polish Controls */}
        <PolishSettingsPanel
          format={format}
          onChangeFormat={handleFormatChange}
          bitDepth={bitDepth}
          onChangeBitDepth={setBitDepth}
          sampleRate={sampleRate}
          onChangeSampleRate={setSampleRate}
          channels={channels}
          onChangeChannels={setChannels}
          dsp={dsp}
          onChangeDsp={setDsp}
          keepRawBackup={keepRawBackup}
          onChangeKeepRawBackup={setKeepRawBackup}
          showBackupOption={tab === 'record'}
        />

        {/* 4. Save Bar */}
        <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[160px] space-y-0.5 text-[10px] text-ink-2">
            <span>Save Folder</span>
            <Select size="xs" value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)} className="w-full">
              {allFolderOptions.map((o) => (
                <option key={o.path} value={o.path}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>

          {tab === 'record' && (
            <>
              <label className="w-28 space-y-0.5 text-[10px] text-ink-2">
                <span>+Subfolder</span>
                <Input size="xs" mono value={subfolder} onChange={(e) => setSubfolder(e.target.value)} placeholder="optional" />
              </label>

              <label className="flex-1 min-w-[180px] space-y-0.5 text-[10px] text-ink-2">
                <span>Filename (auto-numbered · Bangla/EN ok)</span>
                <Input
                  size="xs"
                  value={filename}
                  onChange={(e) => {
                    setFilenameManual(true)
                    setFilename(e.target.value)
                  }}
                  placeholder="voice_take"
                />
              </label>

              <Button
                variant="primary"
                size="sm"
                icon={Save}
                loading={saving}
                disabled={saving || rec.status !== 'recorded' || !currentProject}
                onClick={handleSaveTake}
              >
                Save Recording
              </Button>
            </>
          )}

          {tab === 'edit' && (
            <Button
              variant="primary"
              size="sm"
              icon={Sliders}
              loading={saving}
              disabled={saving || !editSourcePath || !currentProject}
              onClick={handleProcessExisting}
            >
              Apply &amp; Save Copy
            </Button>
          )}
        </div>

        {/* 5. Recent Saved Takes */}
        <RecentTakesList takes={savedTakes} />
      </div>
    </ToolDeckShell>
  )
}
