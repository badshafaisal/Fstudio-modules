import { useEffect, useState } from 'react'
import { FolderDown, FolderOpen } from 'lucide-react'
import { API_URL, Button, Input } from '@fstudio/sdk'

export default function GlobalInboxSettings({
  prefs,
  activeBrowserKey,
  openFolderBrowser,
  registerSaveHandler,
}) {
  const [inboxInput, setInboxInput] = useState('')

  useEffect(() => {
    if (prefs) {
      setInboxInput(prefs.configured_global_inbox_dir || prefs.global_inbox_dir || '')
    }
  }, [prefs])

  useEffect(() => {
    if (!registerSaveHandler) return
    registerSaveHandler(async ({ createIfMissing }) => {
      const res = await fetch(`${API_URL}/api/settings/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          global_inbox_dir: inboxInput.trim(),
          create_if_missing: createIfMissing,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to save Global Downloads folder')
      }
    })
    return () => registerSaveHandler(null)
  }, [registerSaveHandler, inboxInput])

  return (
    <div className="pt-3.5 border-t border-line-subtle space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-ink inline-flex items-center gap-1.5">
          <FolderDown className="w-3.5 h-3.5 text-info" />
          <span>Global Downloads / Watch Folder</span>
        </label>
        <span className="text-[11px] text-ink-muted">Shared across every project</span>
      </div>

      {prefs && (
        <div className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-1.5 text-[11px] text-ink-2 flex items-center gap-2">
          <span className="text-ink-muted shrink-0">Watching:</span>
          <span className="font-mono text-info truncate" title={prefs.global_inbox_dir}>
            {prefs.global_inbox_dir}
          </span>
        </div>
      )}

      <div className="flex gap-2">
        <Input
          mono
          type="text"
          value={inboxInput}
          onChange={(e) => setInboxInput(e.target.value)}
          placeholder="e.g. ~/Downloads or D:\Downloads"
          className="flex-1 min-w-0"
        />
        <Button
          variant={activeBrowserKey === 'inbox' ? 'info' : 'secondary'}
          size="md"
          icon={FolderOpen}
          iconClassName="text-info"
          onClick={() =>
            openFolderBrowser?.({
              key: 'inbox',
              label: 'Global Downloads Folder',
              accent: 'text-info',
              startPath: inboxInput || prefs?.global_inbox_dir || '',
              onPick: setInboxInput,
            })
          }
          className="shrink-0"
        >
          {activeBrowserKey === 'inbox' ? 'Hide' : 'Browse'}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-ink-muted">Preset:</span>
        <Button
          variant="subtle"
          size="xs"
          onClick={() => setInboxInput(prefs?.default_downloads_dir || '')}
        >
          PC Downloads Folder (Auto)
        </Button>
      </div>
    </div>
  )
}
