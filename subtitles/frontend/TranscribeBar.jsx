import { Film, Loader2, Music, Sparkles, UploadCloud, X } from 'lucide-react'
import { Badge, Button, DropZone, IconButton, Input, Select } from '@fstudio/sdk'
import { RATIO_PRESETS } from './subtitleUtils.js'

export const EXPORT_MODES = [
  { value: 'srt', label: 'SRT Only (.srt)' },
  { value: 'both', label: 'SRT + Transparent .mov' },
  { value: 'mov', label: 'Transparent .mov Only' },
  { value: 'mp4_burned', label: 'Video + Subs (.mp4)' },
  { value: 'sfx_only', label: 'Keyboard SFX Only (.wav)' },
]

export const ALPHA_CODECS = [
  { value: 'qtrle_mov', label: 'QuickTime RLE Alpha (.mov · Compact)' },
  { value: 'png_mov', label: 'PNG RGBA Alpha (.mov · Lossless)' },
  { value: 'prores_4444_compact', label: 'ProRes 4444 8-bit Alpha (.mov · Compact)' },
  { value: 'prores_4444', label: 'ProRes 4444 16-bit Alpha (.mov · Master)' },
]

export const RENDER_ENGINES = [
  { value: 'auto', label: 'Auto Engine' },
  { value: 'rgba_pro', label: 'RGBA Pro (Gradient/Glow/Pill)' },
  { value: 'ass_fast', label: 'ASS Fast (HarfBuzz)' },
]

