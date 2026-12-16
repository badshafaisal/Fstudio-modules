import { Check } from 'lucide-react'
import { Button, Checkbox, Input } from '@fstudio/sdk'

export default function ProxySettingsBar({
  useProxy,
  setUseProxy,
  proxyUrl,
  setProxyUrl,
  savingProxy,
  proxySavedMsg,
  onSave,
  compact = false,
}) {
  return (
    <div
      className={
        compact
          ? 'flex flex-wrap items-center gap-1.5 pt-1 border-t border-line-subtle'
          : 'p-2.5 rounded-[var(--radius-xs)] border border-line bg-input flex flex-wrap items-center gap-2'
      }
    >
      <Checkbox
        label={compact ? 'Use' : 'Use Proxy'}
        checked={useProxy}
        onChange={(e) => setUseProxy(e.target.checked)}
        className={compact ? 'text-[11px]' : undefined}
      />
      <Input
        size="xs"
        mono
        type="text"
        value={proxyUrl}
        onChange={(e) => {
          setProxyUrl(e.target.value)
          if (e.target.value.trim() && !useProxy) setUseProxy(true)
        }}
        placeholder="http://127.0.0.1:7890 or socks5://user:pass@host:1080"
        className="flex-1 min-w-[180px]"
      />
      <Button
        variant="secondary"
        size="xs"
        onClick={onSave}
        disabled={savingProxy}
      >
        {savingProxy ? '...' : compact ? 'Save' : 'Save Default'}
      </Button>
      {proxySavedMsg &&
        (compact ? (
          <span className="inline-flex items-center gap-0.5 text-[10px] text-accent">
            <Check className="w-3 h-3" />
            {proxySavedMsg}
          </span>
        ) : (
          <span className="text-[11px] text-accent">{proxySavedMsg}</span>
        ))}
    </div>
  )
}
