import { useEffect, useRef, useState } from 'react'
import {
  BookmarkPlus,
  Mic,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DropZone,
  FormField,
  IconButton,
  Input,
  Panel,
  Select,
  Textarea,
  rawFileUrl,
} from '@fstudio/sdk'
import { SYNTHESIS_MODES, VOICE_DESIGN_PRESETS } from './voxcpmUtils.js'

export default function VoiceClonePanel({
  projectPath,
  mode,
  setMode,
  supportsVoiceDesign = true,
  supportsRefClone = true,
  stylePrompt,
  setStylePrompt,
  refPath,
  setRefPath,
  refProbe,
  promptText,
  setPromptText,
  refStartSec,
  setRefStartSec,
  refEndSec,
  setRefEndSec,
  precleanRef,
  setPrecleanRef,
  audioFiles,
  profiles,
  canAutoTranscribe,
  transcribing,
  onUploadRefFile,
  onTranscribeRef,
  onSaveProfile,
  onApplyProfile,
  onDeleteProfile,
  onNotify,
}) {
  const fileInputRef = useRef(null)
  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const chunksRef = useRef([])

  useEffect(() => {
    return () => {
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.onstop = null
          recorderRef.current.stop()
        }
      } catch {
        // Ignore teardown errors
      }
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  const [dragActive, setDragActive] = useState(false)
  const [recording, setRecording] = useState(false)
  const [profileName, setProfileName] = useState('')
  const [showSaveProfile, setShowSaveProfile] = useState(false)

  const needsRef = mode === 'clone_controllable' || mode === 'clone_ultimate'
  const showStyle = supportsVoiceDesign && (mode === 'voice_design' || mode === 'clone_controllable')
  const needsTranscript = mode === 'clone_ultimate' || (!supportsRefClone && mode === 'clone_controllable')
  const activeModeObj = SYNTHESIS_MODES.find((m) => m.id === mode) || SYNTHESIS_MODES[0]
  const isModeSupported = (id) => {
    if (id === 'voice_design') return supportsVoiceDesign
    if (id === 'clone_controllable') return supportsRefClone
    return true
  }

  const toggleMicRecord = async () => {
    if (recording) {
      recorderRef.current?.stop()
      setRecording(false)
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onNotify?.('Browser microphone access is unavailable here. Use Upload or Voice Recorder.', 'error')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const mr = new MediaRecorder(stream)
      chunksRef.current = []
      mr.ondataavailable = (ev) => {
        if (ev.data?.size > 0) chunksRef.current.push(ev.data)
      }
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        streamRef.current = null
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' })
        const ext = (mr.mimeType || '').includes('ogg') ? '.ogg' : '.webm'
        const file = new File([blob], `mic_clone_${Date.now()}${ext}`, { type: blob.type })
        await onUploadRefFile?.(file)
      }
      recorderRef.current = mr
      mr.start()
      setRecording(true)
      onNotify?.('Recording reference voice… speak 6–15s cleanly, then click Stop.', 'info')
    } catch (err) {
      onNotify?.(`Microphone error: ${err.message}`, 'error')
    }
  }

  const handleDropRef = async (e) => {
    setDragActive(false)
    e.preventDefault()
    const studioRaw = e.dataTransfer.getData('application/x-fstudio-file')
    if (studioRaw) {
      try {
        const f = JSON.parse(studioRaw)
        if (f.kind === 'audio' && f.path) {
          setRefPath(f.path)
          return
        }
      } catch {
        // Fall through
      }
    }
    const localFile = e.dataTransfer.files?.[0]
    if (localFile && localFile.type.startsWith('audio/')) {
      await onUploadRefFile?.(localFile)
    }
  }

  const handleSaveCurrentProfile = async () => {
    const clean = profileName.trim()
    if (!clean || !refPath) return
    await onSaveProfile?.(clean)
    setProfileName('')
    setShowSaveProfile(false)
  }

  return (
    <Panel className="p-3 space-y-3">
      {/* Mode Selector Header */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
            <Wand2 className="w-3.5 h-3.5 text-accent" />
            Voice Mode &amp; Cloning Studio
          </span>
          <span className="text-[10.5px] text-ink-muted">{activeModeObj.hint}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {SYNTHESIS_MODES.map((m) => {
            const active = mode === m.id
            const supported = isModeSupported(m.id)
            return (
              <button
                key={m.id}
                type="button"
                disabled={!supported}
                title={supported ? m.hint : 'Only supported by VoxCPM2 (2B)'}
                onClick={() => supported && setMode(m.id)}
                className={`px-2 py-1.5 rounded-[var(--radius-xs)] border text-[11px] font-medium transition-colors text-center ${
                  !supported
                    ? 'border-line bg-input text-ink-muted opacity-45 cursor-not-allowed'
                    : active
                      ? 'border-accent bg-accent-soft text-accent cursor-pointer'
                      : 'border-line bg-input text-ink-2 hover:text-ink hover:border-line-strong cursor-pointer'
                }`}
              >
                {m.label}
                {!supported && <span className="ml-1 text-[9px] font-mono">(2B)</span>}
              </button>
            )
          })}
        </div>

        {(!supportsVoiceDesign || !supportsRefClone) && (
          <Alert tone="info" compact>
            <strong>VoxCPM 1.5 (800M) active:</strong> Runs fast on 6GB GPU! For voice cloning, use{' '}
            <strong>Ultimate Clone</strong> + <strong>Auto-Transcribe Ref</strong> (or type the clip&apos;s words).
            Style prompts &amp; zero-transcript cloning require VoxCPM2 (2B).
          </Alert>
        )}
      </div>

      {/* Saved Reusable Voice Profiles Bar */}
      {(profiles?.length > 0 || refPath) && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-line-subtle">
          <span className="text-[10px] font-medium text-ink-muted">Saved Voices:</span>
          {(profiles || []).map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-[var(--radius-xs)] border border-line bg-input px-2 py-0.5 text-[10.5px]"
            >
              <button
                type="button"
                onClick={() => onApplyProfile?.(p)}
                className="text-ink hover:text-accent cursor-pointer font-medium"
                title={`Load voice profile "${p.name}"`}
              >
                {p.name}
              </button>
              <button
                type="button"
                onClick={() => onDeleteProfile?.(p.id)}
                className="text-ink-muted hover:text-danger cursor-pointer"
                title="Delete profile"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
          {refPath && !showSaveProfile && (
            <Button size="xs" variant="subtle" icon={BookmarkPlus} onClick={() => setShowSaveProfile(true)}>
              Save Voice Profile
            </Button>
          )}
          {showSaveProfile && (
            <div className="flex items-center gap-1">
              <Input
                size="xs"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveCurrentProfile()}
                placeholder="Profile name (e.g. Main Narrator)"
                className="w-44"
              />
              <Button size="xs" variant="primary" disabled={!profileName.trim()} onClick={handleSaveCurrentProfile}>
                Save
              </Button>
              <IconButton size="xs" variant="ghost" icon={X} label="Cancel" onClick={() => setShowSaveProfile(false)} />
            </div>
          )}
        </div>
      )}

      {/* Voice Design / Controllable Style Description */}
      {showStyle && (
        <div className="space-y-1.5">
          <FormField
            label={mode === 'voice_design' ? 'Voice Design Description (Required for Custom Persona)' : 'Optional Style / Tone Direction (Combined with Cloned Voice)'}
            hint="Natural language"
          >
            <Input
              size="xs"
              fullWidth
              value={stylePrompt}
              onChange={(e) => setStylePrompt(e.target.value)}
              placeholder="e.g. A calm, deep male documentary narrator, slow pacing, warm studio tone"
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-1">
            {VOICE_DESIGN_PRESETS.map((vp) => (
              <button
                key={vp.label}
                type="button"
                onClick={() => setStylePrompt(vp.prompt)}
                className="px-2 py-0.5 text-[10px] rounded-[var(--radius-xs)] border border-line bg-input text-ink-2 hover:text-accent hover:border-accent-border cursor-pointer"
              >
                + {vp.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Reference Audio Cloning Controls */}
      {needsRef && (
        <div className="space-y-2.5 pt-1 border-t border-line-subtle">
          <DropZone
            active={dragActive}
            onDragOver={(e) => {
              e.preventDefault()
              setDragActive(true)
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDropRef}
            className="p-2.5 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-ink">
                Reference Voice Audio (5–20s clean speech recommended)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="xs"
                  variant={recording ? 'danger' : 'secondary'}
                  icon={recording ? Square : Mic}
                  disabled={!projectPath}
                  onClick={toggleMicRecord}
                >
                  {recording ? 'Stop Recording' : 'Record Mic'}
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={Upload}
                  disabled={!projectPath}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Upload Audio
                </Button>
                {refPath && (
                  <IconButton size="xs" variant="ghost" icon={Trash2} label="Clear reference" onClick={() => setRefPath('')} />
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) await onUploadRefFile?.(f)
                  }}
                />
              </div>
            </div>

            <Select
              size="xs"
              fullWidth
              value={refPath}
              onChange={(e) => setRefPath(e.target.value)}
            >
              <option value="">Select reference clip from project ({audioFiles.length}) or drag &amp; drop here…</option>
              {audioFiles.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.name} ({f.path.split('/').slice(1, -1).join('/') || 'Root'})
                </option>
              ))}
            </Select>

            {refPath && (
              <div className="space-y-1.5">
                <audio controls src={rawFileUrl(refPath)} className="w-full h-8" preload="metadata" />
                {refProbe && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    <Badge tone={refProbe.status === 'ok' ? 'accent' : 'warning'} mono size="xxs">
                      {refProbe.duration}s
                    </Badge>
                    <span className="text-ink-muted">{refProbe.message}</span>
                  </div>
                )}
              </div>
            )}
          </DropZone>

          {/* Reference Trim + Pre-Clean Row */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
            <FormField label="Trim Start (sec)" hint="Optional" className="sm:col-span-3">
              <Input
                size="xs"
                mono
                type="number"
                step="0.5"
                min={0}
                value={refStartSec}
                onChange={(e) => setRefStartSec(e.target.value)}
                placeholder="0.0"
              />
            </FormField>
            <FormField label="Trim End (sec)" hint="Optional" className="sm:col-span-3">
              <Input
                size="xs"
                mono
                type="number"
                step="0.5"
                min={0}
                value={refEndSec}
                onChange={(e) => setRefEndSec(e.target.value)}
                placeholder="Auto"
              />
            </FormField>
            <div className="sm:col-span-6 pb-1">
              <Checkbox
                label="FFmpeg Pre-Clean Reference (denoise + loudnorm)"
                checked={precleanRef}
                onChange={(e) => setPrecleanRef(e.target.checked)}
              />
            </div>
          </div>

          {/* Ultimate Cloning Verbatim Transcript */}
          {needsTranscript && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink">
                  Exact Transcript of Reference Audio (<code className="font-mono">prompt_text</code>)
                </span>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={Sparkles}
                  loading={transcribing}
                  disabled={!refPath || transcribing || !canAutoTranscribe}
                  onClick={onTranscribeRef}
                  title={
                    canAutoTranscribe
                      ? 'Auto-transcribe reference clip using local Whisper'
                      : 'Install Subtitle Studio + Whisper Small to auto-transcribe'
                  }
                >
                  Auto-Transcribe Ref
                </Button>
              </div>
              <Textarea
                rows={2}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="Type or Auto-Transcribe the exact words spoken inside the reference audio clip..."
              />
            </div>
          )}

          {mode === 'clone_controllable' && !refPath && (
            <Alert tone="info" compact>
              Tip: <strong>Clone (No Transcript)</strong> uses VoxCPM2&apos;s <code className="font-mono">reference_wav_path</code> — just drop any clean 6–15s voice clip and generate immediately!
            </Alert>
          )}
        </div>
      )}
    </Panel>
  )
}
