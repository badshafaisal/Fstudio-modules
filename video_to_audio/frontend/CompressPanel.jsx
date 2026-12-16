import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, FlaskConical, Minimize2 } from 'lucide-react'
import { Alert, Badge, Button, Input, Select } from '@fstudio/sdk'
import SourceActionControl from './SourceActionControl.jsx'
import {
  allowedAudioModes,
  ALPHA_VIDEO_CODECS,
  CODEC_LABELS,
  CONTAINER_OPTIONS,
  CONTAINER_VIDEO_CODECS,
  estimateTargetBitrate,
  STANDARD_VIDEO_CODECS,
} from './videoToolsUtils.js'

const QUICK_MB = [10, 25, 50, 100, 250]

export default function CompressPanel({
  meta,
  caps,
  folders,
  isBatch,
  batchCount,
  disabled,
  submitting,
  onSubmit,
}) {
  const [targetMb, setTargetMb] = useState('100')
  const [container, setContainer] = useState('mp4')
  const [codec, setCodec] = useState('h264')
  const [engine, setEngine] = useState('auto')
  const [audioMode, setAudioMode] = useState('auto')
  const [audioTracks, setAudioTracks] = useState('all')
  const [resolution, setResolution] = useState('original')
  const [preserveAlpha, setPreserveAlpha] = useState(true)
  const [targetFolder, setTargetFolder] = useState('')
  const [outputStem, setOutputStem] = useState('')
  const [allowLarger, setAllowLarger] = useState(false)
  // Always resets to 'keep' on mount (never stored in localStorage)
  const [sourceAction, setSourceAction] = useState('keep')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [replaceInPlace, setReplaceInPlace] = useState(false)

  const hasAlpha = Boolean(meta?.has_alpha)

  // Auto-switch to an alpha-safe .mov codec when a transparent subtitle .mov is loaded
  useEffect(() => {
    if (hasAlpha && preserveAlpha && !ALPHA_VIDEO_CODECS.has(codec)) {
      setContainer('mov')
      setCodec('qtrle')
    }
  }, [codec, hasAlpha, preserveAlpha])

  const availableCodecs = useMemo(() => {
    const base = (CONTAINER_VIDEO_CODECS[container] || ['h264']).filter((c) => !c.startsWith('dnxhr_'))
    if (hasAlpha && preserveAlpha) return base.filter((c) => ALPHA_VIDEO_CODECS.has(c))
    return base
  }, [container, hasAlpha, preserveAlpha])

  useEffect(() => {
    if (!availableCodecs.includes(codec)) {
      if (availableCodecs.length > 0) setCodec(availableCodecs[0])
      else if (hasAlpha && preserveAlpha) {
        setContainer('mov')
        setCodec('qtrle')
      }
    }
  }, [availableCodecs, codec, hasAlpha, preserveAlpha])

  const audioOptions = useMemo(() => allowedAudioModes(container), [container])
  useEffect(() => {
    if (!audioOptions.some((o) => o.value === audioMode)) setAudioMode('auto')
  }, [audioMode, audioOptions])

  const isStandardCodec = STANDARD_VIDEO_CODECS.has(codec)
  const est = useMemo(
    () => (isStandardCodec && !isBatch ? estimateTargetBitrate(meta, targetMb, audioMode, audioTracks, codec, resolution) : null),
    [audioMode, audioTracks, codec, isBatch, isStandardCodec, meta, resolution, targetMb]
  )

  const buildPayload = (sample10s) => ({
    mode: 'compress',
    container,
    codec,
    engine,
    target_mb: isStandardCodec && targetMb ? parseFloat(targetMb) : null,
    audio_mode: audioMode,
    audio_tracks: audioTracks,
    resolution,
    preserve_alpha: preserveAlpha,
    target_folder: targetFolder,
    output_stem: isBatch ? '' : outputStem.trim(),
    allow_larger: allowLarger,
    source_action: sample10s ? 'keep' : sourceAction,
    confirm_permanent_delete: sample10s ? false : confirmDelete,
    replace_in_place: sample10s ? false : replaceInPlace,
    sample_10s: sample10s,
  })

  const canRun =
    !disabled &&
    !submitting &&
    (!isStandardCodec || (parseFloat(targetMb) > 0 && (!est || est.ok))) &&
    (sourceAction !== 'delete' || confirmDelete)

  return (
    <div className="space-y-2.5">
      {/* Row 1: Target Size (decimal MB) + Output Format */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
        <div className="md:col-span-6 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[10px] text-ink-2">
            <span>Target Size (decimal MB · 1 MB = 1,000,000 B)</span>
            {!isStandardCodec && <span className="text-ink-muted italic">Fixed/lossless codec</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Input
              type="number"
              min="0.5"
              step="any"
              size="xs"
              value={targetMb}
              disabled={!isStandardCodec}
              onChange={(e) => setTargetMb(e.target.value)}
              placeholder="e.g. 100"
              className="w-24 font-mono"
              aria-label="Target size in decimal MB"
            />
            {QUICK_MB.map((mb) => (
              <button
                key={mb}
                type="button"
                disabled={!isStandardCodec}
                onClick={() => setTargetMb(String(mb))}
                className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] border cursor-pointer transition-colors ${
                  parseFloat(targetMb) === mb && isStandardCodec
                    ? 'border-accent bg-elevated text-accent font-medium'
                    : 'border-line-subtle bg-input text-ink-muted hover:text-ink'
                }`}
              >
                {mb} MB
              </button>
            ))}
            {meta?.size_mb_dec > 2 && !isBatch && isStandardCodec && (
              <button
                type="button"
                onClick={() => setTargetMb(String(Math.max(1, Math.round(meta.size_mb_dec * 0.5))))}
                className="px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] border border-line-subtle bg-input text-ink-muted hover:text-ink cursor-pointer"
                title="Set to 50% of current file size"
              >
                50%
              </button>
            )}
          </div>
        </div>

        <label className="md:col-span-3 space-y-0.5 text-[10px] text-ink-2">
          <span>Output Format (1-step)</span>
          <Select size="xs" value={container} onChange={(e) => setContainer(e.target.value)} className="w-full">
            {CONTAINER_OPTIONS.filter((o) => !(hasAlpha && preserveAlpha && o.value === 'mp4')).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="md:col-span-3 space-y-0.5 text-[10px] text-ink-2">
          <span>Video Codec</span>
          <Select size="xs" value={codec} onChange={(e) => setCodec(e.target.value)} className="w-full">
            {availableCodecs.map((c) => (
              <option key={c} value={c}>
                {CODEC_LABELS[c] || c}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* Row 2: Engine, Audio, Tracks, Resolution, Destination */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Engine</span>
          <Select size="xs" value={engine} disabled={!isStandardCodec || codec === 'vp9'} onChange={(e) => setEngine(e.target.value)} className="w-full">
            <option value="auto">{caps?.nvenc_available ? 'Auto (GPU → CPU)' : 'Auto (CPU 2-Pass)'}</option>
            <option value="cpu_2pass">CPU 2-Pass (Most exact)</option>
            {caps?.nvenc_available && <option value="gpu_nvenc">GPU NVENC (Fastest)</option>}
          </Select>
          {caps?.nvenc_available && caps?.nvenc_source === 'system' && (
            <span className="block text-[9px] text-ink-muted leading-tight" title={caps.nvenc_reason || ''}>
              NVENC via system FFmpeg (portable build needs newer driver)
            </span>
          )}
          {caps?.nvenc_compiled && !caps?.nvenc_available && caps?.nvenc_reason && (
            <span className="block text-[9px] text-warning leading-tight" title={caps.nvenc_reason}>
              GPU NVENC unavailable: {caps.nvenc_reason.replace(/\[[^\]]+\]\s*/g, '')}
            </span>
          )}
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Audio Bitrate</span>
          <Select size="xs" value={audioMode} onChange={(e) => setAudioMode(e.target.value)} className="w-full">
            {audioOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Audio Tracks</span>
          <Select size="xs" value={audioTracks} onChange={(e) => setAudioTracks(e.target.value)} className="w-full">
            <option value="all">Keep ALL tracks{meta?.audio_count > 1 ? ` (${meta.audio_count})` : ''}</option>
            <option value="first">First track only</option>
            <option value="none">Mute / No audio</option>
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Resolution (Same Ratio)</span>
          <Select size="xs" value={resolution} onChange={(e) => setResolution(e.target.value)} className="w-full">
            <option value="original">Keep Original ({meta?.aspect_ratio || 'same'})</option>
            <option value="1080p">Max 1080p (short side)</option>
            <option value="720p">Max 720p (short side)</option>
            <option value="480p">Max 480p (short side)</option>
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Save To</span>
          <Select size="xs" value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)} className="w-full">
            <option value="">Same folder as original</option>
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* Alpha / HDR / 10-bit Notices & Bitrate Estimate */}
      {hasAlpha && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-warning/30 bg-elevated px-2.5 py-1.5 text-[10px]">
          <span className="text-ink">
            <strong>Transparent alpha detected</strong> ({meta.pix_fmt || 'alpha_mode'}). Alpha-safe codecs keep transparency; compression ratio varies by content (less on heavy gradients/glows).
          </span>
          <label className="inline-flex items-center gap-1 text-ink cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={preserveAlpha}
              onChange={(e) => setPreserveAlpha(e.target.checked)}
              className="accent-current cursor-pointer"
            />
            <span>Preserve alpha</span>
          </label>
        </div>
      )}

      {isStandardCodec && (meta?.is_10bit || meta?.is_hdr) && (
        <Alert tone="warning" compact>
          10-bit / HDR source will be converted to 8-bit <code className="font-mono">yuv420p</code> SDR for compatibility (irreversible — keep original until verified).
        </Alert>
      )}

      {est && (
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          {est.ok ? (
            <>
              <Badge tone={est.qualityTone} size="xxs">
                {est.qualityLabel}
              </Badge>
              <span className="font-mono text-ink-2">
                ~{est.videoKbps.toLocaleString()} kbps video
                {est.keptTracks > 0 ? ` · ${est.keptTracks}× ${est.audioKbps}k audio` : ' · no audio'}
                {` · ${est.outW}×${est.outH}`}
              </span>
              <span className="text-ink-muted">(auto-retries once if slightly over target)</span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 text-danger">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {est.error}
            </span>
          )}
        </div>
      )}

      <SourceActionControl
        sourceAction={sourceAction}
        onChangeAction={setSourceAction}
        confirmDelete={confirmDelete}
        onChangeConfirm={setConfirmDelete}
        replaceInPlace={replaceInPlace}
        onChangeReplace={setReplaceInPlace}
      />

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!isBatch && (
            <Input
              size="xs"
              value={outputStem}
              onChange={(e) => setOutputStem(e.target.value)}
              placeholder="Output filename (optional)"
              className="w-48"
            />
          )}
          <label className="inline-flex items-center gap-1 text-[10px] text-ink-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowLarger}
              onChange={(e) => setAllowLarger(e.target.checked)}
              className="accent-current cursor-pointer"
            />
            <span>Allow larger output</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isBatch && (
            <Button
              variant="secondary"
              size="xs"
              icon={FlaskConical}
              disabled={!canRun && !(sourceAction === 'delete' && !confirmDelete && !disabled && (!est || est.ok))}
              onClick={() => onSubmit(buildPayload(true))}
              title="Encode a 10-second preview at the exact target bitrate (never deletes original)"
            >
              10s Sample
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            icon={Minimize2}
            loading={submitting}
            disabled={!canRun}
            onClick={() => onSubmit(buildPayload(false))}
          >
            {isBatch ? `Compress ${batchCount} Video${batchCount === 1 ? '' : 's'}` : `Compress to .${container.toUpperCase()}`}
          </Button>
        </div>
      </div>
    </div>
  )
}
