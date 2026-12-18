import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Scissors } from 'lucide-react'
import { Badge, Button, IconButton } from '@fstudio/sdk'
import { formatTime } from './recorderConstants.js'

export default function WaveformTrimPlayer({
  audioUrl,
  duration,
  peaks,
  trimStart,
  trimEnd,
  onChangeTrim,
}) {
  const audioRef = useRef(null)
  const canvasRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [currentSec, setCurrentSec] = useState(0)

  const safeDur = Math.max(0.1, Number(duration || 0))
  const effEnd = trimEnd > trimStart + 0.05 ? Math.min(safeDur, trimEnd) : safeDur

  useEffect(() => {
    setPlaying(false)
    setCurrentSec(trimStart)
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = trimStart
    }
  }, [audioUrl, trimStart])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const w = canvas.clientWidth || 400
    const h = canvas.clientHeight || 68
    canvas.width = w * dpr
    canvas.height = h * dpr
    const ctx = canvas.getContext('2d')
    ctx.scale(dpr, dpr)

    const cs = getComputedStyle(document.documentElement)
    const accent = cs.getPropertyValue('--accent').trim() || '#22d3c5'
    const muted = cs.getPropertyValue('--text-muted').trim() || '#686875'
    const info = cs.getPropertyValue('--info').trim() || '#53b8ff'

    ctx.clearRect(0, 0, w, h)
    const bars = peaks.length > 0 ? peaks : Array.from({ length: 64 }, () => 0.12)
    const barW = w / bars.length
    const startRatio = trimStart / safeDur
    const endRatio = effEnd / safeDur
    const curRatio = Math.max(0, Math.min(1, currentSec / safeDur))

    bars.forEach((p, idx) => {
      const r = idx / bars.length
      const inTrim = r >= startRatio && r <= endRatio
      const passed = r <= curRatio
      ctx.fillStyle = !inTrim ? muted : passed ? accent : info
      ctx.globalAlpha = !inTrim ? 0.28 : passed ? 0.95 : 0.65
      const bh = Math.max(4, p * (h - 10))
      const x = idx * barW + 0.5
      const y = (h - bh) / 2
      ctx.fillRect(x, y, Math.max(1.5, barW - 1.5), bh)
    })

    // Playhead
    ctx.globalAlpha = 1
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(Math.round(curRatio * w), 2, 1.5, h - 4)
  }, [currentSec, effEnd, peaks, safeDur, trimStart])

  const togglePlay = () => {
    const el = audioRef.current
    if (!el) return
    if (playing) {
      el.pause()
      setPlaying(false)
    } else {
      if (el.currentTime < trimStart || el.currentTime >= effEnd - 0.03) {
        el.currentTime = trimStart
      }
      el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
  }

  const handleCanvasSeek = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    const sec = ratio * safeDur
    setCurrentSec(sec)
    if (audioRef.current) audioRef.current.currentTime = sec
  }

  return (
    <div className="rounded-[var(--radius-sm)] border border-line bg-input p-2 space-y-2">
      <audio
        ref={audioRef}
        src={audioUrl}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime
          setCurrentSec(t)
          if (t >= effEnd) {
            e.currentTarget.pause()
            e.currentTarget.currentTime = trimStart
            setPlaying(false)
          }
        }}
        onEnded={() => setPlaying(false)}
      />

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="primary" icon={playing ? Pause : Play} onClick={togglePlay}>
            {playing ? 'Pause' : 'Play Trim'}
          </Button>
          <IconButton
            size="xs"
            icon={RotateCcw}
            label="Reset trim points"
            onClick={() => onChangeTrim(0, safeDur)}
          />
        </div>
        <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-ink-2">
          <Scissors className="w-3 h-3 text-accent" />
          <span>{formatTime(currentSec)}</span>
          <span className="text-ink-muted">/</span>
          <span>{formatTime(effEnd - trimStart)} kept</span>
          <Badge tone="neutral" size="xxs">
            {formatTime(safeDur)} total
          </Badge>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleCanvasSeek}
        className="w-full h-[64px] rounded-[var(--radius-xs)] bg-panel cursor-pointer block"
        title="Click anywhere on waveform to seek"
      />

      <div className="grid grid-cols-2 gap-2 text-[10px] text-ink-2">
        <label className="flex items-center gap-1.5">
          <span className="shrink-0">Start: {formatTime(trimStart)}</span>
          <input
            type="range"
            min="0"
            max={Math.max(0, effEnd - 0.1).toFixed(2)}
            step="0.05"
            value={trimStart}
            onChange={(e) => onChangeTrim(Number(e.target.value), effEnd)}
            className="flex-1 accent-current cursor-pointer"
          />
        </label>
        <label className="flex items-center gap-1.5">
          <span className="shrink-0">End: {formatTime(effEnd)}</span>
          <input
            type="range"
            min={Math.min(safeDur, trimStart + 0.1).toFixed(2)}
            max={safeDur.toFixed(2)}
            step="0.05"
            value={effEnd}
            onChange={(e) => onChangeTrim(trimStart, Number(e.target.value))}
            className="flex-1 accent-current cursor-pointer"
          />
        </label>
      </div>
    </div>
  )
}
