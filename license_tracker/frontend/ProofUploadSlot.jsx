import { useRef, useState } from 'react'
import { Camera, Upload } from 'lucide-react'
import { Button, DropZone } from '@fstudio/sdk'

/**
 * Reusable proof-screenshot paste/drop/upload box built on shared `DropZone`.
 * Variants:
 * - "compact": inline table cell inside LicenseGridRow
 * - "card": left visual rail inside CsvVisualCard
 * - "intake": Box 2 intake form inside DualUploadZone (with Paste + File buttons)
 */
export default function ProofUploadSlot({
  proofUrl = '',
  proofFileName = '',
  hasFile = false,
  variant = 'card',
  onUploadProof,
  onPasteClipboard = null,
  onOpenPreview = null,
}) {
  const inputRef = useRef(null)
  const [dragActive, setDragActive] = useState(false)

  const handlePaste = async (e) => {
    const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'))
    if (!item) return
    e.preventDefault()
    const file = item.getAsFile()
    if (file) await onUploadProof?.(file)
  }

  const handleDrop = async (e) => {
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (file) await onUploadProof?.(file)
  }

  const hiddenInput = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={(e) => {
        if (e.target.files?.[0]) onUploadProof?.(e.target.files[0])
        e.target.value = ''
      }}
    />
  )

  if (variant === 'intake') {
    return (
      <DropZone
        active={dragActive}
        tabIndex={0}
        onPaste={handlePaste}
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        title="Click here & press Ctrl+V to paste proof screenshot"
        className="p-2.5 flex flex-col items-center justify-center text-center min-h-[112px] border-accent-border focus:outline-none focus:border-accent"
      >
        {proofUrl ? (
          <img src={proofUrl} alt="Proof" className="max-h-14 rounded-[var(--radius-xs)] object-contain mb-1" />
        ) : (
          <Camera className="w-4 h-4 text-accent mb-1" />
        )}
        <span className="text-[10.5px] font-medium text-ink">
          {hasFile ? 'Proof Ready ✓' : 'Proof Screenshot'}
        </span>
        <div className="flex items-center gap-1 mt-1.5">
          {onPasteClipboard && (
            <Button size="xs" variant="secondary" onClick={onPasteClipboard}>
              Paste
            </Button>
          )}
          <Button size="xs" variant="subtle" onClick={() => inputRef.current?.click()}>
            File
          </Button>
        </div>
        {hiddenInput}
      </DropZone>
    )
  }

  const thumbSize = variant === 'compact' ? 'w-7 h-7' : 'w-9 h-9'

  return (
    <DropZone
      active={dragActive}
      tabIndex={0}
      onPaste={handlePaste}
      onDragOver={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
      title="Click here & press Ctrl+V to paste proof screenshot, or drop/upload"
      className="w-full p-1.5 flex items-center gap-1.5 focus:outline-none focus:border-accent"
    >
      {proofUrl ? (
        <button
          type="button"
          onClick={() => onOpenPreview?.()}
          className={`${thumbSize} rounded-[var(--radius-xs)] overflow-hidden border border-accent-border shrink-0 cursor-pointer`}
          title={proofFileName ? `Inspect ${proofFileName}` : 'Inspect proof'}
        >
          <img src={proofUrl} alt={proofFileName || 'Proof'} className="w-full h-full object-cover" />
        </button>
      ) : (
        <div className={`${thumbSize} rounded-[var(--radius-xs)] bg-elevated border border-line-subtle flex items-center justify-center shrink-0`}>
          <Camera className="w-3.5 h-3.5 text-ink-muted" />
        </div>
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <div className="text-[9.5px] font-mono text-ink truncate">
          {proofFileName || (variant === 'compact' ? 'Ctrl+V' : 'No proof (Ctrl+V)')}
        </div>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-0.5 text-[9.5px] text-accent hover:underline cursor-pointer mt-0.5"
        >
          <Upload className="w-2.5 h-2.5" />
          <span>{proofFileName ? 'Replace' : 'Upload'}</span>
        </button>
      </div>
      {hiddenInput}
    </DropZone>
  )
}
