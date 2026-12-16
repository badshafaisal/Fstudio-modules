import { useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'

const TOKEN_RE =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}\[\]:,])/g

export function parseJsonWithLocation(text) {
  const src = String(text ?? '')
  if (!src.trim()) {
    return { ok: false, empty: true, value: null, error: 'Editor is empty', line: 1, col: 1 }
  }
  try {
    return { ok: true, empty: false, value: JSON.parse(src), error: '', line: null, col: null }
  } catch (err) {
    const msg = String(err?.message || 'Invalid JSON')
    let line = 1
    let col = 1
    const lcMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i)
    const posMatch = msg.match(/position\s+(\d+)/i)
    if (lcMatch) {
      line = Math.max(1, parseInt(lcMatch[1], 10))
      col = Math.max(1, parseInt(lcMatch[2], 10))
    } else if (posMatch) {
      const pos = Math.max(0, Math.min(src.length, parseInt(posMatch[1], 10)))
      const before = src.slice(0, pos)
      const lines = before.split('\n')
      line = lines.length
      col = lines[lines.length - 1].length + 1
    }
    return { ok: false, empty: false, value: null, error: msg, line, col }
  }
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function highlightJsonToHtml(source) {
  if (!source) return ''
  let out = ''
  let lastIdx = 0
  TOKEN_RE.lastIndex = 0
  let match
  while ((match = TOKEN_RE.exec(source)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(source.slice(lastIdx, match.index))
    }
    const tok = match[0]
    let color = 'var(--stage-ink)'
    if (tok.startsWith('"')) {
      if (tok.endsWith(':')) {
        const colonIdx = tok.lastIndexOf(':')
        const keyPart = escapeHtml(tok.slice(0, colonIdx))
        const tailPart = escapeHtml(tok.slice(colonIdx))
        out += `<span style="color:var(--cyan)">${keyPart}</span><span style="color:var(--stage-ink-muted)">${tailPart}</span>`
        lastIdx = TOKEN_RE.lastIndex
        continue
      }
      color = tok === '""' ? 'color-mix(in srgb, var(--stage-ink-muted) 82%, transparent)' : 'var(--accent)'
    } else if (tok === 'true' || tok === 'false') {
      color = 'var(--purple)'
    } else if (tok === 'null') {
      color = 'var(--danger)'
    } else if (/^[{}\[\]:,]$/.test(tok)) {
      color = 'var(--stage-ink-muted)'
    } else {
      color = 'var(--warning)'
    }
    out += `<span style="color:${color}">${escapeHtml(tok)}</span>`
    lastIdx = TOKEN_RE.lastIndex
  }
  if (lastIdx < source.length) {
    out += escapeHtml(source.slice(lastIdx))
  }
  // Trailing newline keeps <pre> scroll height aligned with <textarea> on empty final line
  return `${out}\n`
}

function computeCursorPos(text, start, end) {
  const before = text.slice(0, start)
  const parts = before.split('\n')
  return {
    line: parts.length,
    col: parts[parts.length - 1].length + 1,
    selected: Math.max(0, end - start),
  }
}

