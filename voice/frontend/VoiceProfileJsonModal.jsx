import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookmarkPlus,
  Braces,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Eraser,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react'
import { Badge, Button, IconButton } from '@fstudio/sdk'
import {
  buildAiPromptTemplate,
  parseProfileJson,
  stringifyProfileJson,
} from './voiceProfileSchema.js'

export default function VoiceProfileJsonModal({
  open,
  currentSettings,
  activeProfile,
  onClose,
  onApplySettings,
  onSaveAsProfile,
  onNotify,
}) {
  const backdropDownRef = useRef(false)
  const [rawJson, setRawJson] = useState('')
  const [saving, setSaving] = useState(false)
  const [copiedKind, setCopiedKind] = useState('')

  useEffect(() => {
    if (!open) return
    setRawJson(
      stringifyProfileJson(currentSettings, {
        name: activeProfile?.name || 'Custom Voice Profile',
        description: activeProfile?.description || '',
      })
    )
    setCopiedKind('')
  }, [open, activeProfile?.id])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const parsed = useMemo(
    () => parseProfileJson(rawJson, currentSettings),
    [rawJson, currentSettings]
  )

  if (!open) return null

  const flashCopied = (kind, msg) => {
    setCopiedKind(kind)
    onNotify?.(msg, 'success')
    setTimeout(() => setCopiedKind((prev) => (prev === kind ? '' : prev)), 1800)
  }

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(rawJson)
      flashCopied('json', 'Voice JSON copied to clipboard')
    } catch {
      onNotify?.('Clipboard access blocked — select & press Ctrl+C', 'error')
    }
  }

  const handleCopyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAiPromptTemplate(currentSettings))
      flashCopied('ai', 'AI Prompt template copied — paste into Gemini or ChatGPT!')
    } catch {
      onNotify?.('Could not copy AI prompt', 'error')
    }
  }

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip) setRawJson(clip)
    } catch {
      onNotify?.('Click inside the editor and press Ctrl+V to paste', 'info')
    }
  }

  const handleFormat = () => {
    if (!parsed.ok) return
    setRawJson(JSON.stringify(parsed.profile, null, 2))
  }

  const handleReset = () => {
    setRawJson(
      stringifyProfileJson(currentSettings, {
        name: activeProfile?.name || 'Custom Voice Profile',
        description: activeProfile?.description || '',
      })
    )
  }

  const handleApplyOnly = () => {
    if (!parsed.ok) return
    onApplySettings?.(parsed.profile)
    onClose?.()
  }

  const handleSaveMaster = async (updateActive = false) => {
    if (!parsed.ok) return
    setSaving(true)
    try {
      await onSaveAsProfile?.(parsed.profile, updateActive ? activeProfile?.id || '' : '')
      onApplySettings?.(parsed.profile)
      onClose?.()
    } finally {
      setSaving(false)
    }
  }

  const lineCount = Math.max(1, rawJson.split('\n').length)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-6"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) {
          onClose?.()
        }
        backdropDownRef.current = false
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[var(--radius-md)] border border-line bg-surface shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-line-subtle flex items-center justify-between gap-2 bg-input">
          <div className="flex items-center gap-2 min-w-0">
            <Braces className="w-4 h-4 text-accent shrink-0" />
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-ink truncate">
                Voice Profile JSON Studio
              </h3>
              <p className="text-[10.5px] text-ink-muted truncate">
                Paste AI-generated JSON (Gemini / ChatGPT) to auto-configure Emotion, Pacing, Speed, Pitch &amp; Voice Body
              </p>
            </div>
          </div>
          <IconButton variant="ghost" size="xs" onClick={onClose} title="Close">
            <X className="w-4 h-4" />
          </IconButton>
        </div>

        {/* VS Code-style Toolbar */}
        <div className="px-3 py-2 border-b border-line-subtle bg-input/60 flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            icon={copiedKind === 'ai' ? Check : Sparkles}
            onClick={handleCopyAiPrompt}
            title="Copy a ready-made prompt for Gemini/ChatGPT so AI outputs this exact JSON format"
          >
            {copiedKind === 'ai' ? 'Prompt Copied' : 'Copy AI Prompt'}
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="xs"
            icon={copiedKind === 'json' ? Check : Copy}
            onClick={handleCopyJson}
          >
            {copiedKind === 'json' ? 'Copied' : 'Copy JSON'}
          </Button>
          <Button type="button" variant="subtle" size="xs" icon={ClipboardPaste} onClick={handlePaste}>
            Paste
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="xs"
            icon={Wand2}
            disabled={!parsed.ok}
            onClick={handleFormat}
          >
            Format
          </Button>
          <Button type="button" variant="subtle" size="xs" icon={RotateCcw} onClick={handleReset}>
            Current
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            icon={Eraser}
            onClick={() => setRawJson('')}
            className="ml-auto text-ink-muted hover:text-danger"
          >
            Clear
          </Button>
        </div>

        {/* Code Editor Area with Line Numbers */}
        <div className="flex-1 min-h-[260px] flex bg-[#0d1117] text-[#e6edf3] font-mono text-[12px] leading-5 overflow-hidden">
          <div
            aria-hidden="true"
            className="select-none px-2.5 py-3 text-right text-[#6e7681] bg-[#0a0d12] border-r border-white/10 overflow-hidden shrink-0"
          >
            {Array.from({ length: lineCount }, (_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          <textarea
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            spellCheck={false}
            placeholder='{\n  "schema": "fstudio.voice_profile.v1",\n  "name": "Deep Documentary",\n  "exaggeration": 0.42,\n  "cfg_weight": 0.34,\n  "speed": 0.94,\n  "pitch_semitones": -1.5,\n  "voice_body": "deep"\n}'
            className="flex-1 w-full h-full min-h-[260px] p-3 bg-transparent text-[#e6edf3] outline-none resize-none studio-scroll"
          />
        </div>

        {/* Live Validation & Preview Strip */}
        <div className="px-3.5 py-2 border-t border-line-subtle bg-input/70 space-y-1">
          {parsed.ok ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <span className="inline-flex items-center gap-1 text-accent font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Valid JSON ({parsed.recognizedCount} fields)
              </span>
              <Badge tone="neutral" mono size="xxs">
                Emotion {parsed.profile.exaggeration.toFixed(2)}
              </Badge>
              <Badge tone="neutral" mono size="xxs">
                Pacing {parsed.profile.cfg_weight.toFixed(2)}
              </Badge>
              <Badge tone="neutral" mono size="xxs">
                Speed {parsed.profile.speed.toFixed(2)}x
              </Badge>
              <Badge tone="accent" mono size="xxs">
                Pitch {parsed.profile.pitch_semitones >= 0 ? '+' : ''}
                {parsed.profile.pitch_semitones.toFixed(2)}st
              </Badge>
              <Badge tone="info" size="xxs">
                Body: {parsed.profile.voice_body}
              </Badge>
              <Badge tone="neutral" mono size="xxs">
                Pause {parsed.profile.pause_ms}ms
              </Badge>
            </div>
          ) : (
            <div className="flex items-start gap-1.5 text-[11px] text-danger">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="break-words">{parsed.error}</span>
            </div>
          )}
          {parsed.ok && parsed.warnings?.length > 0 && (
            <p className="text-[10px] text-warning">{parsed.warnings.join(' ')}</p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-2.5 border-t border-line-subtle bg-input flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="xs" onClick={onClose}>
            Close
          </Button>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              icon={Check}
              disabled={!parsed.ok || saving}
              onClick={handleApplyOnly}
            >
              Apply to Studio
            </Button>
            {activeProfile && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                loading={saving}
                disabled={!parsed.ok || saving}
                onClick={() => handleSaveMaster(true)}
                title={`Overwrite "${activeProfile.name}" with this JSON`}
              >
                Update &ldquo;{activeProfile.name}&rdquo;
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="xs"
              icon={BookmarkPlus}
              loading={saving}
              disabled={!parsed.ok || saving}
              onClick={() => handleSaveMaster(false)}
            >
              Save as Master Profile
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
