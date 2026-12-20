import { useState } from 'react'
import { Link2, Plus } from 'lucide-react'
import { Alert, Button, FormField, Modal, Select, Textarea } from '@fstudio/sdk'
import { STAGE_OPTIONS } from './researchConstants.js'

export default function BulkAddModal({ open, onClose, onBulkAdd }) {
  const [rawText, setRawText] = useState('')
  const [stage, setStage] = useState('inbox')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const urls = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (urls.length === 0) {
      setError('Paste at least one URL (one per line).')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onBulkAdd({ urls: urls.slice(0, 50), stage })
      setRawText('')
      onClose?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bulk Paste Research Links"
      subtitle="· Auto-categorizes YouTube, Wikipedia, Archives & Web"
      icon={Link2}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="p-4 space-y-3">
        <FormField label="URLs (one per line · max 50)" hint={`${urls.length} detected`}>
          <Textarea
            rows={8}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={'https://www.youtube.com/shorts/...\nhttps://en.wikipedia.org/wiki/...\nhttps://catalog.archives.gov/id/...'}
            className="w-full font-mono text-[11px]"
          />
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
          <FormField label="Default Workflow Stage">
            <Select size="xs" value={stage} onChange={(e) => setStage(e.target.value)}>
              {STAGE_OPTIONS.filter((s) => s.id !== 'all').map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
          </FormField>

          <div className="flex items-center justify-end gap-1.5">
            <Button size="xs" variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="xs" variant="primary" icon={Plus} loading={busy} disabled={busy || urls.length === 0}>
              Add {urls.length} Link{urls.length === 1 ? '' : 's'}
            </Button>
          </div>
        </div>

        {error && <Alert tone="error" compact>{error}</Alert>}
      </form>
    </Modal>
  )
}
