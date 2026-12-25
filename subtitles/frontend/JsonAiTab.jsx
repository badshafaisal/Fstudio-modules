import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignLeft,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  Eraser,
  FilePlus2,
  FileUp,
  History,
  Minimize2,
  Play,
  RotateCcw,
  Sparkles,
  TextSelect,
  Undo2,
  Upload,
  WrapText,
} from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import { Alert, Button } from '@fstudio/sdk'
import JsonCodeEditor, { parseJsonWithLocation } from './JsonCodeEditor.jsx'
import {
  buildEmptyPresetMeta,
  buildEmptyStyleV3,
  cloneRawStyle,
  PRESET_SCHEMA_VERSION,
  stripInternalStyleKeys,
} from './subtitleUtils.js'

const META_KEYS = new Set([
  'schema_version', 'id', 'uuid', 'name', 'category', 'role', 'tags', 'description',
  'is_builtin', 'is_favorite', 'sort_order', 'version', 'checksum', 'created_at', 'updated_at',
  'slug', 'revision_count', 'replace_existing',
])

function serializePresetJson(meta, style) {
  return JSON.stringify(
    {
      schema_version: PRESET_SCHEMA_VERSION,
      name: meta?.name ?? '',
      category: meta?.category ?? '',
      role: meta?.role ?? '',
      tags: Array.isArray(meta?.tags) ? meta.tags : [],
      description: meta?.description ?? '',
      config: stripInternalStyleKeys(style),
    },
    null,
    2
  )
}

function extractPresetFromParsed(parsed) {
  const target = Array.isArray(parsed) ? parsed[0] : Array.isArray(parsed?.presets) ? parsed.presets[0] : parsed
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    throw new Error('JSON must be a preset object or array of presets.')
  }
  const hasConfig = Object.prototype.hasOwnProperty.call(target, 'config')
  let rawConfig = {}
  if (hasConfig) {
    if (target.config === null || target.config === '') rawConfig = {}
    else if (typeof target.config === 'object' && !Array.isArray(target.config)) rawConfig = cloneRawStyle(target.config)
    else throw new Error('"config" must be a JSON object.')
  } else {
    const rest = {}
    for (const [k, v] of Object.entries(target)) {
      if (!META_KEYS.has(k)) rest[k] = v
    }
    rawConfig = cloneRawStyle(rest)
  }

  return {
    meta: {
      name: typeof target.name === 'string' ? target.name : target.name == null ? '' : String(target.name),
      category: typeof target.category === 'string' ? target.category : target.category == null ? '' : String(target.category),
      role: typeof target.role === 'string' ? target.role : target.role == null ? '' : String(target.role),
      tags: Array.isArray(target.tags) ? target.tags.map((t) => String(t)) : [],
      description: typeof target.description === 'string' ? target.description : target.description == null ? '' : String(target.description),
    },
    style: rawConfig,
  }
}

