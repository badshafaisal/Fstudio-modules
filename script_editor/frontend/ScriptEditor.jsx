import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Loader2,
  Minus,
  Plus,
  Replace,
  RotateCcw,
  Save,
  Search,
  Type,
  WrapText,
  X,
} from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import { Alert, Badge, Button, IconButton, Input } from '@fstudio/sdk'

const FONT_SIZES = [12, 13, 14, 16, 18]
const CODE_EXTS = new Set(['.srt', '.vtt', '.ass', '.json', '.csv', '.yaml', '.yml', '.xml', '.js', '.py'])

function isCodeLikeFile(name = '') {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return false
  return CODE_EXTS.has(name.slice(dot).toLowerCase())
}

function readStoredNumber(key, fallback) {
  try {
    const val = Number(localStorage.getItem(key))
    if (FONT_SIZES.includes(val)) return val
  } catch {
    // Ignore
  }
  return fallback
}

function readStoredBool(key, fallback) {
  try {
    const val = localStorage.getItem(key)
    if (val === 'true') return true
    if (val === 'false') return false
  } catch {
    // Ignore
  }
  return fallback
}

function formatReadTime(words) {
  if (!words) return '0s'
  const totalSec = Math.max(1, Math.round((words / 140) * 60))
  if (totalSec < 60) return `~${totalSec}s read`
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return secs > 0 ? `~${mins}m ${secs}s read` : `~${mins}m read`
}

