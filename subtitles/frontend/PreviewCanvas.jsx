import { useEffect, useRef, useState } from 'react'
import { Move, Pause, Play, Scan, Volume2, VolumeX } from 'lucide-react'
import { rawFileUrl, videoStreamUrl } from '@fstudio/sdk'
import { Badge, IconButton, Select } from '@fstudio/sdk'
import SubtitleStageSurface, { STAGE_BACKGROUNDS } from './SubtitleStageSurface.jsx'
import { computeWordHitOffsets, playKeyboardPreviewHit } from './sfxPreview.js'
import { formatClock, RATIO_PRESETS, resolveEffectiveCueStyle } from './subtitleUtils.js'

export default function PreviewCanvas({
  draft,
  presetsById,
  sfxLibrary = null,
  sourceItem,
  currentTime,
  onTimeChange,
  seekTarget,
  selectedCueId,
  dragScope,
  onDragScopeChange,
  onDragPosition,
  onChangeCanvasRatio,
  stacked = false,
}) {
  const surfaceRef = useRef(null)
  const mediaRef = useRef(null)
  const timeRef = useRef(currentTime)
  const prevSfxTimeRef = useRef(-1)
  timeRef.current = currentTime

  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [duration, setDuration] = useState(Number(draft?.duration || 0))
  const [bgMode, setBgMode] = useState('checker')
  const [showSafeGuides, setShowSafeGuides] = useState(false)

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
  const aspect = canvasW / canvasH
  const isVertical = aspect < 0.85
  const isSquare = aspect >= 0.85 && aspect <= 1.2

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

  // 60fps animation loop synced to media playback + live Web Audio keyboard SFX on word crossings
  useEffect(() => {
    if (!playing) {
      prevSfxTimeRef.current = -1
      return
    }
    let rafId = 0
    const tick = () => {
      const el = mediaRef.current
      const t = el ? el.currentTime : timeRef.current
      const prevT = prevSfxTimeRef.current
      if (!muted && prevT >= 0 && t > prevT && t - prevT < 0.25 && draft?.segments?.length) {
        for (const seg of draft.segments) {
          if (!seg.enabled || t < Number(seg.start) - 0.05 || prevT > Number(seg.end) + 0.05) continue
          const eff = resolveEffectiveCueStyle(draft.style, seg, presetsById)
          const sfx = eff?.sfx
          if (!sfx?.enabled) continue
          const words = seg.words || []
          for (let wIdx = 0; wIdx < words.length; wIdx++) {
            const w = words[wIdx]
            const ws = Number(w.start || 0)
            if (ws > prevT && ws <= t) {
              const wDur = Math.max(0.05, Number(w.end || ws + 0.22) - ws)
              const hits = computeWordHitOffsets(w.text, wDur, {
                trigger: sfx.trigger,
                hitsPerWord: sfx.hits_per_word,
                charsPerClick: sfx.chars_per_click,
                wordIdx: wIdx,
                isMarked: Boolean(w.marker || w.emphasis || w.highlight),
              })
              for (const h of hits) {
                playKeyboardPreviewHit(
                  sfx.preset,
                  Number(sfx.volume || 0.55) * h.velMult,
                  sfx.pitch_variance,
                  sfxLibrary,
                  h.offsetSec
                )
              }
            }
          }
        }
      }
      prevSfxTimeRef.current = t
      onTimeChange(t)
      surfaceRef.current?.paintFrame(t, true)
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [draft, muted, onTimeChange, playing, presetsById, sfxLibrary])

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

  const ratioKey = `${canvasW}x${canvasH}`
  const hasRatioPicker = !draft?.auto_ratio && Boolean(onChangeCanvasRatio)
  const stackedHeightClass = isVertical
    ? 'h-[min(62vh,540px)] min-h-[320px]'
    : isSquare
    ? 'h-[min(52vh,440px)] min-h-[280px]'
    : 'h-[min(44vh,360px)] min-h-[240px]'

  return (
    <div
      className={`@container min-w-0 rounded-[var(--radius-md)] border border-line bg-surface shadow-[var(--shadow-sm)] overflow-hidden flex flex-col ${
        stacked ? `flex-none ${stackedHeightClass}` : 'flex-1 min-h-0'
      }`}
    >
      {/* Compact Preview Top Bar: Ratio, Background (audio-only), Safe Guides & Drag Scope */}
      <div className="shrink-0 min-w-0 px-2.5 py-1.5 bg-surface border-b border-line-subtle flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Badge
            tone={draft?.auto_ratio ? 'accent' : 'neutral'}
            mono
            size="xxs"
            className={`shrink-0 ${hasRatioPicker ? 'hidden @[430px]:inline-flex' : ''}`}
          >
            {draft?.auto_ratio ? 'Auto ' : ''}
            {canvasW}×{canvasH}
          </Badge>
          {hasRatioPicker && (
            <Select
              size="xs"
              value={RATIO_PRESETS.some((r) => r.value === ratioKey) ? ratioKey : '1920x1080'}
              onChange={(e) => {
                const chosen = RATIO_PRESETS.find((r) => r.value === e.target.value)
                if (chosen) onChangeCanvasRatio(chosen.w, chosen.h)
              }}
              title="Change canvas aspect ratio for audio-only overlay"
              className="min-w-0 max-w-[190px]"
            >
              {RATIO_PRESETS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          )}
          {!isVideo && (
            <Select
              size="xs"
              value={bgMode}
              onChange={(e) => setBgMode(e.target.value)}
              title="Preview backdrop (transparent alpha export is unaffected)"
              className="hidden @[360px]:block w-[74px] shrink-0"
              aria-label="Preview stage background"
            >
              {STAGE_BACKGROUNDS.map((bg) => (
                <option key={bg.id} value={bg.id}>
                  {bg.label}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            variant={showSafeGuides ? 'subtle' : 'ghost'}
            size="xs"
            onClick={() => setShowSafeGuides((v) => !v)}
            className={`shrink-0 ${showSafeGuides ? 'text-accent' : ''}`}
            title="Toggle title-safe margin guides"
            aria-label="Toggle safe margin guides"
            aria-pressed={showSafeGuides}
          >
            <Scan className="w-3 h-3" />
          </IconButton>
          <Move className="w-2.5 h-2.5 text-ink-muted hidden @[310px]:block" />
          <span className="text-ink-muted hidden @[370px]:inline">Drag:</span>
          <div className="inline-flex rounded-[var(--radius-xs)] border border-line-subtle bg-input p-0.5">
            <button
              type="button"
              aria-pressed={dragScope === 'cue'}
              onClick={() => onDragScopeChange?.('cue')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] whitespace-nowrap cursor-pointer transition-colors ${
                dragScope === 'cue'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Dragging on preview moves ONLY the currently selected line/hook"
            >
              This Line
            </button>
            <button
              type="button"
              aria-pressed={dragScope === 'all'}
              onClick={() => onDragScopeChange?.('all')}
              className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] whitespace-nowrap cursor-pointer transition-colors ${
                dragScope === 'all'
                  ? 'bg-accent-solid text-[var(--text-on-accent)] font-medium'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Dragging on preview updates global default position for all lines"
            >
              All Lines
            </button>
          </div>
        </div>
      </div>

      {/* Shared Single-Source Subtitle Preview Stage */}
      <SubtitleStageSurface
        ref={surfaceRef}
        draft={draft}
        presetsById={presetsById}
        currentTime={currentTime}
        playing={playing}
        selectedCueId={selectedCueId}
        canvasWidth={canvasW}
        canvasHeight={canvasH}
        bgMode={bgMode}
        isVideo={isVideo}
        mediaSrc={mediaSrc}
        mediaRef={mediaRef}
        muted={muted}
        showSafeGuides={showSafeGuides}
        canToggleOnClick={Boolean(mediaSrc)}
        onTogglePlay={togglePlay}
        onDragPosition={onDragPosition}
        onMediaMeta={(dur) => {
          if (Number.isFinite(dur)) setDuration(dur)
        }}
        onMediaTimeUpdate={(t) => {
          if (!playing) onTimeChange(t)
        }}
        onMediaPlay={() => setPlaying(true)}
        onMediaPause={() => setPlaying(false)}
        onMediaEnded={() => setPlaying(false)}
      />

      {/* Pinned Transport Scrubber Strip (Never clips Play button on narrow/short widths) */}
      <div className="shrink-0 min-w-0 px-2.5 py-1.5 bg-surface border-t border-line-subtle flex items-center gap-1.5 @[300px]:gap-2">
        <IconButton
          variant={playing ? 'primary' : 'secondary'}
          size="xs"
          onClick={togglePlay}
          disabled={!mediaSrc}
          className="shrink-0 w-7 h-7 !rounded-[var(--radius-pill)] flex items-center justify-center"
          aria-label={playing ? 'Pause preview' : 'Play synced preview'}
          title={playing ? 'Pause preview' : 'Play synced preview'}
        >
          {playing ? (
            <Pause className="w-3 h-3 fill-current" />
          ) : (
            <Play className="w-3 h-3 fill-current translate-x-[0.5px]" />
          )}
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
          className="flex-1 min-w-[36px] h-1.5 studio-range"
          aria-label="Subtitle preview timeline"
        />

        <span className="text-[10px] font-mono text-ink-muted tabular-nums shrink-0 whitespace-nowrap hidden @[210px]:inline">
          <span className="text-ink-2">{formatClock(currentTime)}</span>
          <span className="hidden @[310px]:inline opacity-70"> / {formatClock(duration)}</span>
        </span>

        <IconButton
          variant="ghost"
          size="xs"
          onClick={toggleMute}
          className="shrink-0"
          aria-label={muted ? 'Unmute preview' : 'Mute preview'}
          title={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <VolumeX className="w-3 h-3 text-danger" /> : <Volume2 className="w-3 h-3" />}
        </IconButton>
      </div>
    </div>
  )
}
