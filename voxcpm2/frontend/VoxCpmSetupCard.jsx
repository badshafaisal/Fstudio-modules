import { useState } from 'react'
import { Cpu, Download, KeyRound, ShieldCheck, Trash2 } from 'lucide-react'
import { Alert, Badge, Button, Input, Panel, ProgressBar } from '@fstudio/sdk'
import { formatGb } from './voxcpmUtils.js'

export default function VoxCpmSetupCard({
  status,
  installing,
  onInstall,
  onSaveHfToken,
  onUninstall,
}) {
  const [showToken, setShowToken] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [savingToken, setSavingToken] = useState(false)

  const gpu = status?.gpu || {}
  const vramGb = gpu.vram_mb ? (gpu.vram_mb / 1024).toFixed(1) : null
  const activeInstall = status?.active_install_job
  const engineReady = Boolean(status?.engine_installed)
  const engineOutdated = Boolean(status?.engine_outdated)
  const modelReady = Boolean(status?.model_cached)

  const handleSaveToken = async () => {
    setSavingToken(true)
    try {
      await onSaveHfToken(tokenInput.trim())
      setTokenInput('')
      setShowToken(false)
    } finally {
      setSavingToken(false)
    }
  }

  return (
    <Panel className="p-3.5 space-y-3 border-accent-border">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-ink">
              {engineReady ? 'Download a VoxCPM Model' : 'Setup Standalone VoxCPM2 Studio Runtime'}
            </span>
            <Badge tone="accent" size="xxs">Apache 2.0 · Commercial Safe</Badge>
            <Badge tone="info" size="xxs">48 kHz · 30+ Languages</Badge>
            {vramGb ? (
              <Badge tone={Number(vramGb) < 8 ? 'warning' : 'neutral'} size="xxs">
                <Cpu className="w-2.5 h-2.5 inline mr-1" />
                {gpu.gpu_name || 'GPU'} ({vramGb} GB VRAM)
              </Badge>
            ) : (
              <Badge tone="neutral" size="xxs">CPU Mode Ready</Badge>
            )}
          </div>
          <p className="text-[11px] text-ink-2">
            Installs into its own isolated <code className="font-mono">runtime/venv-voxcpm/</code> (zero conflict with Chatterbox or Voice Lite).
            {Number(vramGb || 0) > 0 && Number(vramGb || 0) <= 8
              ? ' 6–8 GB GPU detected: Low-VRAM Safe Mode + automatic CPU fallback will protect against OOM crashes.'
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="subtle" icon={KeyRound} onClick={() => setShowToken((v) => !v)}>
            {status?.has_hf_token ? 'HF Token ✓' : 'HF Token (Optional)'}
          </Button>
          {engineReady && (
            <Button size="xs" variant="ghost" icon={Trash2} onClick={onUninstall} title="Remove runtime/venv-voxcpm and models">
              Uninstall
            </Button>
          )}
        </div>
      </div>

      {engineOutdated && (
        <Alert tone="error" compact>
          Outdated <strong>voxcpm v{status?.voxcpm_version}</strong> detected (this legacy 1.x build causes RAM spikes &amp; PC freezes with VoxCPM2!). Click <strong>Upgrade Runtime to VoxCPM 2.x</strong> below — takes ~1 min and keeps your already-downloaded 5 GB model!
        </Alert>
      )}

      {showToken && (
        <div className="flex items-center gap-2 bg-input border border-line-subtle rounded-[var(--radius-xs)] p-2">
          <Input
            size="xs"
            mono
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="hf_... (optional for faster Hugging Face downloads)"
            className="flex-1"
          />
          <Button size="xs" variant="primary" loading={savingToken} onClick={handleSaveToken}>
            Save
          </Button>
        </div>
      )}

      {activeInstall ? (
        <div className="space-y-1.5 bg-input border border-line-subtle rounded-[var(--radius-xs)] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-ink">{activeInstall.title || 'Installing VoxCPM2…'}</span>
            <span className="font-mono text-accent">{Math.round(Number(activeInstall.percent || 0))}%</span>
          </div>
          <ProgressBar value={Number(activeInstall.percent || 0)} />
          <div className="text-[10px] text-ink-muted truncate">{activeInstall.detail}</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <div className="rounded-[var(--radius-xs)] border border-accent-border bg-input p-2.5 flex flex-col justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-ink">VoxCPM2 (2B · Flagship)</span>
                <Badge tone="accent" mono size="xxs">~5.0 GB</Badge>
              </div>
              <p className="text-[10.5px] text-ink-muted">
                48 kHz studio output, 30+ languages, Voice Design, Zero-Transcript &amp; Ultimate Cloning.
                {Number(vramGb || 0) > 0 && Number(vramGb || 0) <= 6.5
                  ? ' On 6 GB GPU, auto-runs in Anti-Freeze Safe CPU Mode.'
                  : ''}
              </p>
            </div>
            <Button
              size="xs"
              variant="primary"
              icon={Download}
              loading={installing}
              disabled={installing}
              onClick={() => onInstall('voxcpm2')}
            >
              {engineOutdated
                ? 'Upgrade Runtime to VoxCPM 2.x'
                : engineReady
                ? 'Download VoxCPM2 (5.0 GB)'
                : 'Install Runtime + VoxCPM2'}
            </Button>
          </div>

          <div className="rounded-[var(--radius-xs)] border border-line bg-input p-2.5 flex flex-col justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-ink">VoxCPM 1.5 (800M · Fast 6GB)</span>
                <Badge tone="neutral" mono size="xxs">~1.95 GB</Badge>
              </div>
              <p className="text-[10.5px] text-ink-muted">
                Lighter 44.1 kHz EN/ZH model (~2.8 GB VRAM) — blazing fast on 6 GB GPUs for quick voice cloning &amp; testing.
              </p>
            </div>
            <Button
              size="xs"
              variant="secondary"
              icon={Download}
              loading={installing}
              disabled={installing}
              onClick={() => onInstall('voxcpm1.5')}
            >
              {engineReady ? 'Download VoxCPM 1.5 (1.95 GB)' : 'Install Runtime + VoxCPM 1.5'}
            </Button>
          </div>
        </div>
      )}

      {!modelReady && (
        <Alert tone="info" compact>
          <ShieldCheck className="w-3.5 h-3.5 inline mr-1.5" />
          Models are stored as portable files in <code className="font-mono">models/voice/</code> — you can also download or delete them anytime in <strong>Studio Manager</strong>.
          {status?.disk_usage?.total_mb > 0 && ` Current usage: ${formatGb(status.disk_usage.total_mb)}.`}
        </Alert>
      )}
    </Panel>
  )
}
