import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { drawCueOnCanvas, drawSubtitleStage } from './canvasRenderer.js'
import { clamp01, resolveRenderStyle } from './subtitleUtils.js'

const SNAP_THRESHOLD = 0.018

export const STAGE_BACKGROUNDS = [
  { id: 'checker', label: 'Alpha' },
  { id: 'dark', label: 'Dark' },
  { id: 'bright', label: 'Bright' },
  { id: 'scene', label: 'Scene' },
]

export function getStageBackgroundStyle(mode) {
  if (mode === 'dark') {
    return { backgroundColor: 'var(--bg-stage)' }
  }
  if (mode === 'bright') {
    return { backgroundColor: 'var(--stage-ink)' }
  }
  if (mode === 'scene') {
    return {
      backgroundColor: 'var(--bg-stage)',
      backgroundImage:
        'radial-gradient(circle at 22% 24%, color-mix(in srgb, var(--info) 30%, transparent), transparent 58%), radial-gradient(circle at 78% 76%, color-mix(in srgb, var(--accent) 28%, transparent), transparent 62%), linear-gradient(135deg, color-mix(in srgb, var(--stage-ink) 14%, var(--bg-stage)), var(--bg-stage) 58%, color-mix(in srgb, var(--info) 16%, var(--bg-stage)))',
    }
  }
  // Default 'checker' — crisp alpha transparency grid adapted to active theme tokens
  return {
    backgroundColor: 'color-mix(in srgb, var(--stage-ink) 4%, var(--bg-stage))',
    backgroundImage:
      'linear-gradient(45deg, color-mix(in srgb, var(--stage-ink) 9%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--stage-ink) 9%, transparent) 75%), linear-gradient(45deg, color-mix(in srgb, var(--stage-ink) 9%, transparent) 25%, transparent 25%, transparent 75%, color-mix(in srgb, var(--stage-ink) 9%, transparent) 75%)',
    backgroundPosition: '0 0, 10px 10px',
    backgroundSize: '20px 20px',
  }
}

/**
 * SINGLE SOURCE OF TRUTH subtitle preview stage imported by PreviewCanvas,
 * StyleEditorModal, and any future preview view so canvas rendering, scaling,
 * HiDPI fidelity, stage framing, and drag-to-position stay 100% identical.
 */
