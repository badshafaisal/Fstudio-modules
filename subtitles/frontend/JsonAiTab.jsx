import { useEffect, useState } from 'react'
import { Check, Copy, Download, Sparkles, Upload } from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import { Alert, Button } from '@fstudio/sdk'
import { normalizeStyleV3, PRESET_SCHEMA_VERSION } from './subtitleUtils.js'

export default function JsonAiTab({
  meta,
  style,
  schemaDefaults,
  onReplaceAllFromJson,
  onImportToDb,
}) {
  const [jsonText, setJsonText] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    const cleanConfig = { ...style }
    delete cleanConfig.preset_id
    delete cleanConfig.preset_name
    const clean = {
      schema_version: PRESET_SCHEMA_VERSION,
      name: meta.name || 'Custom Style',
      category: meta.category || 'Custom',
      role: meta.role || 'subtitle',
      tags: meta.tags || [],
      description: meta.description || '',
      config: cleanConfig,
    }
    setJsonText(JSON.stringify(clean, null, 2))
  }, [meta.category, meta.description, meta.name, meta.role, meta.tags, style])

  const handleApplyToEditor = () => {
    setErr('')
    setMsg('')
    try {
      const parsed = JSON.parse(jsonText)
      const target = Array.isArray(parsed) ? parsed[0] : parsed.presets?.[0] || parsed
      if (!target || typeof target !== 'object') {
        throw new Error('JSON must be a preset object or array.')
      }
      onReplaceAllFromJson({
        meta: {
          name: target.name || meta.name,
          category: target.category || meta.category,
          role: target.role || meta.role,
          tags: Array.isArray(target.tags) ? target.tags : meta.tags,
          description: target.description ?? meta.description,
        },
        style: normalizeStyleV3(target.config || target, schemaDefaults),
      })
      setMsg('Applied JSON to live editor preview (extra keys preserved).')
    } catch (e) {
      setErr(e.message)
    }
  }

  const handleImportDb = async () => {
    setErr('')
    setMsg('')
    setImporting(true)
    try {
      const res = await onImportToDb(jsonText, true)
      setMsg(`Imported ${res?.imported_count || 1} preset(s) into SQLite DB!`)
    } catch (e) {
      setErr(e.message)
    } finally {
      setImporting(false)
    }
  }

  const handleCopyAiPrompt = async () => {
    try {
      const res = await fetch(`${API_URL}/api/subtitles/presets/schema`)
      const data = await res.json()
      const fullPrompt = `${data.ai_prompt_prefix}${JSON.stringify(data.example_preset, null, 2)}`
      await navigator.clipboard.writeText(fullPrompt)
      setCopiedPrompt(true)
      setTimeout(() => setCopiedPrompt(false), 1800)
    } catch {
      setErr('Could not copy AI prompt to clipboard.')
    }
  }

  const handleDownloadJson = () => {
    const blob = new Blob([jsonText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(meta.name || 'subtitle_preset').replace(/\s+/g, '_').toLowerCase()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] text-ink-2">
          Edit or paste AI-generated <code className="font-mono text-ink">{PRESET_SCHEMA_VERSION}</code> JSON (single preset or array)
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="subtle" size="xs" icon={copiedPrompt ? Check : Sparkles} onClick={handleCopyAiPrompt}>
            {copiedPrompt ? 'Copied AI Prompt!' : 'Copy AI Prompt'}
          </Button>
          <Button variant="ghost" size="xs" icon={Copy} onClick={() => navigator.clipboard?.writeText(jsonText)}>
            Copy
          </Button>
          <Button variant="ghost" size="xs" icon={Download} onClick={handleDownloadJson}>
            Export .json
          </Button>
        </div>
      </div>

      <textarea
        value={jsonText}
        onChange={(e) => setJsonText(e.target.value)}
        rows={11}
        spellCheck={false}
        className="w-full rounded-[var(--radius-xs)] border border-line-subtle bg-input p-2.5 font-mono text-[11px] text-ink studio-scroll focus:outline-none focus:border-accent"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size="xs" onClick={handleApplyToEditor}>
            Preview JSON
          </Button>
          <Button variant="primary" size="xs" icon={Upload} loading={importing} onClick={handleImportDb}>
            Import JSON to DB
          </Button>
        </div>
        {msg && <span className="text-[11px] text-accent">{msg}</span>}
      </div>
      {err && <Alert tone="error" compact>{err}</Alert>}
    </div>
  )
}