export default function JsonAiTab({
  presetId = null,
  revisionCount = 0,
  presetMode = 'standard',
  meta,
  style,
  styleSchema,
  onReplaceAllFromJson,
  onImportToDb,
  onRestoreRevision,
}) {
  const editorRef = useRef(null)
  const fileInputRef = useRef(null)
  const lastSyncedSignatureRef = useRef('')
  const undoStackRef = useRef([])
  const debounceRef = useRef(0)

  const [jsonText, setJsonText] = useState(() => serializePresetJson(meta, style))
  const [wordWrap, setWordWrap] = useState(false)
  const [autoSync, setAutoSync] = useState(true)
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [copiedKey, setCopiedKey] = useState('')
  const [importing, setImporting] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revisions, setRevisions] = useState([])
  const [loadingRev, setLoadingRev] = useState(false)

  const externalSerialized = useMemo(() => serializePresetJson(meta, style), [meta, style])

  // Sync editor when external state changes (Customize tab, + New, preset switch, revision restore),
  // WITHOUT clobbering the user's cursor/formatting while they type in this editor.
  useEffect(() => {
    if (externalSerialized === lastSyncedSignatureRef.current) return
    lastSyncedSignatureRef.current = externalSerialized
    setJsonText(externalSerialized)
  }, [externalSerialized])

  const validation = useMemo(() => parseJsonWithLocation(jsonText), [jsonText])

  const pushUndo = useCallback((prevText) => {
    const stack = undoStackRef.current
    if (stack[stack.length - 1] !== prevText) {
      stack.push(prevText)
      if (stack.length > 30) stack.shift()
    }
  }, [])

  const applyParsedToParent = useCallback(
    (parsedValue, quiet = false) => {
      try {
        const extracted = extractPresetFromParsed(parsedValue)
        lastSyncedSignatureRef.current = serializePresetJson(extracted.meta, extracted.style)
        onReplaceAllFromJson(extracted)
        if (!quiet) {
          setErr('')
          setMsg('Synced JSON to live preview & Customize tabs.')
        }
      } catch (e) {
        if (!quiet) setErr(e.message)
      }
    },
    [onReplaceAllFromJson]
  )

  const handleTextChange = useCallback(
    (next) => {
      setJsonText((prev) => {
        if (Math.abs(next.length - prev.length) > 8) pushUndo(prev)
        return next
      })
      setMsg('')
      setErr('')
      if (!autoSync) return
      window.clearTimeout(debounceRef.current)
      debounceRef.current = window.setTimeout(() => {
        const check = parseJsonWithLocation(next)
        if (check.ok) applyParsedToParent(check.value, true)
      }, 220)
    },
    [applyParsedToParent, autoSync, pushUndo]
  )

  useEffect(() => () => window.clearTimeout(debounceRef.current), [])

  const setWithUndo = (nextText, statusMsg = '') => {
    pushUndo(jsonText)
    setJsonText(nextText)
    setErr('')
    if (statusMsg) setMsg(statusMsg)
  }

  const handleFormat = () => {
    const check = parseJsonWithLocation(jsonText)
    if (!check.ok) {
      setErr(`Cannot format — Ln ${check.line}, Col ${check.col}: ${check.error}`)
      editorRef.current?.jumpToLine(check.line, check.col)
      return
    }
    setWithUndo(JSON.stringify(check.value, null, 2), 'Formatted (2 spaces).')
  }

  const handleMinify = () => {
    const check = parseJsonWithLocation(jsonText)
    if (!check.ok) {
      setErr(`Cannot minify — Ln ${check.line}, Col ${check.col}: ${check.error}`)
      return
    }
    setWithUndo(JSON.stringify(check.value), 'Minified JSON.')
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonText)
      setCopiedKey('json')
      setTimeout(() => setCopiedKey(''), 1600)
    } catch {
      editorRef.current?.selectAll()
      setErr('Clipboard blocked — selected all so you can press Ctrl+C.')
    }
  }

  const handlePaste = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      if (clip === undefined || clip === null) return
      setWithUndo(clip, 'Pasted from clipboard.')
      const check = parseJsonWithLocation(clip)
      if (check.ok && autoSync) applyParsedToParent(check.value, true)
      editorRef.current?.focus()
    } catch {
      editorRef.current?.focus()
      setErr('Clipboard read blocked by browser — press Ctrl+V inside the editor.')
    }
  }

  const handleClear = () => {
    setWithUndo('', 'Cleared editor (click Undo to restore).')
    editorRef.current?.focus()
  }

  const handleEmptyTemplate = () => {
    const blankMeta = buildEmptyPresetMeta()
    const blankStyle = buildEmptyStyleV3(styleSchema)
    if (presetMode === 'paragraph') {
      blankMeta.category = 'Full Paragraph'
      blankMeta.role = 'subtitle'
      blankStyle.pacing = {
        ...(blankStyle.pacing || {}),
        display_mode: 'paragraph_reveal',
        auto_fit_frame: true,
        max_lines: 12,
        paragraph_max_words: 65,
      }
      blankStyle.typography = {
        ...(blankStyle.typography || {}),
        text_align: 'justify',
        max_width_pct: 92,
      }
      blankStyle.layout = {
        ...(blankStyle.layout || {}),
        alignment: 5,
        pos_x: 0.5,
        pos_y: 0.5,
      }
    }
    const formatted = serializePresetJson(blankMeta, blankStyle)
    pushUndo(jsonText)
    lastSyncedSignatureRef.current = formatted
    setJsonText(formatted)
    onReplaceAllFromJson({ meta: blankMeta, style: blankStyle })
    setErr('')
    setMsg(
      presetMode === 'paragraph'
        ? 'Loaded Full-Screen Paragraph JSON template.'
        : 'Loaded empty Standard preset template (all fields blank).'
    )
  }

  const handleUndo = () => {
    const prev = undoStackRef.current.pop()
    if (prev === undefined) return
    setJsonText(prev)
    const check = parseJsonWithLocation(prev)
    if (check.ok && autoSync) applyParsedToParent(check.value, true)
    setMsg('Undid last editor action.')
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      setWithUndo(text, `Loaded ${file.name}.`)
      const check = parseJsonWithLocation(text)
      if (check.ok) applyParsedToParent(check.value, true)
      else setErr(`Loaded ${file.name}, but JSON has error at Ln ${check.line}: ${check.error}`)
    } catch {
      setErr('Could not read the selected .json file.')
    }
  }

  const handleDownloadJson = () => {
    const blob = new Blob([jsonText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(meta?.name || 'subtitle_preset').trim().replace(/\s+/g, '_').toLowerCase() || 'subtitle_preset'}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleCopyAiPrompt = async () => {
    try {
      const res = await fetch(`${API_URL}/api/subtitles/presets/schema?mode=${encodeURIComponent(presetMode)}`)
      const data = await res.json()
      const fullPrompt =
        data.ai_master_prompt ||
        `${data.ai_prompt_prefix || ''}${JSON.stringify(data.null_template || data.empty_template || data.example_preset, null, 2)}`
      await navigator.clipboard.writeText(fullPrompt)
      setCopiedKey('prompt')
      setErr('')
      setMsg(
        `Copied complete Gemini AI Prompt (${presetMode === 'paragraph' ? 'Paragraph' : 'Standard'} · all fields + null blueprint).`
      )
      setTimeout(() => setCopiedKey(''), 2000)
    } catch {
      setErr('Could not copy AI prompt to clipboard.')
    }
  }

  const handleApplyToEditor = () => {
    setErr('')
    setMsg('')
    const check = parseJsonWithLocation(jsonText)
    if (!check.ok) {
      setErr(`Ln ${check.line}, Col ${check.col}: ${check.error}`)
      editorRef.current?.jumpToLine(check.line, check.col)
      return
    }
    applyParsedToParent(check.value, false)
  }

  const handleImportDb = async () => {
    setErr('')
    setMsg('')
    const check = parseJsonWithLocation(jsonText)
    if (!check.ok) {
      setErr(`Fix JSON first — Ln ${check.line}, Col ${check.col}: ${check.error}`)
      editorRef.current?.jumpToLine(check.line, check.col)
      return
    }
    // Tag imported JSON cleanly for the active modal mode (Standard vs Full-Screen Paragraph)
    const normalizeForMode = (item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item
      const copy = structuredClone(item)
      const cfg = copy.config && typeof copy.config === 'object' ? copy.config : (copy.config = {})
      const pac = cfg.pacing && typeof cfg.pacing === 'object' ? cfg.pacing : (cfg.pacing = {})
      if (presetMode === 'paragraph') {
        pac.display_mode = 'paragraph_reveal'
        if (!String(copy.category || '').toLowerCase().includes('paragraph')) {
          copy.category = 'Full Paragraph'
        }
      } else if (pac.display_mode === 'paragraph_reveal') {
        pac.display_mode = 'chunk'
      }
      return copy
    }
    const payloadObj = Array.isArray(check.value)
      ? check.value.map(normalizeForMode)
      : Array.isArray(check.value?.presets)
      ? { ...check.value, presets: check.value.presets.map(normalizeForMode) }
      : normalizeForMode(check.value)

    setImporting(true)
    try {
      const res = await onImportToDb(JSON.stringify(payloadObj), replaceExisting)
      const count = res?.imported_count || 1
      setMsg(
        `Imported ${count} ${presetMode === 'paragraph' ? 'Full-Screen Paragraph' : 'Standard'} preset${count === 1 ? '' : 's'} into DB.`
      )
    } catch (e) {
      setErr(e.message)
    } finally {
      setImporting(false)
    }
  }

  const toggleHistory = async () => {
    if (!presetId) return
    const next = !historyOpen
    setHistoryOpen(next)
    if (!next) return
    setLoadingRev(true)
    try {
      const res = await fetch(`${API_URL}/api/subtitles/presets/${presetId}/revisions`)
      const data = await res.json().catch(() => ({}))
      setRevisions(Array.isArray(data.revisions) ? data.revisions : [])
    } catch {
      setRevisions([])
    } finally {
      setLoadingRev(false)
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2">
      {/* Toolbar: VS Code Editing Controls + File & AI Actions */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-1.5 rounded-[var(--radius-sm)] border border-line-subtle bg-surface px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          <Button variant="ghost" size="xs" icon={AlignLeft} onClick={handleFormat} title="Format JSON (Ctrl+Shift+F)">
            Format
          </Button>
          <Button variant="ghost" size="xs" icon={Minimize2} onClick={handleMinify} title="Minify JSON to one line">
            Minify
          </Button>
          <Button variant="ghost" size="xs" icon={copiedKey === 'json' ? Check : Copy} onClick={handleCopy} title="Copy JSON">
            {copiedKey === 'json' ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="ghost" size="xs" icon={ClipboardPaste} onClick={handlePaste} title="Paste JSON from clipboard">
            Paste
          </Button>
          <Button variant="ghost" size="xs" icon={TextSelect} onClick={() => editorRef.current?.selectAll()} title="Select all">
            Select
          </Button>
          <Button
            variant="ghost"
            size="xs"
            icon={Undo2}
            disabled={undoStackRef.current.length === 0}
            onClick={handleUndo}
            title="Undo last editor action"
          >
            Undo
          </Button>
          <Button variant="ghost" size="xs" icon={FilePlus2} onClick={handleEmptyTemplate} title="Fill blank v3 template (all values empty)">
            Empty
          </Button>
          <Button variant="ghost" size="xs" icon={Eraser} onClick={handleClear} title="Clear editor text">
            Clear
          </Button>
          <Button
            variant={wordWrap ? 'subtle' : 'ghost'}
            size="xs"
            icon={WrapText}
            onClick={() => setWordWrap((v) => !v)}
            className={wordWrap ? 'text-accent' : ''}
            title="Toggle word wrap"
          >
            Wrap
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-0.5">
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
          <Button variant="ghost" size="xs" icon={FileUp} onClick={() => fileInputRef.current?.click()} title="Open local .json file">
            Open
          </Button>
          <Button variant="ghost" size="xs" icon={Download} onClick={handleDownloadJson} title="Download as .json">
            Export
          </Button>
          <Button
            variant="subtle"
            size="xs"
            icon={copiedKey === 'prompt' ? Check : Sparkles}
            onClick={handleCopyAiPrompt}
            title={`Copy complete Gemini AI Designer Prompt with all fields, ranges, enums & all-null JSON blueprint for ${presetMode === 'paragraph' ? 'Full-Screen Paragraph' : 'Standard (1–10w)'} mode`}
          >
            {copiedKey === 'prompt'
              ? 'Copied Prompt'
              : presetMode === 'paragraph'
              ? 'AI Prompt (Paragraph)'
              : 'AI Prompt (Standard)'}
          </Button>
          {presetId && (
            <Button
              variant={historyOpen ? 'subtle' : 'ghost'}
              size="xs"
              icon={History}
              onClick={toggleHistory}
              className={historyOpen ? 'text-accent' : ''}
              title="View saved DB revision snapshots"
            >
              History{revisionCount > 0 ? ` (${revisionCount})` : ''}
            </Button>
          )}
        </div>
      </div>

      {/* Optional DB Revision History Drawer */}
      {historyOpen && presetId && (
        <div className="shrink-0 rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-2 space-y-1 max-h-[128px] studio-scroll">
          <div className="text-[10px] font-medium text-ink-2">Saved Revisions (auto-captured on each update)</div>
          {loadingRev ? (
            <div className="text-[10px] text-ink-muted">Loading history...</div>
          ) : revisions.length === 0 ? (
            <div className="text-[10px] text-ink-muted">No previous revisions yet.</div>
          ) : (
            revisions.map((rev) => (
              <div
                key={rev.id}
                className="flex items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2 py-1 text-[10px]"
              >
                <div className="min-w-0 truncate">
                  <span className="font-mono text-accent">v{rev.version}</span>{' '}
                  <span className="text-ink font-medium">{rev.name}</span>{' '}
                  <span className="text-ink-muted">· {rev.note || 'Snapshot'} · {rev.created_at}</span>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={RotateCcw}
                  onClick={async () => {
                    if (!onRestoreRevision) return
                    const restored = await onRestoreRevision(presetId, rev.id)
                    if (restored) {
                      onReplaceAllFromJson({
                        meta: {
                          name: restored.name || '',
                          category: restored.category || '',
                          role: restored.role || '',
                          tags: restored.tags || [],
                          description: restored.description || '',
                        },
                        style: cloneRawStyle(restored.config),
                      })
                      setMsg(`Restored v${rev.version}.`)
                      setHistoryOpen(false)
                    }
                  }}
                >
                  Restore
                </Button>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tall VS Code-Style Code Editor */}
      <JsonCodeEditor
        ref={editorRef}
        value={jsonText}
        onChange={handleTextChange}
        onFormat={handleFormat}
        wordWrap={wordWrap}
        validation={validation}
        minHeightClass="min-h-[300px]"
      />

      {/* Bottom Sync & DB Import Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="xs" icon={Play} onClick={handleApplyToEditor} title="Sync current JSON to preview & Customize tabs">
            Apply to Preview
          </Button>
          <Button variant="primary" size="xs" icon={Upload} loading={importing} onClick={handleImportDb} title="Validate & import single preset or array into SQLite DB">
            Import to DB
          </Button>
          <label className="inline-flex items-center gap-1 text-[10px] text-ink-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
              className="accent-current cursor-pointer"
            />
            <span>Auto-sync</span>
          </label>
          <label className="inline-flex items-center gap-1 text-[10px] text-ink-2 cursor-pointer select-none" title="Overwrite existing preset with the same name instead of creating a numbered copy">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="accent-current cursor-pointer"
            />
            <span>Replace same name</span>
          </label>
        </div>

        {msg && <span className="text-[10px] text-accent truncate">{msg}</span>}
      </div>

      {err && (
        <Alert tone="error" compact className="shrink-0">
          {err}
        </Alert>
      )}
    </div>
  )
}
