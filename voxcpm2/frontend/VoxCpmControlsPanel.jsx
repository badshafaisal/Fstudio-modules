import { Dices, Sliders } from 'lucide-react'
import { Button, Checkbox, FormField, IconButton, Input, Panel, Select } from '@fstudio/sdk'
import { QUALITY_PRESETS } from './voxcpmUtils.js'

export default function VoxCpmControlsPanel({
  cfgValue,
  setCfgValue,
  steps,
  setSteps,
  normalize,
  setNormalize,
  denoise,
  setDenoise,
  retryBadcase,
  setRetryBadcase,
  retryMaxTimes,
  setRetryMaxTimes,
  retryRatio,
  setRetryRatio,
  maxLen,
  setMaxLen,
  seed,
  setSeed,
  speed,
  setSpeed,
  pauseMs,
  setPauseMs,
  outputFormat,
  setOutputFormat,
  outputMode,
  setOutputMode,
  chunkChars,
  setChunkChars,
  computeDevice,
  setComputeDevice,
  cpuThreads,
  setCpuThreads,
  lowVramMode,
  setLowVramMode,
  optimize,
  setOptimize,
  gpuVramGb,
}) {
  return (
    <Panel className="p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-line-subtle">
        <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-accent" />
          VoxCPM2 Engine &amp; 6GB VRAM Controls
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {QUALITY_PRESETS.map((p) => (
            <Button
              key={p.id}
              size="xs"
              variant="subtle"
              onClick={() => {
                setCfgValue(p.cfg)
                setSteps(p.steps)
                setRetryBadcase(p.retry)
              }}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Primary Diffusion & Pacing Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <FormField label={`CFG Guidance (${Number(cfgValue).toFixed(2)})`} hint="1.0–3.0">
          <input
            type="range"
            min={0.5}
            max={4.0}
            step={0.05}
            value={cfgValue}
            onChange={(e) => setCfgValue(Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </FormField>

        <FormField label={`Diffusion Steps (${steps})`} hint="Quality vs Speed">
          <input
            type="range"
            min={4}
            max={30}
            step={1}
            value={steps}
            onChange={(e) => setSteps(Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </FormField>

        <FormField label={`Speed (${Number(speed).toFixed(2)}×)`} hint="Pitch-safe">
          <input
            type="range"
            min={0.7}
            max={1.4}
            step={0.02}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </FormField>

        <FormField label={`Sentence Pause (${pauseMs} ms)`} hint="Dynamic">
          <input
            type="range"
            min={0}
            max={1500}
            step={25}
            value={pauseMs}
            onChange={(e) => setPauseMs(Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </FormField>
      </div>

      {/* Batching, Format & Compute */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1 border-t border-line-subtle">
        <FormField label="Batch / Output Mode" className="sm:col-span-4">
          <Select size="xs" fullWidth value={outputMode} onChange={(e) => setOutputMode(e.target.value)}>
            <option value="stitch">Single Audio (Streamed Low-RAM)</option>
            <option value="batch_files">Batch Folder (Separate Clip per Chunk)</option>
          </Select>
        </FormField>

        <FormField label={`Chunk Size (${chunkChars} chars)`} hint="Smaller = Safer RAM" className="sm:col-span-3">
          <Input
            size="xs"
            mono
            type="number"
            min={80}
            max={400}
            step={20}
            value={chunkChars}
            onChange={(e) => setChunkChars(Number(e.target.value) || 160)}
          />
        </FormField>

        <FormField label="Output Format" className="sm:col-span-2">
          <Select size="xs" fullWidth value={outputFormat} onChange={(e) => setOutputFormat(e.target.value)}>
            <option value="wav">48kHz WAV</option>
            <option value="flac">48kHz FLAC</option>
            <option value="mp3">MP3 320k</option>
          </Select>
        </FormField>

        <FormField label="Compute Device" className="sm:col-span-3">
          <Select size="xs" fullWidth value={computeDevice} onChange={(e) => setComputeDevice(e.target.value)}>
            <option value="auto">Auto (Anti-Freeze GPU/CPU)</option>
            <option value="cuda">Force GPU (CUDA)</option>
            <option value="cpu">Force CPU (Zero VRAM)</option>
          </Select>
        </FormField>
      </div>

      {/* Seed & Max Tokens */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <FormField label="Seed (-1 = Random)" className="sm:col-span-4">
          <div className="flex items-center gap-1">
            <Input
              size="xs"
              mono
              type="number"
              min={-1}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              className="flex-1 min-w-0"
            />
            <IconButton
              size="xs"
              variant="secondary"
              icon={Dices}
              label="Randomize fixed seed"
              onClick={() => setSeed(String(Math.floor(Math.random() * 999999)))}
            />
          </div>
        </FormField>

        <FormField label="Max Tokens / Chunk" className="sm:col-span-4">
          <Input
            size="xs"
            mono
            type="number"
            min={256}
            max={4096}
            step={128}
            value={maxLen}
            onChange={(e) => setMaxLen(Number(e.target.value) || 2048)}
          />
        </FormField>

        <FormField label="CPU Threads (0 = Safe Auto)" className="sm:col-span-4">
          <Input
            size="xs"
            mono
            type="number"
            min={0}
            max={64}
            value={cpuThreads}
            onChange={(e) => setCpuThreads(Number(e.target.value) || 0)}
          />
        </FormField>
      </div>

      {/* Checkboxes + Badcase Retry Fine Controls */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
        <Checkbox label="Text Normalize (numbers/dates)" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
        <Checkbox
          label="ZipEnhancer Denoise (+500MB VRAM)"
          checked={denoise}
          onChange={(e) => setDenoise(e.target.checked)}
        />
        <Checkbox
          label="Auto-Retry Bad Generations"
          checked={retryBadcase}
          onChange={(e) => setRetryBadcase(e.target.checked)}
        />
        <Checkbox
          label={`6GB Low-VRAM Safe Mode${gpuVramGb && gpuVramGb <= 8 ? ' (Recommended)' : ''}`}
          checked={lowVramMode}
          onChange={(e) => {
            setLowVramMode(e.target.checked)
            if (e.target.checked) setOptimize(false)
          }}
        />
        <Checkbox
          label="torch.compile Optimize (12GB+ GPU)"
          checked={optimize}
          disabled={lowVramMode || computeDevice === 'cpu'}
          onChange={(e) => setOptimize(e.target.checked)}
        />
      </div>

      {retryBadcase && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-line-subtle">
          <FormField label="Max Auto-Retries" hint="1–6">
            <Input
              size="xs"
              mono
              type="number"
              min={1}
              max={6}
              value={retryMaxTimes}
              onChange={(e) => setRetryMaxTimes(Number(e.target.value) || 3)}
            />
          </FormField>
          <FormField label="Badcase Ratio Threshold" hint="Default 6.0">
            <Input
              size="xs"
              mono
              type="number"
              step="0.5"
              min={2}
              max={12}
              value={retryRatio}
              onChange={(e) => setRetryRatio(Number(e.target.value) || 6.0)}
            />
          </FormField>
        </div>
      )}
    </Panel>
  )
}
