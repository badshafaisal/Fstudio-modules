import { useEffect, useState } from 'react'
import { FileAudio } from 'lucide-react'
import { Button, Select } from '@fstudio/sdk'
import SourceActionControl from './SourceActionControl.jsx'

export default function AudioExtractPanel({
  audioFolders,
  defaultFolder,
  disabled,
  converting,
  onExtract,
}) {
  const [format, setFormat] = useState('audio_wav')
  const [target, setTarget] = useState('')
  const [sourceAction, setSourceAction] = useState('keep')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (audioFolders.length > 0 && !target) {
      setTarget(audioFolders[0].path)
    }
  }, [audioFolders, target])

  const canRun = !disabled && !converting && (sourceAction !== 'delete' || confirmDelete)

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Audio Format</span>
          <Select size="xs" value={format} onChange={(e) => setFormat(e.target.value)} className="w-full">
            <option value="audio_wav">WAV 48kHz PCM (DaVinci-ready)</option>
            <option value="audio_mp3">MP3 (Compact)</option>
          </Select>
        </label>

        <label className="space-y-0.5 text-[10px] text-ink-2">
          <span>Save To</span>
          <Select size="xs" value={target} onChange={(e) => setTarget(e.target.value)} className="w-full">
            {audioFolders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </Select>
        </label>

        <div className="flex justify-end">
          <Button
            variant="primary"
            size="sm"
            icon={FileAudio}
            loading={converting}
            disabled={!canRun}
            onClick={() =>
              onExtract({
                format,
                target_folder: target || defaultFolder,
                source_action: sourceAction,
                confirm_permanent_delete: confirmDelete,
              })
            }
          >
            {converting ? 'Extracting...' : 'Extract Audio'}
          </Button>
        </div>
      </div>

      <SourceActionControl
        sourceAction={sourceAction}
        onChangeAction={setSourceAction}
        confirmDelete={confirmDelete}
        onChangeConfirm={setConfirmDelete}
        showReplaceOption={false}
      />
    </div>
  )
}
