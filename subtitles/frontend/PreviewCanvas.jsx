import { useCallback, useEffect, useRef, useState } from 'react'
import { Move, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { rawFileUrl, videoStreamUrl } from '@fstudio/sdk'
import { Badge, IconButton, Select } from '@fstudio/sdk'
import { drawSubtitleStage } from './canvasRenderer.js'
import { clamp01, formatClock, RATIO_PRESETS } from './subtitleUtils.js'

const SNAP_THRESHOLD = 0.018

export default function PreviewCanvas({
  draft,
  presetsById,
  sourceItem,
  currentTime,
  onTimeChange,
  seekTarget,
  selectedCueId,
  dragScope,
  onDragScopeChange,
  onDragPosition,
  onChangeCanvasRatio,
}) {
  const viewportRef = useRef(null)
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const mediaRef = useRef(null)
  const dragRef = useRef(null)

  const [viewport, setViewport] = useState({ w: 480, h: 260 })
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [duration, setDuration] = useState(Number(draft?.duration || 0))
  const [dragging, setDragging] = useState(false)
  const [snapGuides, setSnapGuides] = useState({ x: false, y: false })

  const isVideo = sourceItem?.kind === 'video'
  const mediaSrc = sourceItem
    ? isVideo
      ? videoStreamUrl(sourceItem)
      : rawFileUrl(sourceItem)
    : draft?.source_path
    ? rawFileUrl(draft.source_path)
    : ''

  const canvasW = Math.max(360, Number(draft?.canvas_width || 1920))
  const canvasH = Math.max(360, Number(draft?.canvas_height || 1080))
  const isVertical = canvasH > canvasW

  // Measure outer viewport and compute mathematically exact fitted aspect-ratio box
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setViewport({ w: rect.width, h: rect.height })
      }
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const fitScale = Math.min(
    Math.max(120, viewport.w - 12) / canvasW,
    Math.max(120, viewport.h - 12) / canvasH
  )
  const stageW = Math.max(110, Math.round(canvasW * fitScale))
  const stageH = Math.max(110, Math.round(canvasH * fitScale))

  useEffect(() => {
    if (draft?.duration && Number(draft.duration) > 0) {
      setDuration(Number(draft.duration))
    }
  }, [draft?.duration])

  useEffect(() => {
    const el = mediaRef.current
    if (!el || seekTarget == null || !Number.isFinite(seekTarget.time)) return
    el.currentTime = Math.max(0, seekTarget.time)
    onTimeChange(seekTarget.time)
  }, [seekTarget, onTimeChange])

  // Paint Canvas overlay at exact devicePixelRatio
  const paintCanvas = useCallback(
    (tSec, isPlayingNow) => {
      const cv = canvasRef.current
      if (!cv) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const targetW = Math.max(1, Math.round(stageW * dpr))
      const targetH = Math.max(1, Math.round(stageH * dpr))
      if (cv.width !== targetW || cv.height !== targetH) {
        cv.width = targetW
        cv.height = targetH
      }
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.save()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawSubtitleStage(ctx, {
        draft,
        presetsById,
        currentTime: tSec,
        canvasW: stageW,
        canvasH: stageH,
        playing: isPlayingNow,
        selectedCueId,
      })
      ctx.restore()
    },
    [draft, presetsById, selectedCueId, stageH, stageW]
  )

  // Repaint on state/style/time changes while paused
  useEffect(() => {
    paintCanvas(currentTime, playing)
  }, [currentTime, paintCanvas, playing])

  // 60fps requestAnimationFrame loop while playing for smooth spring, sliding pill & ambient effects
  useEffect(() => {
    if (!playing) return
    let rafId = 0
    const tick = () => {
      const el = mediaRef.current
      const t = el ? el.currentTime : currentTime
      onTimeChange(t)
      paintCanvas(t, true)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [currentTime, onTimeChange, paintCanvas, playing])

  const togglePlay = () => {
    const el = mediaRef.current
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  const toggleMute = () => {
    const el = mediaRef.current
    const next = !muted
    setMuted(next)
    if (el) el.muted = next
  }

  const handlePointerDown = (e) => {
    if (e.button !== 0 || !stageRef.current) return
    const rect = stageRef.current.getBoundingClientRect()
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      rect,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e) => {
    const st = dragRef.current
    if (!st) return
    const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY)
    if (!st.moved && dist < 4) return
    st.moved = true
    setDragging(true)

    let nx = clamp01((e.clientX - st.rect.left) / Math.max(1, st.rect.width))
    let ny = clamp01((e.clientY - st.rect.top) / Math.max(1, st.rect.height))
    nx = Math.max(0.04, Math.min(0.96, nx))
    ny = Math.max(0.06, Math.min(0.96, ny))

    const snapX = Math.abs(nx - 0.5) <= SNAP_THRESHOLD
    const snapY = Math.abs(ny - 0.5) <= SNAP_THRESHOLD
    if (snapX) nx = 0.5
    if (snapY) ny = 0.5
    setSnapGuides({ x: snapX, y: snapY })
    onDragPosition?.(Math.round(nx * 1000) / 1000, Math.round(ny * 1000) / 1000)
  }

  const handlePointerUp = (e) => {
    const st = dragRef.current
    dragRef.current = null
    setDragging(false)
    setSnapGuides({ x: false, y: false })
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (st && !st.moved) {
      togglePlay()
    }
  }

  const ratioKey = `${canvasW}x${canvasH}`

  return (
    <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-stage overflow-hidden flex flex-col">
      {/* Compact Preview Top Bar: Resolution/Auto Ratio + Drag Scope */}
      <div className="px-2.5 py-1 bg-surface border-b border-line-subtle flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Badge tone={draft?.auto_ratio ? 'accent' : 'neutral'} mono size="xxs">
            {draft?.auto_ratio ? 'Auto ' : ''}
            {canvasW}×{canvasH}
          </Badge>
          {!draft?.auto_ratio && onChangeCanvasRatio && (
            <Select
              size="xs"
              value={RATIO_PRESETS.some((r) => r.value === ratioKey) ? ratioKey : '1920x1080'}
              onChange={(e) => {
                const chosen = RATIO_PRESETS.find((r) => r.value === e.target.value)
                if (chosen) onChangeCanvasRatio(chosen.w, chosen.h)
              }}
              title="Change canvas aspect ratio for audio-only overlay"
              className="max-w-[130px]"
            >
              {RATIO_PRESETS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Move className="w-2.5 h-2.5 text-ink-muted" />
          <span className="text-ink-muted hidden sm:inline">Drag:</span>
          <div className="inline-flex rounded-[var(--radius-xs)] border border-line-subtle bg-input p-0.5">
            <button
              type="button"
              onClick={() => onDragScopeChange?.('cue')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] cursor-pointer transition-colors ${
                dragScope === 'cue' ? 'bg-accent-solid text-stage font-medium' : 'text-ink-muted hover:text-ink'
              }`}
              title="Dragging on preview moves ONLY the currently selected line/hook"
            >
              This Line
            </button>
            <button
              type="button"
              onClick={() => onDragScopeChange?.('all')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] cursor-pointer transition-colors ${
                dragScope === 'all' ? 'bg-accent-solid text-stage font-medium' : 'text-ink-muted hover:text-ink'
              }`}
              title="Dragging on preview updates global default position for all lines"
            >
              All Lines
            </button>
          </div>
        </div>
      </div>

      {/* Exact Aspect-Ratio Fitted Viewport */}
      <div
        ref={viewportRef}
        style={{ height: isVertical ? '270px' : '235px' }}
        className="relative w-full flex items-center justify-center bg-stage p-1.5 overflow-hidden"
      >
        <div
          ref={stageRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            width: `${stageW}px`,
            height: `${stageH}px`,
            touchAction: 'none',
          }}
          className={`relative overflow-hidden rounded-[var(--radius-xs)] border border-line-subtle select-none flex items-center justify-center ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {isVideo && mediaSrc ? (
            <video
              ref={mediaRef}
              src={mediaSrc}
              muted={muted}
              playsInline
              preload="metadata"
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) {
                  setDuration(e.currentTarget.duration)
                }
              }}
              onTimeUpdate={(e) => {
                if (!playing) onTimeChange(e.currentTarget.currentTime)
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              className="w-full h-full object-contain block pointer-events-none"
            />
          ) : (
            <>
              <div
                className="w-full h-full pointer-events-none"
                style={{
                  backgroundImage:
                    'linear-gradient(45deg, rgba(255,255,255,0.06) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.06) 75%), linear-gradient(45deg, rgba(255,255,255,0.06) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.06) 75%)',
                  backgroundPosition: '0 0, 10px 10px',
                  backgroundSize: '20px 20px',
                }}
              />
              {mediaSrc && (
                <audio
                  ref={mediaRef}
                  src={mediaSrc}
                  muted={muted}
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setDuration(e.currentTarget.duration)
                    }
                  }}
                  onTimeUpdate={(e) => {
                    if (!playing) onTimeChange(e.currentTarget.currentTime)
                  }}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  className="hidden"
                />
              )}
            </>
          )}

          {/* Live High-DPI v3 Canvas Overlay */}
          <canvas
            ref={canvasRef}
            style={{ width: `${stageW}px`, height: `${stageH}px` }}
            className="absolute inset-0 pointer-events-none"
          />

          {/* Magnetic 50% Center Snap Crosshairs while Dragging */}
          {snapGuides.x && (
            <div className="absolute inset-y-0 left-1/2 w-px bg-accent-solid pointer-events-none opacity-80" />
          )}
          {snapGuides.y && (
            <div className="absolute inset-x-0 top-1/2 h-px bg-accent-solid pointer-events-none opacity-80" />
          )}
        </div>
      </div>

      {/* Transport Scrubber Strip */}
      <div className="px-2.5 py-1.5 bg-surface border-t border-line-subtle flex items-center gap-2">
        <IconButton
          variant={playing ? 'primary' : 'secondary'}
          size="xs"
          onClick={togglePlay}
          disabled={!mediaSrc}
          title={playing ? 'Pause preview' : 'Play synced preview'}
        >
          {playing ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
        </IconButton>

        <input
          type="range"
          min="0"
          max={duration > 0 ? duration : 1}
          step="0.03"
          value={Math.min(currentTime, duration > 0 ? duration : 1)}
          onChange={(e) => {
            const val = parseFloat(e.target.value)
            onTimeChange(val)
            if (mediaRef.current && Number.isFinite(val)) {
              mediaRef.current.currentTime = val
            }
          }}
          className="flex-1 min-w-0 h-1 studio-range"
          aria-label="Subtitle preview timeline"
        />

        <span className="text-[10px] font-mono text-ink-muted shrink-0">
          {formatClock(currentTime)} / {formatClock(duration)}
        </span>

        <IconButton variant="ghost" size="xs" onClick={toggleMute} title={muted ? 'Unmute' : 'Mute'}>
          {muted ? <VolumeX className="w-3 h-3 text-danger" /> : <Volume2 className="w-3 h-3" />}
        </IconButton>
      </div>
    </div>
  )
}