export default function TranscribeBar({
  studioMode = 'standard',
  dragActive,
  sourceFile,
  onClearSource,
  onSelectSource,
  mediaFiles,
  mediaMeta,
  probingMeta,
  status,
  cachedSet,
  model,
  setModel,
  language,
  setLanguage,
  exportMode,
  setExportMode,
  alphaCodec,
  setAlphaCodec,
  renderEngine,
  setRenderEngine,
  ratioKey,
  setRatioKey,
  maxWords,
  setMaxWords,
  targetFolder,
  setTargetFolder,
  subtitleFolders,
  outputStem,
  setOutputStem,
  submitting,
  onSubmit,
}) {
  const isVideoAuto = Boolean(mediaMeta?.is_video)

  return (
    <form onSubmit={onSubmit} className="shrink-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <DropZone
          active={dragActive}
          className="flex-1 min-w-[210px] px-2.5 py-1.5 flex items-center justify-between gap-2"
        >
          {sourceFile ? (
            <div className="flex items-center gap-1.5 min-w-0">
              {sourceFile.kind === 'video' ? (
                <Film className="w-3.5 h-3.5 text-info shrink-0" />
              ) : (
                <Music className="w-3.5 h-3.5 text-warning shrink-0" />
              )}
              <span className="text-xs text-ink truncate" title={sourceFile.path}>
                {sourceFile.name}
              </span>
              {probingMeta ? (
                <Loader2 className="w-3 h-3 text-ink-muted animate-spin shrink-0" />
              ) : isVideoAuto ? (
                <Badge tone="accent" mono size="xxs" className="shrink-0">
                  Auto {mediaMeta.width}×{mediaMeta.height} ({mediaMeta.aspect_label})
                </Badge>
              ) : null}
              <IconButton variant="ghost" size="xs" onClick={onClearSource} title="Clear clip">
                <X className="w-3 h-3" />
              </IconButton>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-ink-muted min-w-0">
              <UploadCloud className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Drop video (auto-ratio) or voice/audio clip</span>
            </div>
          )}

          {mediaFiles.length > 0 && (
            <Select
              size="xs"
              value={sourceFile?.path || ''}
              onChange={(e) => {
                const found = mediaFiles.find((f) => f.path === e.target.value)
                onSelectSource(found || null)
              }}
              className="max-w-[170px]"
            >
              <option value="">Pick video / audio...</option>
              {mediaFiles.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.kind === 'video' ? '🎬 ' : '🎵 '}
                  {f.name}
                </option>
              ))}
            </Select>
          )}
        </DropZone>

        <Select
          size="sm"
          value={exportMode}
          onChange={(e) => setExportMode(e.target.value)}
          title="Choose output format: .srt, transparent DaVinci .mov, or both"
        >
          {EXPORT_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </Select>

        {(exportMode === 'mov' || exportMode === 'both') && (
          <Select
            size="sm"
            value={alphaCodec}
            onChange={(e) => setAlphaCodec(e.target.value)}
            title="Straight-alpha .mov codec for DaVinci Resolve, Premiere & CapCut"
          >
            {ALPHA_CODECS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        )}

        <Button
          type="submit"
          variant="primary"
          size="md"
          icon={Sparkles}
          loading={submitting}
          disabled={submitting || !sourceFile}
          className="shrink-0"
        >
          Generate
        </Button>
      </div>

      {/* Compact Secondary Row */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <Select
          size="xs"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          title="Whisper model size (cached locally in cache/hf/whisper/)"
        >
          {(status?.models || [
            { id: 'tiny', label: 'Tiny (Fastest)' },
            { id: 'base', label: 'Base (Very Fast)' },
            { id: 'small', label: 'Small (Balanced)' },
            { id: 'medium', label: 'Medium (Accurate)' },
            { id: 'large-v3-turbo', label: 'Large-v3 Turbo (Best)' },
          ]).map((m) => (
            <option key={m.id} value={m.id}>
              {cachedSet.has(m.id) ? '✓ ' : ''}
              {m.label}
            </option>
          ))}
        </Select>

        <Select
          size="xs"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          title="Spoken language (Auto Detect supports English, Bangla, Hindi, etc.)"
        >
          {(status?.languages || [
            { id: 'auto', label: 'Auto Detect' },
            { id: 'en', label: 'English' },
            { id: 'bn', label: 'Bengali (বাংলা)' },
          ]).map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </Select>

        {/* Ratio Picker: Hidden/Auto-locked when Video is chosen; editable for Audio */}
        {!isVideoAuto && (
          <Select
            size="xs"
            value={ratioKey}
            onChange={(e) => setRatioKey(e.target.value)}
            title="Canvas aspect ratio (used for audio-only overlays)"
          >
            {RATIO_PRESETS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        )}

        <Select
          size="xs"
          value={String(maxWords)}
          onChange={(e) => setMaxWords(parseInt(e.target.value, 10))}
          title={
            studioMode === 'paragraph'
              ? 'Maximum words per full-screen paragraph'
              : 'Maximum words per subtitle cue (1–10 words)'
          }
        >
          {studioMode === 'paragraph' ? (
            <>
              <option value="20">20 words / paragraph (Short)</option>
              <option value="30">30 words / paragraph (Medium)</option>
              <option value="40">40 words / paragraph (Balanced)</option>
              <option value="50">50 words / paragraph (Long)</option>
              <option value="65">65 words / paragraph (Full Screen)</option>
            </>
          ) : (
            <>
              <option value="1">1 word / cue (Single Word)</option>
              <option value="2">2 words / cue (Fast Shorts)</option>
              <option value="3">3 words / cue (Hormozi)</option>
              <option value="4">4 words / cue (Balanced)</option>
              <option value="5">5 words / cue (Standard)</option>
              <option value="6">6 words / cue (YouTube)</option>
              <option value="8">8 words / cue (Wide)</option>
              <option value="10">10 words / cue (Documentary)</option>
            </>
          )}
        </Select>

        {(exportMode === 'mov' || exportMode === 'both') && (
          <Select
            size="xs"
            value={renderEngine}
            onChange={(e) => setRenderEngine(e.target.value)}
            title="Alpha .mov render engine"
          >
            {RENDER_ENGINES.map((re) => (
              <option key={re.value} value={re.value}>
                {re.label}
              </option>
            ))}
          </Select>
        )}

        <Select
          size="xs"
          value={targetFolder}
          onChange={(e) => setTargetFolder(e.target.value)}
          title="Destination project folder"
        >
          {subtitleFolders.map((f) => (
            <option key={f.path} value={f.path}>
              {f.label}
            </option>
          ))}
        </Select>

        <Input
          size="xs"
          value={outputStem}
          onChange={(e) => setOutputStem(e.target.value)}
          placeholder="filename (optional)"
          className="w-28"
        />
      </div>
    </form>
  )
}
