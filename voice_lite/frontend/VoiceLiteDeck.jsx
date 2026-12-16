import { useMemo, useRef, useState } from 'react'
import { AudioLines, Box, Cpu, Download, Loader2, MemoryStick, RefreshCw, Sparkles, Trash2, Zap } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  IconButton,
  Input,
  ProgressBar,
  Select,
  Textarea,
  ToolDeckShell,
} from '@fstudio/sdk'
import VoiceLiteQueue from './VoiceLiteQueue.jsx'
import { DEFAULT_PAUSE_CHIPS, estimateSpeechDuration, formatMb, useVoiceLite } from './useVoiceLite.js'

export default function VoiceLiteDeck({
  currentProject,
  droppedFile,
  onClose,
  onRefreshProjects,
  onReportJobs,
  onNotify,
  onOpenManager,
  settingsVersion,
}) {
  const textareaRef = useRef(null)
  const [activePlayJobId, setActivePlayJobId] = useState('')
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [showGetModels, setShowGetModels] = useState(false)
  const [rescanning, setRescanning] = useState(false)

  const vl = useVoiceLite({
    currentProject,
    droppedFile,
    onRefreshProjects,
    onReportJobs,
    onNotify,
    settingsVersion,
  })

  const insertTag = (tag) => {
    const el = textareaRef.current
    if (!el) {
      vl.setText((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${tag} `)
      return
    }
    const start = el.selectionStart ?? vl.text.length
    const end = el.selectionEnd ?? vl.text.length
    const before = vl.text.slice(0, start)
    const after = vl.text.slice(end)
    const padL = before && !/\s$/.test(before) ? ' ' : ''
    const padR = after && !/^\s/.test(after) ? ' ' : ''
    vl.setText(`${before}${padL}${tag}${padR}${after}`)
    requestAnimationFrame(() => {
      const pos = start + padL.length + tag.length + padR.length
      el.focus()
      el.setSelectionRange(pos, pos)
    })
  }

  const hw = vl.status?.hardware || {}
  const cores = Math.max(1, Number(hw.cpu_cores || 2))
  const recThreads = Math.max(1, Number(hw.recommended_cpu_threads || Math.max(1, cores - 2)))
  const savedThreads = Number(vl.status?.compute?.cpu_threads || 0)
  const threadOptions = useMemo(
    () =>
      Array.from(new Set([1, 2, 4, 6, 8, 12, 16, cores]))
        .filter((n) => n >= 1 && n <= cores)
        .sort((a, b) => a - b),
    [cores]
  )

  const runtimeReady = Boolean(vl.status?.runtime_installed)
  const gpuRuntimeReady = Boolean(vl.status?.gpu_runtime_installed)
  const gpuEligible = Boolean(hw.gpu_eligible)
  const effectiveDevice = vl.status?.effective_device || 'cpu'
  const installJob = vl.status?.active_install_job || null
  const activeDlMap = vl.status?.active_download_jobs || {}
  const modelReady = Boolean(vl.selectedModel)
  const pauseChips = vl.status?.pause_tags || DEFAULT_PAUSE_CHIPS
  const durationHint = estimateSpeechDuration(vl.text, vl.speed)

  const handleRescan = async () => {
    setRescanning(true)
    await vl.refresh()
    setRescanning(false)
  }

  return (
    <>
      <ToolDeckShell
        title="Voice Studio Lite"
        subtitle="· ONNX (Kokoro & Piper)"
        icon={AudioLines}
        iconClassName="text-info"
        onClose={onClose}
        headerExtra={
          <>
            {gpuEligible && runtimeReady && gpuRuntimeReady && (
              <Select
                size="xs"
                value={vl.deviceMode}
                onChange={(e) => vl.updateDevice(e.target.value)}
                title="Execution device (synced with Preferences & Voice Studio Pro)"
                aria-label="Compute device"
              >
                <option value="auto">Auto (GPU)</option>
                <option value="cuda">GPU (CUDA)</option>
                <option value="cpu">CPU</option>
              </Select>
            )}
            {gpuEligible && runtimeReady && !gpuRuntimeReady && (
              <Button
                size="xs"
                variant="secondary"
                icon={Zap}
                iconClassName="text-info"
                loading={vl.busyAction === 'enable_gpu' || Boolean(installJob)}
                onClick={vl.enableGpu}
                title="Upgrade runtime/venv-tts-cpu to onnxruntime-gpu for fast CUDA generation"
              >
                Enable GPU
              </Button>
            )}
            {effectiveDevice === 'cuda' ? (
              <Badge tone="info" size="xs" mono className="hidden sm:inline-flex" title={`ONNX CUDA on ${hw.gpu_name || 'NVIDIA GPU'}`}>
                <Zap className="w-3 h-3" />
                {hw.gpu_name || 'CUDA GPU'}
              </Badge>
            ) : (
              <>
                {hw.ram_free_gb > 0 && (
                  <Badge tone="info" size="xs" mono className="hidden sm:inline-flex" title="Available system RAM">
                    <MemoryStick className="w-3 h-3" />
                    RAM {hw.ram_free_gb} GB free
                  </Badge>
                )}
                <div className="inline-flex items-center gap-1" title="CPU threads (synced with Preferences)">
                  <Cpu className="w-3 h-3 text-ink-muted hidden sm:block" />
                  <Select
                    size="xs"
                    value={savedThreads}
                    onChange={(e) => vl.updateThreads(e.target.value)}
                    aria-label="CPU threads"
                  >
                    <option value={0}>Auto ({recThreads}T)</option>
                    {threadOptions.map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'thread' : 'threads'}
                        {n === cores ? ' (Max)' : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              </>
            )}
            {vl.status?.disk_usage?.total_mb > 0 && (
              <Badge tone="neutral" mono size="xs" title="runtime/venv-tts-cpu + downloaded Lite models">
                {formatMb(vl.status.disk_usage.total_mb)}
              </Badge>
            )}
            {runtimeReady && (
              <IconButton
                size="xs"
                variant="ghost"
                disabled={vl.busyAction === 'uninstall' || vl.hasActiveJob}
                onClick={() => setConfirmUninstall(true)}
                title="Remove isolated CPU runtime (keeps models & Voice Pro untouched)"
              >
                <Trash2 className="w-3.5 h-3.5 text-ink-muted" />
              </IconButton>
            )}
          </>
        }
      >
        {vl.loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Checking CPU voice runtime...</span>
          </div>
        ) : (
          <div className="space-y-3">
            {!runtimeReady ? (
              <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-panel p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold text-ink">
                      {gpuEligible ? 'Install ONNX Voice Runtime (GPU + CPU)' : 'Install CPU ONNX Runtime (~120 MB)'}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      {gpuEligible
                        ? `Creates isolated runtime/venv-tts-cpu/ with ONNX GPU (CUDA) for ${hw.gpu_name || 'your GPU'} + CPU fallback, Kokoro & Piper. Reuses Core CUDA libs.`
                        : 'Creates isolated runtime/venv-tts-cpu/ (ONNX Runtime, Kokoro & Piper — zero PyTorch, zero system installs).'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      size="xs"
                      variant="primary"
                      icon={gpuEligible ? Zap : Download}
                      loading={vl.busyAction === 'install' || Boolean(installJob)}
                      onClick={() => vl.installRuntime(gpuEligible ? true : false)}
                    >
                      {installJob ? 'Installing...' : gpuEligible ? 'Install (GPU + CPU)' : 'Install Runtime'}
                    </Button>
                    {gpuEligible && !installJob && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={vl.busyAction === 'install'}
                        onClick={() => vl.installRuntime(false)}
                      >
                        CPU Only (~120 MB)
                      </Button>
                    )}
                  </div>
                </div>
                {installJob && (
                  <div className="space-y-1">
                    <ProgressBar value={Number(installJob.percent || 8)} tone="info" />
                    <p className="text-[10px] text-ink-muted truncate">{installJob.detail}</p>
                  </div>
                )}
              </div>
            ) : vl.installedModels.length === 0 ? (
              <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-panel p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-xs font-semibold text-ink">No CPU Voice Models Installed</p>
                    <p className="text-[11px] text-ink-muted">
                      Download a model below or drop any Kokoro / Piper <span className="font-mono">.onnx</span> folder into <span className="font-mono">models/voice/</span> and click Rescan.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button size="xs" variant="ghost" icon={RefreshCw} loading={rescanning} onClick={handleRescan}>
                      Rescan
                    </Button>
                    {onOpenManager && (
                      <Button size="xs" variant="secondary" icon={Box} onClick={() => onOpenManager('models')}>
                        Model Manager
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {vl.engines.map((eng) => {
                    const dl = activeDlMap[eng.id]
                    return (
                      <Button
                        key={eng.id}
                        size="xs"
                        variant={eng.id === 'kokoro_v1' ? 'primary' : 'secondary'}
                        icon={Download}
                        loading={vl.busyAction === `dl:${eng.id}` || Boolean(dl)}
                        onClick={() => vl.downloadModel(eng.id)}
                      >
                        {dl ? `${eng.short_label} ${Math.round(dl.percent || 0)}%` : `${eng.short_label} (~${eng.estimated_mb} MB)`}
                      </Button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <form onSubmit={vl.generate} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <label htmlFor="vl-engine" className="text-[11px] text-ink-2 font-medium">
                        Installed Model ({vl.installedModels.length})
                      </label>
                      <div className="inline-flex items-center gap-0.5">
                        <IconButton size="xs" variant="ghost" disabled={rescanning} onClick={handleRescan} title="Rescan models/voice/">
                          <RefreshCw className={`w-3 h-3 ${rescanning ? 'animate-spin' : ''}`} />
                        </IconButton>
                        {vl.missingCatalogEngines.length > 0 && (
                          <Button size="xs" variant="ghost" icon={Download} onClick={() => setShowGetModels((v) => !v)}>
                            Get more
                          </Button>
                        )}
                        {onOpenManager && (
                          <IconButton size="xs" variant="ghost" onClick={() => onOpenManager('models')} title="Manage / delete models in Model Manager">
                            <Box className="w-3 h-3 text-ink-muted" />
                          </IconButton>
                        )}
                      </div>
                    </div>
                    <Select
                      id="vl-engine"
                      size="sm"
                      value={vl.selectedModel?.id || ''}
                      onChange={(e) => vl.setEngineId(e.target.value)}
                      className="w-full"
                    >
                      {vl.installedModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} · {m.ram_hint}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vl-voice" className="text-[11px] text-ink-2 font-medium block py-0.5">
                      Voice ({vl.voiceList.length})
                    </label>
                    <Select
                      id="vl-voice"
                      size="sm"
                      value={vl.voiceId}
                      onChange={(e) => vl.setVoiceId(e.target.value)}
                      className="w-full"
                    >
                      {vl.groupedVoices.map(([group, items]) => (
                        <optgroup key={group} label={group}>
                          {items.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  </div>
                </div>

                {showGetModels && vl.missingCatalogEngines.length > 0 && (
                  <div className="rounded-[var(--radius-xs)] border border-line-subtle bg-panel px-2.5 py-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-ink-muted mr-1">Download extra:</span>
                    {vl.missingCatalogEngines.map((eng) => {
                      const dl = activeDlMap[eng.id]
                      return (
                        <Button
                          key={eng.id}
                          size="xs"
                          variant="secondary"
                          icon={Download}
                          loading={vl.busyAction === `dl:${eng.id}` || Boolean(dl)}
                          onClick={() => vl.downloadModel(eng.id)}
                        >
                          {dl ? `${Math.round(dl.percent || 0)}%` : `${eng.short_label} (~${eng.estimated_mb} MB)`}
                        </Button>
                      )
                    })}
                  </div>
                )}

                {vl.selectedModel?.low_ram_warning && (
                  <Alert tone="warning" compact>
                    {vl.selectedModel.low_ram_warning}
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-ink-muted mr-0.5">Insert pause:</span>
                    {pauseChips.map((chip) => (
                      <Button key={chip} size="xs" variant="subtle" onClick={() => insertTag(chip)}>
                        {chip}
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    {durationHint && <span className="text-[10px] font-mono text-ink-muted">{durationHint}</span>}
                    {vl.projectScripts.length > 0 && (
                      <Select
                        size="xs"
                        value={vl.selectedScriptPath}
                        onChange={(e) => vl.loadScriptFile(e.target.value)}
                        aria-label="Load script file"
                      >
                        <option value="">Load from script...</option>
                        {vl.projectScripts.map((f) => (
                          <option key={f.path} value={f.path}>
                            {f.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                </div>

                <Textarea
                  ref={textareaRef}
                  rows={4}
                  value={vl.text}
                  onChange={(e) => vl.setText(e.target.value)}
                  placeholder="Write or paste your narration script here... (or drop a .txt / .md script from Media Bin)"
                  className="w-full"
                />

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-ink-muted">
                      <span>Pause</span>
                      <span className="font-mono">{vl.pauseMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={150}
                      max={1200}
                      step={10}
                      value={vl.pauseMs}
                      onChange={(e) => vl.setPauseMs(Number(e.target.value))}
                      className="w-full accent-[var(--accent-solid)] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-ink-muted">
                      <span>Speed</span>
                      <span className="font-mono">{vl.speed.toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.3}
                      step={0.01}
                      value={vl.speed}
                      onChange={(e) => vl.setSpeed(Number(e.target.value))}
                      className="w-full accent-[var(--accent-solid)] cursor-pointer"
                    />
                  </div>

                  <Select
                    size="xs"
                    value={vl.targetFolder}
                    onChange={(e) => vl.setTargetFolder(e.target.value)}
                    className="col-span-2 sm:col-span-1 w-full"
                    aria-label="Destination folder"
                  >
                    {vl.audioFolders.map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.label}
                      </option>
                    ))}
                  </Select>

                  <Input
                    value={vl.filename}
                    onChange={(e) => vl.setFilename(e.target.value)}
                    placeholder="voice_lite_01"
                    className="w-full"
                  />

                  <Select
                    size="xs"
                    value={vl.outputFormat}
                    onChange={(e) => vl.setOutputFormat(e.target.value)}
                    className="w-full"
                    aria-label="Output format"
                  >
                    <option value="wav">WAV (48k)</option>
                    <option value="mp3">MP3</option>
                  </Select>

                  <Button
                    type="submit"
                    size="xs"
                    variant="primary"
                    icon={Sparkles}
                    loading={vl.submitting}
                    disabled={vl.submitting || !modelReady || !vl.text.trim()}
                    className="w-full"
                  >
                    Generate
                  </Button>
                </div>
              </form>
            )}

            {vl.error && <Alert tone="error" compact>{vl.error}</Alert>}

            <VoiceLiteQueue
              jobs={vl.jobs}
              activePlayJobId={activePlayJobId}
              onPlayStart={setActivePlayJobId}
              onCancel={vl.cancelJob}
              onClearFinished={vl.clearFinished}
            />
          </div>
        )}
      </ToolDeckShell>

      <ConfirmDialog
        open={confirmUninstall}
        title="Remove CPU Voice Runtime?"
        message="Deletes runtime/venv-tts-cpu (~120 MB) to reclaim space. Your downloaded Kokoro/Piper models and Voice Studio Pro remain untouched."
        confirmLabel="Remove Runtime"
        tone="danger"
        onClose={() => setConfirmUninstall(false)}
        onConfirm={() => {
          setConfirmUninstall(false)
          vl.uninstallRuntime()
        }}
      />
    </>
  )
}
