import { useMemo } from 'react'
import { FilePlus, FileText } from 'lucide-react'
import { API_URL, Button, MediaKindIcon, ToolDeckShell } from '@fstudio/sdk'

function collectTextFiles(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file' && (child.kind === 'text' || child.kind === 'subtitle')) {
      list.push(child)
    } else if (child.type === 'folder' && child.name !== 'license_proof') {
      list.push(...collectTextFiles(child))
    }
  }
  return list
}

export default function ScriptEditorDeck({
  currentProject,
  onClose,
  onRefreshProjects,
  onSelectFile,
  onNotify,
}) {
  const projectTextFiles = useMemo(() => collectTextFiles(currentProject), [currentProject])

  const scriptsFolderExists = (currentProject?.children || []).some(
    (c) => c.type === 'folder' && c.name === '01_Scripts_and_Prompts'
  )
  const defaultScriptFolder = scriptsFolderExists
    ? `${currentProject.path}/01_Scripts_and_Prompts`
    : currentProject?.path || ''

  const handleNewScript = async () => {
    const name = window.prompt('New script or prompt filename:', 'new_script.md')
    if (!name || !name.trim()) return
    const trimmed = name.trim()
    const targetPath = `${defaultScriptFolder}/${trimmed}`
    try {
      const res = await fetch(`${API_URL}/api/projects/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath, content: '' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Failed to create file')
      await onRefreshProjects?.()
      if (onSelectFile) {
        const lower = trimmed.toLowerCase()
        onSelectFile({
          name: trimmed,
          path: data.path || targetPath,
          type: 'file',
          kind:
            lower.endsWith('.srt') || lower.endsWith('.vtt') || lower.endsWith('.ass')
              ? 'subtitle'
              : 'text',
          size: 0,
        })
      }
      onNotify?.(`Created "${trimmed}"`, 'success')
    } catch (err) {
      onNotify?.(err.message, 'error')
    }
  }

  return (
    <ToolDeckShell
      title="Script Editor"
      subtitle="· Click any file to edit live (Ctrl+S to save)"
      icon={FileText}
      iconClassName="text-info"
      onClose={onClose}
      headerExtra={
        <Button variant="primary" size="xs" icon={FilePlus} onClick={handleNewScript}>
          New Script
        </Button>
      }
    >
      {projectTextFiles.length === 0 ? (
        <p className="text-xs text-ink-muted py-1">
          No scripts or text files in this project yet. Click &ldquo;New Script&rdquo; to create one.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {projectTextFiles.map((f) => (
            <Button
              key={f.path}
              variant="secondary"
              size="xs"
              onClick={() => onSelectFile?.(f)}
              title={f.path}
            >
              <MediaKindIcon kind={f.kind} className="w-3 h-3 shrink-0" />
              <span className="max-w-[180px] truncate">{f.name}</span>
            </Button>
          ))}
        </div>
      )}
    </ToolDeckShell>
  )
}
