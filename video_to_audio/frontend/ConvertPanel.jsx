import { useEffect, useMemo, useState } from 'react'
import { ArrowLeftRight, FlaskConical } from 'lucide-react'
import { Alert, Button, Input, Select } from '@fstudio/sdk'
import SourceActionControl from './SourceActionControl.jsx'
import {
  CODEC_LABELS,
  CONTAINER_OPTIONS,
  CONTAINER_VIDEO_CODECS,
  CONVERT_PRESETS,
} from './videoToolsUtils.js'

export default function ConvertPanel({
  meta,
  folders,
  isBatch,
  batchCount,
  disabled,
  submitting,
  onSubmit,
}) {
  const [container, setContainer] = useState('mov')
  const [preset, setPreset] = useState('reencode')
  const [codec, setCodec] = useState('h264')
  const [alsoCompress, setAlsoCompress] = useState(false)
  const [targetMb, setTargetMb] = useState('')
  const [audioTracks, setAudioTracks] = useState('all')
  const [targetFolder, setTargetFolder] = useState('')
  const [outputStem, setOutputStem] = useState('')
  const [sourceAction, setSourceAction] = useState('keep')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [replaceInPlace, setReplaceInPlace] = useState(false)

  const canRemux = isBatch ? true : Boolean(meta?.can_remux_to?.[container])
  const selectedPreset = CONVERT_PRESETS.find((p) => p.value === preset) || CONVERT_PRESETS[1]

  // Keep container locked to valid target for special presets
  useEffect(() => {
    if (preset === 'davinci_free') {
      setContainer('mov')
      if (!codec.startsWith('dnxhr_')) setCodec('dnxhr_sq')
      setAlsoCompress(false)
    } else if (preset === 'davinci_studio') {
      if (container === 'mp4') setContainer('mov')
    } else if (preset === 'alpha_qtrle' || preset === 'alpha_png' || preset === 'alpha_prores_compact') {
      setContainer('mov')
      setAlsoCompress(false)
    } else if (preset === 'alpha_vp9_webm') {
      setContainer('webm')
      setCodec('vp9')
    } else if (preset === 'remux') {
      setAlsoCompress(false)
      if (!isBatch && meta && !meta.can_remux_to?.[container]) {
        setPreset('reencode')
      }
    }
  }, [codec, container, isBatch, meta, preset])

  const codecChoices = useMemo(() => {
    if (preset === 'davinci_free') return ['dnxhr_lb', 'dnxhr_sq', 'dnxhr_hq']
    return (CONTAINER_VIDEO_CODECS[container] || ['h264']).filter((c) => !c.startsWith('dnxhr_') && ['h264', 'h265', 'vp9'].includes(c))
  }, [container, preset])

  useEffect(() => {
    if ((preset === 'reencode' || preset === 'davinci_studio' || preset === 'davinci_free') && !codecChoices.includes(codec)) {
      if (codecChoices.length > 0) setCodec(codecChoices[0])
    }
  }, [codec, codecChoices, preset])

  const containerLocked = ['davinci_free', 'alpha_qtrle', 'alpha_png', 'alpha_prores_compact', 'alpha_vp9_webm'].includes(preset)
  const supportsTargetMb = preset === 'reencode' || preset === 'davinci_studio' || preset === 'alpha_vp9_webm'
  const showCodecPicker = preset === 'reencode' || preset === 'davinci_studio' || preset === 'davinci_free'

  const buildPayload = (sample10s) => ({
    mode: 'convert',
    container,
    convert_preset: preset,
    codec,
    engine: 'auto',
    target_mb: supportsTargetMb && alsoCompress && targetMb ? parseFloat(targetMb) : null,
    audio_mode: preset === 'davinci_free' || preset === 'davinci_studio' ? 'pcm_48k' : 'auto',
    audio_tracks: audioTracks,
    resolution: 'original',
    preserve_alpha: Boolean(meta?.has_alpha),
    target_folder: targetFolder,
    output_stem: isBatch ? '' : outputStem.trim(),
    source_action: sample10s ? 'keep' : sourceAction,
    confirm_permanent_delete: sample10s ? false : confirmDelete,
    replace_in_place: sample10s ? false : replaceInPlace,
    sample_10s: sample10s,
  })

  const canRun =
    !disabled &&
    !submitting &&
    (!alsoCompress || !supportsTargetMb || parseFloat(targetMb) > 0) &&
    (sourceAction !== 'delete' || confirmDelete)

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
        <label className="md:col-span-5 space-y-0.5 text-[10px] text-ink-2">
          <span>Conversion Mode / Preset</span>
          <Select size="xs" value={preset} onChange={(e) => setPreset(e.target.value)} className="w-full">
            {CONVERT_PRESETS.map((p) => (
              <option key={p.value} value={p.value} disabled={p.value === 'remux' && !canRemux}>
                {p.label}
                {p.value === 'remux' && !canRemux ? ' (incompatible)' : ''}
              </option>
            ))}
          </Select>
          <span className="block text-[9px] text-ink-muted">{selectedPreset.hint}</span>
        </label>

        <label className="md:col-span-2 space-y-0.5 text-[10px] text-ink-2">
          <span>Target Format</span>
          <Select size="xs" value={container} disabled={containerLocked} onChange={(e) => setContainer(e.target.value)} className="w-full">
            {CONTAINER_OPTIONS.filter((o) => !(preset === 'davinci_studio' && o.value === 'mp4')).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>

        {showCodecPicker && (
          <label className="md:col-span-3 space-y-0.5 text-[10px] text-ink-2">
            <span>{preset === 'davinci_free' ? 'DNxHR Profile' : 'Codec'}</span>
            <Select size="xs" value={codec} onChange={(e) => setCodec(e.target.value)} className="w-full">
              {codecChoices.map((c) => (
                <option key={c} value={c}>
                  {CODEC_LABELS[c] || c}
                </option>
              ))}
            </Select>
          </label>
        )}

        <label className={`${showCodecPicker ? 'md:col-span-2' : 'md:col-span-5'} space-y-0.5 text-[10px] text-ink-2`}>
          <span>Audio Tracks</span>
          <Select size="xs" value={audioTracks} onChange={(e) => setAudioTracks(e.target.value)} className="w-full">
            <option value="all">Keep ALL{meta?.audio_count > 1 ? ` (${meta.audio_count})` : ''}</option>
            <option value="first">First only</option>
            <option value="none">Remove</option>
          </Select>
        </label>
      </div>

      {/* Optional Also Compress + Save To */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {supportsTargetMb && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={alsoCompress}
                onChange={(e) => setAlsoCompress(e.target.checked)}
                className="accent-current cursor-pointer"
              />
              <span>Also compress to target MB:</span>
            </label>
          )}
          {supportsTargetMb && alsoCompress && (
            <Input
              type="number"
              min="0.5"
              step="any"
              size="xs"
              value={targetMb}
              onChange={(e) => setTargetMb(e.target.value)}
              placeholder="MB (decimal)"
              className="w-28 font-mono"
            />
          )}
        </div>

        <label className="flex items-center gap-1.5 text-[10px] text-ink-2">
          <span>Save To:</span>
          <Select size="xs" value={targetFolder} onChange={(e) => setTargetFolder(e.target.value)} className="max-w-[200px]">
            <option value="">Same folder as original</option>
            {folders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {preset === 'davinci_free' && (
        <Alert tone="warning" compact>
          DNxHR + PCM is an <strong>editing format</strong> for DaVinci Resolve Free on Linux. Output files are large — do not use this preset to save disk space.
        </Alert>
      )}
      {preset === 'alpha_vp9_webm' && (
        <Alert tone="info" compact>
          WebM VP9 Alpha is intended for web/archival playback. DaVinci Resolve lists VP9 in .mov/.mp4 rather than .webm — use QuickTime RLE or PNG .mov for Resolve.
        </Alert>
      )}

      <SourceActionControl
        sourceAction={sourceAction}
        onChangeAction={setSourceAction}
        confirmDelete={confirmDelete}
        onChangeConfirm={setConfirmDelete}
        replaceInPlace={replaceInPlace}
        onChangeReplace={setReplaceInPlace}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        {!isBatch ? (
          <Input
            size="xs"
            value={outputStem}
            onChange={(e) => setOutputStem(e.target.value)}
            placeholder="Output filename (optional)"
            className="w-48"
          />
        ) : (
          <span className="text-[10px] text-ink-muted">Batch jobs run sequentially (1 heavy encode at a time).</span>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {!isBatch && preset !== 'remux' && (
            <Button
              variant="secondary"
              size="xs"
              icon={FlaskConical}
              disabled={disabled || submitting}
              onClick={() => onSubmit(buildPayload(true))}
              title="Convert a 10-second preview (never deletes original)"
            >
              10s Sample
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            icon={ArrowLeftRight}
            loading={submitting}
            disabled={!canRun}
            onClick={() => onSubmit(buildPayload(false))}
          >
            {isBatch ? `Convert ${batchCount} Video${batchCount === 1 ? '' : 's'}` : `Convert to .${container.toUpperCase()}`}
          </Button>
        </div>
      </div>
    </div>
  )
}