export default function SubtitleStageSurface({
  ref,
  draft,
  presetsById = null,
  currentTime = 0,
  playing = false,
  selectedCueId = '',
  canvasWidth,
  canvasHeight,
  bgMode = 'checker',
  isVideo = false,
  mediaSrc = '',
  mediaRef = null,
  muted = false,
  onMediaMeta,
  onMediaTimeUpdate,
  onMediaPlay,
  onMediaPause,
  onMediaEnded,
  onTogglePlay,
  onDragPosition,
  showSafeGuides = false,
  canToggleOnClick = true,
  fitPadding = 24,
  emptyHint = '',
  className = '',
}) {
  const viewportRef = useRef(null)
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const dragRef = useRef(null)

  const [viewport, setViewport] = useState({ w: 320, h: 320 })
  const [dragging, setDragging] = useState(false)
  const [snapGuides, setSnapGuides] = useState({ x: false, y: false })

  const cw = Math.max(360, Number(canvasWidth || draft?.canvas_width || 1920))
  const ch = Math.max(360, Number(canvasHeight || draft?.canvas_height || 1080))

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      const w = Math.round(rect.width)
      const h = Math.round(rect.height)
      if (w > 0 && h > 0) {
        setViewport((prev) => (prev.w !== w || prev.h !== h ? { w, h } : prev))
      }
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const fitScale = Math.min(
    Math.max(48, viewport.w - fitPadding) / cw,
    Math.max(48, viewport.h - fitPadding) / ch
  )
  const stageW = Math.max(64, Math.round(cw * fitScale))
  const stageH = Math.max(64, Math.round(ch * fitScale))

  const latestRef = useRef({ draft, presetsById, selectedCueId, stageW, stageH })
  latestRef.current = { draft, presetsById, selectedCueId, stageW, stageH }

  const paintFrame = useCallback((tSec, isPlayingNow) => {
    const cv = canvasRef.current
    if (!cv) return
    const { draft: d, presetsById: pMap, selectedCueId: selId, stageW: sw, stageH: sh } = latestRef.current
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const targetW = Math.max(1, Math.round(sw * dpr))
    const targetH = Math.max(1, Math.round(sh * dpr))
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW
      cv.height = targetH
    }
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawSubtitleStage(ctx, {
      draft: d,
      presetsById: pMap,
      currentTime: tSec,
      canvasW: sw,
      canvasH: sh,
      playing: isPlayingNow,
      selectedCueId: selId,
    })
    ctx.restore()
  }, [])

  useImperativeHandle(ref, () => ({ paintFrame, stageW, stageH }), [paintFrame, stageH, stageW])

  useEffect(() => {
    paintFrame(currentTime, playing)
  }, [currentTime, draft, paintFrame, playing, presetsById, selectedCueId, stageH, stageW])

  const handlePointerDown = (e) => {
    if (e.button !== 0 || !stageRef.current) return
    if (!onDragPosition && !canToggleOnClick) return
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
    if (!st || !onDragPosition) return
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
    onDragPosition(Math.round(nx * 1000) / 1000, Math.round(ny * 1000) / 1000)
  }

  const finishPointer = (e, allowToggle) => {
    const st = dragRef.current
    dragRef.current = null
    setDragging(false)
    setSnapGuides({ x: false, y: false })
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (allowToggle && st && !st.moved && canToggleOnClick && onTogglePlay) {
      onTogglePlay()
    }
  }

  const safeX = Number(draft?.style?.layout?.safe_margin_x_pct || 6)
  const safeY = Number(draft?.style?.layout?.safe_margin_y_pct || 10)
  const cursorClass = onDragPosition ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : canToggleOnClick && onTogglePlay ? 'cursor-pointer' : ''

  return (
    <div
      ref={viewportRef}
      className={`flex-1 min-h-0 min-w-0 relative w-full flex items-center justify-center bg-stage p-2.5 overflow-hidden ${className}`}
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 42%, color-mix(in srgb, var(--stage-ink) 7%, var(--bg-stage)), var(--bg-stage) 76%)',
      }}
    >
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, true)}
        onPointerCancel={(e) => finishPointer(e, false)}
        style={{
          width: `${stageW}px`,
          height: `${stageH}px`,
          touchAction: onDragPosition ? 'none' : 'auto',
          boxShadow: dragging
            ? '0 0 0 1.5px var(--accent), var(--shadow-float)'
            : '0 0 0 1px color-mix(in srgb, var(--stage-ink) 20%, transparent), var(--shadow-float)',
        }}
        className={`group relative overflow-hidden rounded-[var(--radius-sm)] bg-stage select-none flex items-center justify-center ${cursorClass}`}
      >
        {isVideo && mediaSrc ? (
          <video
            ref={mediaRef}
            src={mediaSrc}
            muted={muted}
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => onMediaMeta?.(e.currentTarget.duration)}
            onTimeUpdate={(e) => onMediaTimeUpdate?.(e.currentTarget.currentTime)}
            onPlay={onMediaPlay}
            onPause={onMediaPause}
            onEnded={onMediaEnded}
            className="w-full h-full object-contain block pointer-events-none"
          />
        ) : (
          <>
            <div className="w-full h-full pointer-events-none" style={getStageBackgroundStyle(bgMode)} />
            {mediaSrc && mediaRef && (
              <audio
                ref={mediaRef}
                src={mediaSrc}
                muted={muted}
                preload="metadata"
                onLoadedMetadata={(e) => onMediaMeta?.(e.currentTarget.duration)}
                onTimeUpdate={(e) => onMediaTimeUpdate?.(e.currentTarget.currentTime)}
                onPlay={onMediaPlay}
                onPause={onMediaPause}
                onEnded={onMediaEnded}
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

        {/* Optional Title-Safe Margin Guides */}
        {showSafeGuides && (
          <div
            aria-hidden="true"
            style={{
              left: `${Math.max(2, Math.min(25, safeX))}%`,
              right: `${Math.max(2, Math.min(25, safeX))}%`,
              top: `${Math.max(2, Math.min(25, safeY))}%`,
              bottom: `${Math.max(2, Math.min(25, safeY))}%`,
              borderColor: 'color-mix(in srgb, var(--accent) 55%, transparent)',
            }}
            className="absolute border border-dashed pointer-events-none rounded-[var(--radius-xs)]"
          />
        )}

        {/* Subtle Hover Play Indicator when Paused */}
        {!playing && !dragging && canToggleOnClick && onTogglePlay && (
          <div
            aria-hidden="true"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-stage) 72%, transparent)',
              boxShadow: '0 0 0 1px color-mix(in srgb, var(--stage-ink) 24%, transparent)',
            }}
            className="pointer-events-none absolute w-10 h-10 rounded-[var(--radius-pill)] flex items-center justify-center text-stage-ink opacity-0 group-hover:opacity-100 transition-opacity duration-150"
          >
            <Play className="w-4 h-4 fill-current translate-x-[1px]" />
          </div>
        )}

        {/* Magnetic 50% Center Snap Crosshairs while Dragging */}
        {snapGuides.x && (
          <div className="absolute inset-y-0 left-1/2 w-px bg-accent-solid pointer-events-none opacity-85" />
        )}
        {snapGuides.y && (
          <div className="absolute inset-x-0 top-1/2 h-px bg-accent-solid pointer-events-none opacity-85" />
        )}
      </div>

      {emptyHint && (
        <span
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-stage) 82%, transparent)',
            boxShadow: '0 0 0 1px color-mix(in srgb, var(--stage-ink) 14%, transparent)',
          }}
          className="pointer-events-none absolute bottom-3.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-[var(--radius-pill)] text-[9px] text-stage-ink-muted whitespace-nowrap"
        >
          {emptyHint}
        </span>
      )}
    </div>
  )
}