export default function JsonCodeEditor({
  ref,
  value,
  onChange,
  onFormat,
  wordWrap = false,
  validation = null,
  placeholder = '{\n  "schema_version": "fstudio.subtitle_preset.v3",\n  "name": "",\n  "config": {}\n}',
  minHeightClass = 'min-h-[340px]',
}) {
  const taRef = useRef(null)
  const preRef = useRef(null)
  const gutterRef = useRef(null)
  const [cursor, setCursor] = useState({ line: 1, col: 1, selected: 0 })

  const parsed = useMemo(() => validation || parseJsonWithLocation(value), [validation, value])
  const lines = useMemo(() => String(value ?? '').split('\n'), [value])
  const highlightedHtml = useMemo(() => highlightJsonToHtml(String(value ?? '')), [value])
  const errorLine = !parsed.ok && !parsed.empty ? parsed.line : null

  const syncScroll = useCallback(() => {
    const ta = taRef.current
    if (!ta) return
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop
      preRef.current.scrollLeft = ta.scrollLeft
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop
    }
  }, [])

  const updateCursor = useCallback(() => {
    const ta = taRef.current
    if (!ta) return
    setCursor(computeCursorPos(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0))
  }, [])

  const jumpToLine = useCallback(
    (targetLine, targetCol = 1) => {
      const ta = taRef.current
      if (!ta || !targetLine) return
      const all = ta.value.split('\n')
      const clampedLine = Math.max(1, Math.min(all.length, targetLine))
      let offset = 0
      for (let i = 0; i < clampedLine - 1; i++) offset += all[i].length + 1
      offset += Math.max(0, Math.min(all[clampedLine - 1].length, targetCol - 1))
      ta.focus()
      ta.setSelectionRange(offset, offset)
      const approxLineH = 20
      ta.scrollTop = Math.max(0, (clampedLine - 4) * approxLineH)
      syncScroll()
      updateCursor()
    },
    [syncScroll, updateCursor]
  )

  useImperativeHandle(
    ref,
    () => ({
      focus: () => taRef.current?.focus(),
      selectAll: () => {
        const ta = taRef.current
        if (!ta) return
        ta.focus()
        ta.select()
        updateCursor()
      },
      jumpToLine,
      getElement: () => taRef.current,
    }),
    [jumpToLine, updateCursor]
  )

  const handleKeyDown = (e) => {
    const ta = taRef.current
    if (!ta) return

    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      onFormat?.()
      return
    }

    if (e.key === 'Tab') {
      e.preventDefault()
      const start = ta.selectionStart
      const end = ta.selectionEnd
      const src = ta.value
      if (start === end && !e.shiftKey) {
        const next = `${src.slice(0, start)}  ${src.slice(end)}`
        onChange(next)
        requestAnimationFrame(() => {
          ta.setSelectionRange(start + 2, start + 2)
          updateCursor()
        })
        return
      }
      const lineStart = src.lastIndexOf('\n', start - 1) + 1
      const lineEndIdx = src.indexOf('\n', end)
      const lineEnd = lineEndIdx === -1 ? src.length : lineEndIdx
      const block = src.slice(lineStart, lineEnd)
      const replaced = block
        .split('\n')
        .map((ln) => (e.shiftKey ? (ln.startsWith('  ') ? ln.slice(2) : ln.startsWith('\t') ? ln.slice(1) : ln) : `  ${ln}`))
        .join('\n')
      const next = `${src.slice(0, lineStart)}${replaced}${src.slice(lineEnd)}`
      const delta = replaced.length - block.length
      onChange(next)
      requestAnimationFrame(() => {
        ta.setSelectionRange(lineStart, Math.max(lineStart, end + delta))
        updateCursor()
      })
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      const start = ta.selectionStart
      const end = ta.selectionEnd
      const src = ta.value
      const lineStart = src.lastIndexOf('\n', start - 1) + 1
      const currentLine = src.slice(lineStart, start)
      const indentMatch = currentLine.match(/^[\t ]*/)
      const baseIndent = indentMatch ? indentMatch[0] : ''
      const opensBlock = /[{\[]\s*$/.test(currentLine)
      const nextChar = src[end]
      const extra = opensBlock ? '  ' : ''
      if (opensBlock && (nextChar === '}' || nextChar === ']')) {
        const insertion = `\n${baseIndent}${extra}\n${baseIndent}`
        onChange(`${src.slice(0, start)}${insertion}${src.slice(end)}`)
        const pos = start + 1 + baseIndent.length + extra.length
        requestAnimationFrame(() => {
          ta.setSelectionRange(pos, pos)
          syncScroll()
          updateCursor()
        })
      } else {
        const insertion = `\n${baseIndent}${extra}`
        onChange(`${src.slice(0, start)}${insertion}${src.slice(end)}`)
        const pos = start + insertion.length
        requestAnimationFrame(() => {
          ta.setSelectionRange(pos, pos)
          syncScroll()
          updateCursor()
        })
      }
    }
  }

  const wrapClass = wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'

  return (
    <div
      className={`flex-1 ${minHeightClass} min-w-0 flex flex-col rounded-[var(--radius-sm)] border overflow-hidden ${
        errorLine ? 'border-danger/60' : 'border-line'
      }`}
      style={{ backgroundColor: 'var(--bg-stage)' }}
    >
      {/* Code Area: Line-Number Gutter + Syntax-Highlighted Overlay + Transparent Textarea */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Line Numbers Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--stage-ink) 3%, var(--bg-stage))',
            borderColor: 'color-mix(in srgb, var(--stage-ink) 10%, transparent)',
          }}
          className="w-11 shrink-0 overflow-hidden select-none border-r py-3 pr-2.5 text-right font-mono text-[11px] leading-[20px] tabular-nums"
        >
          {lines.map((_, idx) => {
            const ln = idx + 1
            const isErr = errorLine === ln
            const isCur = cursor.line === ln
            return (
              <div
                key={ln}
                style={
                  isErr
                    ? { backgroundColor: 'color-mix(in srgb, var(--danger) 28%, transparent)', color: 'var(--danger)' }
                    : isCur
                    ? { color: 'var(--stage-ink)' }
                    : { color: 'color-mix(in srgb, var(--stage-ink-muted) 65%, transparent)' }
                }
                className="pr-0.5 rounded-[var(--radius-xs)]"
              >
                {ln}
              </div>
            )
          })}
        </div>

        {/* Synchronized Highlight <pre> + Editable <textarea> */}
        <div className="flex-1 min-w-0 relative overflow-hidden">
          <pre
            ref={preRef}
            aria-hidden="true"
            style={{ tabSize: 2 }}
            className={`absolute inset-0 m-0 p-3 font-mono text-[12px] leading-[20px] pointer-events-none overflow-hidden ${wrapClass}`}
            dangerouslySetInnerHTML={{
              __html: value
                ? highlightedHtml
                : `<span style="color:color-mix(in srgb, var(--stage-ink-muted) 50%, transparent)">${escapeHtml(placeholder)}</span>`,
            }}
          />

          <textarea
            ref={taRef}
            value={value}
            onChange={(e) => {
              onChange(e.target.value)
              requestAnimationFrame(updateCursor)
            }}
            onScroll={syncScroll}
            onKeyDown={handleKeyDown}
            onClick={updateCursor}
            onKeyUp={updateCursor}
            onSelect={updateCursor}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label="Subtitle preset JSON editor"
            style={{
              tabSize: 2,
              color: 'transparent',
              WebkitTextFillColor: 'transparent',
              caretColor: 'var(--accent)',
              backgroundColor: 'transparent',
            }}
            className={`absolute inset-0 w-full h-full m-0 p-3 font-mono text-[12px] leading-[20px] resize-none border-0 focus:outline-none studio-scroll ${wrapClass} ${
              wordWrap ? 'overflow-x-hidden overflow-y-auto' : 'overflow-auto'
            }`}
          />
        </div>
      </div>

      {/* VS Code-Style Status Bar */}
      <div
        style={{
          backgroundColor: 'color-mix(in srgb, var(--stage-ink) 5%, var(--bg-stage))',
          borderColor: 'color-mix(in srgb, var(--stage-ink) 10%, transparent)',
        }}
        className="shrink-0 border-t px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-stage-ink-muted"
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {parsed.ok ? (
            <span className="inline-flex items-center gap-1 text-accent shrink-0">
              <CheckCircle2 className="w-3 h-3" />
              <span>Valid JSON</span>
            </span>
          ) : parsed.empty ? (
            <span className="text-stage-ink-muted shrink-0">Empty JSON</span>
          ) : (
            <button
              type="button"
              onClick={() => jumpToLine(parsed.line, parsed.col)}
              className="inline-flex items-center gap-1 text-danger hover:underline cursor-pointer truncate text-left"
              title={`Jump to line ${parsed.line}, col ${parsed.col}: ${parsed.error}`}
            >
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span className="truncate">
                Ln {parsed.line}, Col {parsed.col}: {parsed.error}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
          <span>
            Ln {cursor.line}, Col {cursor.col}
            {cursor.selected > 0 ? ` (${cursor.selected} sel)` : ''}
          </span>
          <span className="hidden sm:inline">{lines.length} ln</span>
          <span className="hidden sm:inline">{String(value ?? '').length} ch</span>
          <span className="hidden md:inline">Spaces: 2</span>
          <span className="hidden md:inline">JSON</span>
        </div>
      </div>
    </div>
  )
}
