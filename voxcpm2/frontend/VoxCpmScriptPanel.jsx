import { useRef } from 'react'
import { FileText, Sparkles } from 'lucide-react'
import { Badge, Button, FormField, Input, Panel, Select, Textarea } from '@fstudio/sdk'
import { estimateDuration } from './voxcpmUtils.js'

export default function VoxCpmScriptPanel({
  text,
  setText,
  speed,
  scriptFiles,
  pauseTags,
  audioFolders,
  targetFolder,
  setTargetFolder,
  filename,
  setFilename,
  isReady,
  submitting,
  onLoadProjectScript,
  onGenerate,
}) {
  const textRef = useRef(null)
  const estDur = estimateDuration(text, speed)

  const insertPauseTag = (tag) => {
    const el = textRef.current
    if (!el) {
      setText((prev) => `${prev} ${tag} `)
      return
    }
    const start = el.selectionStart ?? text.length
    const end = el.selectionEnd ?? text.length
    setText(`${text.slice(0, start)} ${tag} ${text.slice(end)}`)
    setTimeout(() => {
      el.focus()
      const pos = start + tag.length + 2
      el.setSelectionRange(pos, pos)
    }, 0)
  }

  return (
    <Panel className="p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5 text-accent" />
          Narration Script (30+ Languages · Smart Chunking)
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {scriptFiles.length > 0 && (
            <Select size="xs" value="" onChange={(e) => onLoadProjectScript?.(e.target.value)}>
              <option value="">Load project script…</option>
              {scriptFiles.map((s) => (
                <option key={s.path} value={s.path}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
          {estDur && <Badge tone="neutral" mono size="xxs">{estDur}</Badge>}
        </div>
      </div>

      <Textarea
        ref={textRef}
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Write or paste your script here… Supports 30+ languages and inline [pause 1s] cues for documentary pacing."
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-ink-muted">Insert pause:</span>
          {pauseTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => insertPauseTag(tag)}
              className="px-1.5 py-0.5 text-[10px] font-mono rounded-[var(--radius-xs)] border border-line bg-input text-ink-2 hover:text-accent hover:border-accent-border cursor-pointer"
            >
              {tag}
            </button>
          ))}
        </div>
        <span className="text-[10px] font-mono text-ink-muted">{text.trim().length} chars</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1 border-t border-line-subtle">
        <FormField label="Save Audio To" className="sm:col-span-5">
          <Select size="xs" fullWidth value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)}>
            {audioFolders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Output Filename" hint="Optional" className="sm:col-span-4">
          <Input
            size="xs"
            mono
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            placeholder="auto_from_script"
          />
        </FormField>
        <div className="sm:col-span-3 flex justify-end">
          <Button
            size="sm"
            variant="primary"
            icon={Sparkles}
            loading={submitting}
            disabled={!isReady || submitting || !text.trim()}
            onClick={onGenerate}
            className="w-full"
          >
            Generate 48kHz
          </Button>
        </div>
      </div>
    </Panel>
  )
}