const MINI_CUE = {
  id: 'mini',
  start: 0,
  end: 2,
  text: 'SUB POP',
  emoji: '',
  words: [
    { text: 'SUB', start: 0, end: 1, highlight: false, emphasis: false, marker: false },
    { text: 'POP', start: 1, end: 2, highlight: false, emphasis: false, marker: false },
  ],
}

/**
 * Shared static 1-shot HiDPI thumbnail rendered through the exact same canvas engine
 * (zero rAF loops) for PresetBar cards so thumbnails match the real stage 1:1.
 */
export function SubtitleMiniPreview({ config, width = 118, height = 30 }) {
  const cvRef = useRef(null)

  useEffect(() => {
    const cv = cvRef.current
    if (!cv) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(width * dpr)
    cv.height = Math.round(height * dpr)
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const resolved = structuredClone(resolveRenderStyle(config))
    resolved.layout = {
      ...resolved.layout,
      reference_width: 480,
      reference_height: 120,
      alignment: 5,
      pos_x: 0.5,
      pos_y: 0.52,
    }
    resolved.typography = {
      ...resolved.typography,
      font_size: Math.min(72, Math.max(44, Number(resolved.typography.font_size || 58))),
    }
    resolved.motion = { ...resolved.motion, enter_type: 'none', exit_type: 'none', ambient_effect: 'none', blur_in_px: 0 }
    resolved.decorations = { ...resolved.decorations, emoji_enabled: false }
    resolved.pacing = { ...resolved.pacing, display_mode: 'chunk', max_words_per_line: 4, max_lines: 1 }

    drawCueOnCanvas(ctx, {
      seg: MINI_CUE,
      style: resolved,
      currentTime: 1.45,
      canvasW: width,
      canvasH: height,
      playing: false,
    })
    ctx.restore()
  }, [config, height, width])

  return (
    <div
      style={{ height: `${height}px`, ...getStageBackgroundStyle('checker') }}
      className="w-full rounded-[var(--radius-xs)] flex items-center justify-center overflow-hidden border border-line-subtle/60"
    >
      <canvas ref={cvRef} style={{ width: `${width}px`, height: `${height}px` }} className="block pointer-events-none" />
    </div>
  )
}