export default function ScriptEditor({
  file,
  maximized = false,
  extraToolbarActions = null,
  onSaved,
  onDirtyChange,
  onNotify,
}) {
  const textareaRef = useRef(null)
  const findInputRef = useRef(null)
  const autoSaveTimerRef = useRef(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [copied, setCopied] = useState(false)

  // User writing preferences
  const [fontSize, setFontSize] = useState(() => readStoredNumber('fstudio:editor:fontSize', 14))
  const [monoMode, setMonoMode] = useState(() => isCodeLikeFile(file?.name))
  const [wordWrap, setWordWrap] = useState(true)
  const [autoSave, setAutoSave] = useState(() => readStoredBool('fstudio:editor:autoSave', false))

  // Inline Find & Replace bar
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')

  const isDirty = content !== savedContent

  useEffect(() => {
    if (onDirtyChange) onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => {
    setMonoMode(isCodeLikeFile(file?.name))
  }, [file?.name])

  const isMaster = file?.source === 'master'

  // Load UTF-8 text from backend scripts service (supports both project & Master Library files)
  useEffect(() => {
    if (!file?.path && !file?.name) return
    let active = true
    setLoading(true)
    setError('')
    setJustSaved(false)

    const url = isMaster
      ? `${API_URL}/api/scripts/master/text?name=${encodeURIComponent(file.name)}`
      : `${API_URL}/api/scripts/text?path=${encodeURIComponent(file.path)}`

    fetch(url)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.detail || 'Could not load text file')
        return data
      })
      .then((data) => {
        if (!active) return
        const text = data.content || ''
        setContent(text)
        setSavedContent(text)
        setTimeout(() => textareaRef.current?.focus(), 0)
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [file?.path, file?.name, isMaster])

  const handleSave = useCallback(
    async (silent = false) => {
      if ((!file?.path && !file?.name) || saving) return
      setSaving(true)
      setError('')
      try {
        const url = isMaster ? `${API_URL}/api/scripts/master` : `${API_URL}/api/scripts/text`
        const body = isMaster
          ? { name: file.name, content }
          : { path: file.path, content }
        const res = await fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.detail || 'Failed to save file')
        setSavedContent(content)
        setJustSaved(true)
        setTimeout(() => setJustSaved(false), 1800)
        if (onSaved) onSaved(data)
        if (!silent && onNotify) onNotify(`Saved ${file.name}`, 'success')
      } catch (err) {
        setError(err.message)
        if (onNotify) onNotify(err.message, 'error')
      } finally {
        setSaving(false)
      }
    },
    [file?.path, file?.name, isMaster, content, saving, onSaved, onNotify]
  )

  // Optional debounced Auto-Save (1.2s after typing stops)
  useEffect(() => {
    if (!autoSave || !isDirty || loading || saving) return
    clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = setTimeout(() => {
      handleSave(true)
    }, 1200)
    return () => clearTimeout(autoSaveTimerRef.current)
  }, [autoSave, isDirty, loading, saving, content, handleSave])

  // Keyboard shortcuts: Ctrl+S (Save), Ctrl+F (Find & Replace)
  useEffect(() => {
    const onKeyDown = (e) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return
      const key = e.key.toLowerCase()
      if (key === 's') {
        e.preventDefault()
        handleSave(false)
      } else if (key === 'f') {
        e.preventDefault()
        setFindOpen(true)
        setTimeout(() => findInputRef.current?.focus(), 0)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSave])

  const updateFontSize = (delta) => {
    const idx = FONT_SIZES.indexOf(fontSize)
    const nextIdx = Math.max(0, Math.min(FONT_SIZES.length - 1, (idx === -1 ? 2 : idx) + delta))
    const next = FONT_SIZES[nextIdx]
    setFontSize(next)
    try {
      localStorage.setItem('fstudio:editor:fontSize', String(next))
    } catch {
      // Ignore
    }
  }

  const toggleAutoSave = () => {
    setAutoSave((prev) => {
      const next = !prev
      try {
        localStorage.setItem('fstudio:editor:autoSave', String(next))
      } catch {
        // Ignore
      }
      return next
    })
  }

  const handleTextareaKeyDown = (e) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      const next = `${content.slice(0, start)}  ${content.slice(end)}`
      setContent(next)
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2
      })
    }
  }

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Ignore
    }
  }

  const matchCount = useMemo(() => {
    if (!findText) return 0
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return (content.match(new RegExp(escaped, 'gi')) || []).length
  }, [content, findText])

  const handleReplaceNext = () => {
    if (!findText) return
    const idx = content.toLowerCase().indexOf(findText.toLowerCase())
    if (idx === -1) return
    const next = `${content.slice(0, idx)}${replaceText}${content.slice(idx + findText.length)}`
    setContent(next)
  }

  const handleReplaceAll = () => {
    if (!findText) return
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    setContent(content.replace(new RegExp(escaped, 'gi'), replaceText))
  }

  const stats = useMemo(() => {
    const lines = content ? content.split('\n').length : 0
    const words = content.trim() ? content.trim().split(/\s+/).length : 0
    const chars = content.length
    return { lines, words, chars }
  }, [content])

  return (
    <div
      className={`flex flex-col bg-canvas ${
        maximized ? 'flex-1 min-h-0' : 'h-[460px] sm:h-[520px]'
      }`}
    >
      {/* Minimal Pro Editor Toolbar */}
      <div className="px-3.5 py-2 border-b border-line-subtle bg-panel flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {isDirty ? (
            <Badge tone="warning" size="xs">
              <span className="w-1.5 h-1.5 rounded-full bg-warning" />
              <span>Unsaved</span>
            </Badge>
          ) : justSaved ? (
            <Badge tone="accent" size="xs">
              <Check className="w-3 h-3" />
              <span>Saved</span>
            </Badge>
          ) : (
            <Badge tone="neutral" size="xs">
              Synced
            </Badge>
          )}

          <Button
            variant={autoSave ? 'primary' : 'ghost'}
            size="xs"
            onClick={toggleAutoSave}
            title="Automatically save 1.2s after typing stops"
          >
            Auto {autoSave ? 'ON' : 'OFF'}
          </Button>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {/* Font Family & Size */}
          <Button
            variant="ghost"
            size="xs"
            icon={Type}
            onClick={() => setMonoMode((m) => !m)}
            title="Switch between Sans (scripts) and Monospace (SRT/JSON)"
          >
            {monoMode ? 'Mono' : 'Sans'}
          </Button>

          <div className="inline-flex items-center rounded-[var(--radius-xs)] border border-line-subtle bg-input px-0.5">
            <IconButton
              variant="ghost"
              size="xs"
              onClick={() => updateFontSize(-1)}
              disabled={fontSize <= FONT_SIZES[0]}
              title="Decrease text size"
            >
              <Minus className="w-3 h-3" />
            </IconButton>
            <span className="px-1 text-[10px] font-mono text-ink-2">{fontSize}</span>
            <IconButton
              variant="ghost"
              size="xs"
              onClick={() => updateFontSize(1)}
              disabled={fontSize >= FONT_SIZES[FONT_SIZES.length - 1]}
              title="Increase text size"
            >
              <Plus className="w-3 h-3" />
            </IconButton>
          </div>

          <IconButton
            variant="ghost"
            size="xs"
            active={wordWrap}
            onClick={() => setWordWrap((w) => !w)}
            title="Toggle word wrap"
          >
            <WrapText className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton
            variant="ghost"
            size="xs"
            active={findOpen}
            onClick={() => {
              setFindOpen((prev) => {
                const next = !prev
                if (next) setTimeout(() => findInputRef.current?.focus(), 0)
                return next
              })
            }}
            title="Find & Replace (Ctrl+F)"
          >
            <Search className="w-3.5 h-3.5" />
          </IconButton>

          <Button
            variant="ghost"
            size="xs"
            onClick={handleCopyAll}
            title="Copy all text"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-accent" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span className="hidden sm:inline">Copy</span>
              </>
            )}
          </Button>

          {isDirty && (
            <Button
              variant="ghost"
              size="xs"
              icon={RotateCcw}
              onClick={() => setContent(savedContent)}
              title="Discard unsaved edits"
            >
              Revert
            </Button>
          )}

          <Button
            variant={isDirty ? 'primary' : 'secondary'}
            size="xs"
            icon={Save}
            loading={saving}
            disabled={loading || saving || !isDirty}
            onClick={() => handleSave(false)}
            title="Save to disk (Ctrl+S)"
          >
            Save
          </Button>
          {extraToolbarActions}
        </div>
      </div>

      {/* Inline Find & Replace Strip */}
      {findOpen && (
        <div className="px-3.5 py-2 border-b border-line-subtle bg-surface flex flex-wrap items-center gap-1.5 studio-animate-deck shrink-0">
          <Input
            ref={findInputRef}
            size="xs"
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            placeholder="Find..."
            className="w-36 sm:w-44"
          />
          <Input
            size="xs"
            value={replaceText}
            onChange={(e) => setReplaceText(e.target.value)}
            placeholder="Replace with..."
            className="w-36 sm:w-44"
          />
          <span className="text-[11px] font-mono text-ink-muted px-1">
            {findText ? `${matchCount} ${matchCount === 1 ? 'match' : 'matches'}` : ''}
          </span>
          <Button
            variant="secondary"
            size="xs"
            icon={Replace}
            disabled={!findText || matchCount === 0}
            onClick={handleReplaceNext}
          >
            Replace
          </Button>
          <Button
            variant="secondary"
            size="xs"
            disabled={!findText || matchCount === 0}
            onClick={handleReplaceAll}
          >
            All
          </Button>
          <IconButton
            variant="ghost"
            size="xs"
            onClick={() => setFindOpen(false)}
            className="ml-auto"
            title="Close Find & Replace"
          >
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}

      {error && (
        <div className="px-3.5 pt-2.5 shrink-0">
          <Alert tone="error" compact>
            {error}
          </Alert>
        </div>
      )}

      {/* Clean Distraction-Free Writing Surface */}
      <div className="flex-1 min-h-0 relative flex">
        {loading ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-xs text-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin text-accent" />
            <span>Loading {file.name}...</span>
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            spellCheck={!monoMode}
            placeholder="Start typing your script, prompts, or notes... (Ctrl+S to save)"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.65 }}
            className={`w-full h-full flex-1 bg-canvas text-ink placeholder:text-ink-muted/60 px-4 py-3.5 focus:outline-none resize-none ${
              monoMode ? 'font-mono' : 'font-sans'
            } ${wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'}`}
          />
        )}
      </div>

      {/* Live Writing Metrics Footer */}
      <div className="px-3.5 py-1.5 border-t border-line-subtle bg-panel flex items-center justify-between gap-3 text-[11px] text-ink-muted shrink-0">
        <span className="font-mono truncate" title={file.path}>
          {file.path}
        </span>
        <div className="flex items-center gap-2.5 shrink-0 font-mono text-[10px]">
          <span>{stats.words} words</span>
          <span className="hidden sm:inline">· {stats.chars} chars</span>
          <span>· {stats.lines} lines</span>
          {stats.words > 0 && (
            <span className="hidden sm:inline text-accent">· {formatReadTime(stats.words)}</span>
          )}
        </div>
      </div>
    </div>
  )
}
