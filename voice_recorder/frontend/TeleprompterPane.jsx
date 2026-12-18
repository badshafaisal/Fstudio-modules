import { useEffect, useRef, useState } from 'react'
import { AlignLeft, Maximize2, Minimize2, Pause, Play, RotateCcw } from 'lucide-react'
import { API_URL, Badge, Button, IconButton, Select, Textarea } from '@fstudio/sdk'

export default function TeleprompterPane({
  scriptFiles,
  selectedScriptPath,
  onSelectScriptPath,
  scriptText,
  onChangeScriptText,
  namingSource,
  onChangeNamingSource,
  isRecording,
  onSyncFilename,
}) {
  const scrollBoxRef = useRef(null)
  const focusBoxRef = useRef(null)

  const [scrolling, setScrolling] = useState(false)
  const [speedPx, setSpeedPx] = useState(32)
  const [fontSize, setFontSize] = useState(22)
  const [autoScrollOnRec, setAutoScrollOnRec] = useState(true)
  const [focusOverlay, setFocusOverlay] = useState(false)
  const [loadingScript, setLoadingScript] = useState(false)
  const [scrollPct, setScrollPct] = useState(0)

  // Auto-start / stop teleprompter scroll when recording starts/stops if enabled
  useEffect(() => {
    if (!autoScrollOnRec) return
    if (isRecording && scriptText.trim()) setScrolling(true)
    else if (!isRecording) setScrolling(false)
  }, [autoScrollOnRec, isRecording, scriptText])

  // Smooth rAF scroll loop
  useEffect(() => {
    if (!scrolling) return undefined
    let rafId = 0
    let lastTs = performance.now()
    let carry = 0
    const step = (ts) => {
      const dt = Math.min(0.1, (ts - lastTs) / 1000)
      lastTs = ts
      const el = focusOverlay ? focusBoxRef.current : scrollBoxRef.current
      if (el) {
        carry += speedPx * dt
        if (carry >= 1) {
          const px = Math.floor(carry)
          carry -= px
          el.scrollTop += px
          const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
          setScrollPct(Math.min(100, Math.round((el.scrollTop / maxScroll) * 100)))
          if (el.scrollTop >= maxScroll - 1) {
            setScrolling(false)
            return
          }
        }
      }
      rafId = requestAnimationFrame(step)
    }
    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [focusOverlay, scrolling, speedPx])

  const handleLoadScript = async (path) => {
    onSelectScriptPath(path)
    if (!path) return
    setLoadingScript(true)
    try {
      const res = await fetch(`${API_URL}/api/projects/raw?path=${encodeURIComponent(path)}`)
      if (res.ok) {
        const text = await res.text()
        onChangeScriptText(text)
        setScrollPct(0)
        if (scrollBoxRef.current) scrollBoxRef.current.scrollTop = 0
      }
    } finally {
      setLoadingScript(false)
    }
  }

  const resetScroll = () => {
    setScrolling(false)
    setScrollPct(0)
    if (scrollBoxRef.current) scrollBoxRef.current.scrollTop = 0
    if (focusBoxRef.current) focusBoxRef.current.scrollTop = 0
  }

  return (
    <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 flex flex-col gap-2 min-h-0">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <AlignLeft className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="text-xs font-semibold text-ink">Mini Teleprompter</span>
          {scriptText.trim() && (
            <Badge tone="neutral" size="xxs">
              {scrollPct}%
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            size="xs"
            value={selectedScriptPath}
            onChange={(e) => handleLoadScript(e.target.value)}
            className="max-w-[180px]"
            title="Load a script from your project"
          >
            <option value="">{loadingScript ? 'Loading...' : 'Custom / Paste Script'}</option>
            {scriptFiles.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name}
              </option>
            ))}
          </Select>

          <Select
            size="xs"
            value={namingSource}
            onChange={(e) => onChangeNamingSource(e.target.value)}
            title="Auto-rename recording filename from script"
          >
            <option value="auto">Name: Script + 1st Line</option>
            <option value="filename">Name: Script Filename</option>
            <option value="first_line">Name: 1st Line Only</option>
          </Select>

          <Button size="xs" variant="subtle" onClick={onSyncFilename} title="Apply script name to output filename">
            Sync Name
          </Button>
        </div>
      </div>

      {/* Scroll & typography controls */}
      <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-ink-2 bg-input border border-line-subtle rounded-[var(--radius-xs)] px-2 py-1">
        <Button
          size="xs"
          variant={scrolling ? 'secondary' : 'primary'}
          icon={scrolling ? Pause : Play}
          disabled={!scriptText.trim()}
          onClick={() => setScrolling((s) => !s)}
        >
          {scrolling ? 'Pause Scroll' : 'Auto Scroll'}
        </Button>
        <IconButton size="xs" icon={RotateCcw} label="Reset scroll to top" onClick={resetScroll} />

        <label className="inline-flex items-center gap-1">
          <span>Speed</span>
          <input
            type="range"
            min="10"
            max="110"
            step="2"
            value={speedPx}
            onChange={(e) => setSpeedPx(Number(e.target.value))}
            className="w-16 accent-current cursor-pointer"
          />
          <span className="font-mono w-7">{speedPx}</span>
        </label>

        <label className="inline-flex items-center gap-1">
          <span>Size</span>
          <input
            type="range"
            min="14"
            max="40"
            step="1"
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="w-14 accent-current cursor-pointer"
          />
          <span className="font-mono w-7">{fontSize}px</span>
        </label>

        <label className="inline-flex items-center gap-1 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoScrollOnRec}
            onChange={(e) => setAutoScrollOnRec(e.target.checked)}
            className="accent-current cursor-pointer"
          />
          <span>Sync w/ Rec</span>
        </label>

        <IconButton
          size="xs"
          icon={focusOverlay ? Minimize2 : Maximize2}
          label="Open big teleprompter reading mode"
          onClick={() => setFocusOverlay((v) => !v)}
          className="ml-auto"
        />
      </div>

      {/* Dual view: Read Stage (when scrolling/focused) or Editable Teleprompter Box */}
      {scrolling ? (
        <div className="relative rounded-[var(--radius-sm)] border border-accent-border bg-stage overflow-hidden h-[170px]">
          <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-10 border-y border-accent-border bg-accent-soft/40" />
          <div
            ref={scrollBoxRef}
            onScroll={(e) => {
              const el = e.currentTarget
              const max = Math.max(1, el.scrollHeight - el.clientHeight)
              setScrollPct(Math.min(100, Math.round((el.scrollTop / max) * 100)))
            }}
            className="h-full overflow-y-auto px-5 py-16 text-center whitespace-pre-wrap leading-relaxed"
            style={{ fontSize: `${fontSize}px`, color: 'var(--stage-ink)' }}
          >
            {scriptText}
          </div>
        </div>
      ) : (
        <Textarea
          rows={5}
          value={scriptText}
          onChange={(e) => onChangeScriptText(e.target.value)}
          placeholder="Select a script above or paste your voiceover lines here (Bangla or English). The first line or script name will automatically become your recording filename..."
          className="leading-relaxed"
          style={{ fontSize: `${Math.min(20, Math.max(13, Math.round(fontSize * 0.65)))}px` }}
        />
      )}

      {/* Full-window comfortable teleprompter overlay */}
      {focusOverlay && (
        <div className="fixed inset-0 z-50 bg-stage/95 flex flex-col p-5 gap-3">
          <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
            <span className="text-sm font-semibold" style={{ color: 'var(--stage-ink)' }}>
              Teleprompter Reading View · {isRecording ? 'RECORDING LIVE' : 'Ready'}
            </span>
            <div className="flex items-center gap-2">
              <Button size="xs" variant="primary" icon={scrolling ? Pause : Play} onClick={() => setScrolling((s) => !s)}>
                {scrolling ? 'Pause' : 'Start Scroll'}
              </Button>
              <Button size="xs" variant="subtle" icon={RotateCcw} onClick={resetScroll}>
                Top
              </Button>
              <Button size="xs" variant="secondary" icon={Minimize2} onClick={() => setFocusOverlay(false)}>
                Close View
              </Button>
            </div>
          </div>
          <div className="relative flex-1 min-h-0 overflow-hidden rounded-[var(--radius-md)] border border-line">
            <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-14 border-y border-accent-border bg-accent-soft/30" />
            <div
              ref={focusBoxRef}
              className="h-full overflow-y-auto px-10 py-[35vh] text-center whitespace-pre-wrap leading-relaxed"
              style={{ fontSize: `${Math.max(24, fontSize + 8)}px`, color: 'var(--stage-ink)' }}
            >
              {scriptText || 'Paste or load a script first.'}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
