import { Sparkles } from 'lucide-react'
import { Checkbox, PillTabs, Select } from '@fstudio/sdk'
import {
  BIT_DEPTH_OPTIONS,
  CHANNEL_OPTIONS,
  FORMAT_OPTIONS,
  SAMPLE_RATE_OPTIONS,
} from './recorderConstants.js'

const MODE_TABS = [
  { id: 'polish', label: 'Audio Polish (Clean Studio)' },
  { id: 'raw', label: 'Raw (Unprocessed)' },
]

export default function PolishSettingsPanel({
  format,
  onChangeFormat,
  bitDepth,
  onChangeBitDepth,
  sampleRate,
  onChangeSampleRate,
  channels,
  onChangeChannels,
  dsp,
  onChangeDsp,
  keepRawBackup,
  onChangeKeepRawBackup,
  showBackupOption = true,
}) {
  const fmtMeta = FORMAT_OPTIONS.find((f) => f.id === format) || FORMAT_OPTIONS[0]
  const isPolish = dsp.polish_mode === 'polish'
  const showBitDepth = fmtMeta.supportsBitDepth

  const updateDsp = (patch) => onChangeDsp((prev) => ({ ...prev, ...patch }))

  return (
    <div className="rounded-[var(--radius-md)] border border-line bg-panel p-2.5 space-y-2.5">
      {/* Format, Bit Depth, Sample Rate, Channels */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Output Format</span>
          <Select size="xs" value={format} onChange={(e) => onChangeFormat(e.target.value)} className="w-full">
            {FORMAT_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Bit Depth</span>
          <Select
            size="xs"
            value={bitDepth}
            disabled={!showBitDepth}
            onChange={(e) => onChangeBitDepth(e.target.value)}
            className="w-full"
          >
            {BIT_DEPTH_OPTIONS.filter((b) => format !== 'flac' || b.id !== '32f').map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Sample Rate</span>
          <Select
            size="xs"
            value={sampleRate}
            disabled={format === 'raw_capture'}
            onChange={(e) => onChangeSampleRate(Number(e.target.value))}
            className="w-full"
          >
            {SAMPLE_RATE_OPTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Channels</span>
          <Select
            size="xs"
            value={channels}
            disabled={format === 'raw_capture'}
            onChange={(e) => onChangeChannels(e.target.value)}
            className="w-full"
          >
            {CHANNEL_OPTIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* Raw vs Audio Polish Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line-subtle">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
          <Sparkles className="w-3.5 h-3.5 text-accent" />
          <span>Audio Processing</span>
        </div>
        <PillTabs
          segmented
          options={MODE_TABS}
          value={dsp.polish_mode}
          onChange={(val) => updateDsp({ polish_mode: val })}
        />
      </div>

      {isPolish ? (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input p-2 text-[10.5px]">
          <div className="flex items-center justify-between gap-1">
            <Checkbox
              label="Noise Reduction"
              checked={dsp.denoise}
              onChange={(e) => updateDsp({ denoise: e.target.checked })}
            />
            {dsp.denoise && (
              <Select
                size="xs"
                value={dsp.denoise_level}
                onChange={(e) => updateDsp({ denoise_level: e.target.value })}
                className="w-20"
              >
                <option value="gentle">Gentle</option>
                <option value="medium">Medium</option>
                <option value="strong">Strong</option>
              </Select>
            )}
          </div>

          <Checkbox
            label="Rumble Filter (80 Hz)"
            checked={dsp.highpass_hz > 0}
            onChange={(e) => updateDsp({ highpass_hz: e.target.checked ? 80 : 0 })}
          />

          <Checkbox
            label="Voice Compressor"
            checked={dsp.compressor}
            onChange={(e) => updateDsp({ compressor: e.target.checked })}
          />

          <div className="flex items-center justify-between gap-1">
            <Checkbox
              label="Loudness Norm"
              checked={dsp.normalize_lufs !== null}
              onChange={(e) => updateDsp({ normalize_lufs: e.target.checked ? -16 : null })}
            />
            {dsp.normalize_lufs !== null && (
              <Select
                size="xs"
                value={String(dsp.normalize_lufs)}
                onChange={(e) => updateDsp({ normalize_lufs: Number(e.target.value) })}
                className="w-24"
              >
                <option value="-16">-16 LUFS (Voice)</option>
                <option value="-14">-14 LUFS (Loud)</option>
                <option value="-18">-18 LUFS (Soft)</option>
              </Select>
            )}
          </div>

          <Checkbox
            label="Auto-Trim Silence"
            checked={dsp.trim_silence}
            onChange={(e) => updateDsp({ trim_silence: e.target.checked })}
          />

          {showBackupOption && format !== 'raw_capture' && (
            <Checkbox
              label="Also save Raw .wav backup"
              checked={keepRawBackup}
              onChange={(e) => onChangeKeepRawBackup(e.target.checked)}
            />
          )}
        </div>
      ) : (
        <p className="text-[10.5px] text-ink-muted">
          Raw mode disables all noise reduction, compression, loudness normalization, and auto-silence trim — saving your exact capture at the selected format/bit depth.
        </p>
      )}
    </div>
  )
}
