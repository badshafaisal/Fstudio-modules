import { useRef, useState } from 'react'
import { Check, ImagePlus, ShieldCheck, Sparkles, UploadCloud, X } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  ChipGroup,
  DropZone,
  FormField,
  IconButton,
  Input,
  Panel,
} from '@fstudio/sdk'
import ProofUploadSlot from './ProofUploadSlot.jsx'
import { CHANGE_CHIPS, LICENSE_PRESETS, isDirectImageLink, normalizeWebUrl, todayIso } from './licenseConstants.js'

const RISKY_RE =
  /\b(by-sa|by-nc|by-nd|sharealike|share-alike|noncommercial|non-commercial|no\s*derivatives?|possibly\s+restricted|all\s+rights\s+reserved|copyrighted)\b/i

export default function DualUploadZone({
  onUploadNormal,
  onCaptureLicensed,
  onResolveUrl,
  onCheckDuplicateUrl,
  disabled = false,
}) {
  const normalInputRef = useRef(null)
  const licensedImgInputRef = useRef(null)

  const [normalDrag, setNormalDrag] = useState(false)
  const [licensedDrag, setLicensedDrag] = useState(false)
  const [normalBusy, setNormalBusy] = useState(false)

  const [openForm, setOpenForm] = useState(false)
  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState('')
  const [proofFile, setProofFile] = useState(null)
  const [proofPreview, setProofPreview] = useState('')

  const [fileName, setFileName] = useState('')
  const [sourcePageUrl, setSourcePageUrl] = useState('')
  const [imageDownloadUrl, setImageDownloadUrl] = useState('')
  const [originalSource, setOriginalSource] = useState('')
  const [licenseType, setLicenseType] = useState('')
  const [videoTime, setVideoTime] = useState('')
  const [downloadDate, setDownloadDate] = useState(todayIso())
  const [author, setAuthor] = useState('')
  const [changesMade, setChangesMade] = useState('')
  const [attributionText, setAttributionText] = useState('')
  const [resolving, setResolving] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dupMatches, setDupMatches] = useState([])
  const [formWarn, setFormWarn] = useState('')
  const [formErr, setFormErr] = useState('')

  const resetLicensedForm = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview)
    if (proofPreview) URL.revokeObjectURL(proofPreview)
    setImageFile(null)
    setImagePreview('')
    setProofFile(null)
    setProofPreview('')
    setFileName('')
    setSourcePageUrl('')
    setImageDownloadUrl('')
    setOriginalSource('')
    setLicenseType('')
    setVideoTime('')
    setDownloadDate(todayIso())
    setAuthor('')
    setChangesMade('')
    setAttributionText('')
    setDupMatches([])
    setFormWarn('')
    setFormErr('')
    setOpenForm(false)
  }

  const pickImageForLicensed = (file) => {
    if (!file) return
    if (imagePreview) URL.revokeObjectURL(imagePreview)
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
    setFileName((prev) => prev || file.name || 'licensed_image.jpg')
    setOpenForm(true)
    setFormErr('')
  }

  const pickProofFile = (file) => {
    if (!file) return
    if (proofPreview) URL.revokeObjectURL(proofPreview)
    setProofFile(file)
    setProofPreview(URL.createObjectURL(file))
    setFormErr('')
  }

  const handleNormalFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(Boolean)
    if (files.length === 0) return
    setNormalBusy(true)
    try {
      await onUploadNormal(files)
    } finally {
      setNormalBusy(false)
    }
  }

  const runDuplicateCheck = async (url) => {
    const clean = normalizeWebUrl(url)
    if (!onCheckDuplicateUrl || !clean.startsWith('http')) {
      setDupMatches([])
      return
    }
    const res = await onCheckDuplicateUrl(clean)
    setDupMatches(res?.matches || [])
  }

  const handleAutoFill = async () => {
    const raw = normalizeWebUrl(sourcePageUrl)
    if (!raw) return
    setSourcePageUrl(raw)
    setResolving(true)
    setFormErr('')
    setFormWarn('')
    try {
      const meta = await onResolveUrl(raw)
      const finalUrl = meta.source_page_url || raw
      if (meta.source_page_url) setSourcePageUrl(meta.source_page_url)
      if (meta.original_source) setOriginalSource(meta.original_source)
      if (meta.license_type) setLicenseType(meta.license_type)
      if (meta.author) setAuthor(meta.author)
      if (meta.attribution_text) setAttributionText(meta.attribution_text)
      // Only auto-set imageDownloadUrl if user hasn't already dropped/selected a local image file
      if (meta.image_download_url && !imageFile) setImageDownloadUrl(meta.image_download_url)
      if (meta.suggested_filename && !fileName) setFileName(meta.suggested_filename)
      if (meta.download_date) setDownloadDate(meta.download_date)
      if (meta.warning) setFormWarn(meta.warning)
      else if (!imageFile && !meta.image_download_url) {
        setFormWarn('Website URL loaded! Drop or Paste the image on the left if this site does not expose an auto-downloadable image.')
      }
      await runDuplicateCheck(finalUrl)
    } catch (err) {
      setFormErr(err.message)
    } finally {
      setResolving(false)
    }
  }

  const handlePasteImage = async (e) => {
    e?.stopPropagation?.()
    if (!navigator.clipboard?.read) {
      setFormErr('Click the Image box and press Ctrl+V to paste an image.')
      return
    }
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'))
        if (imgType) {
          const blob = await item.getType(imgType)
          pickImageForLicensed(new File([blob], `licensed_${Date.now()}.png`, { type: imgType }))
          return
        }
      }
      setFormErr('No image found in clipboard. Right-click an image → "Copy image", then click Paste.')
    } catch {
      setFormErr('Click the Image box and press Ctrl+V to paste.')
    }
  }

  const handlePasteProof = async () => {
    if (!navigator.clipboard?.read) {
      setFormErr('Click the Proof box and press Ctrl+V to paste screenshot.')
      return
    }
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'))
        if (imgType) {
          const blob = await item.getType(imgType)
          pickProofFile(new File([blob], 'proof.png', { type: imgType }))
          return
        }
      }
      setFormErr('No screenshot found in clipboard. Take a screenshot first, then paste.')
    } catch {
      setFormErr('Click the Proof area and press Ctrl+V to paste screenshot.')
    }
  }

  const handlePickChip = (chip) => {
    const cur = changesMade.trim()
    const next =
      chip === 'No changes'
        ? chip
        : cur && cur !== 'No changes' && !cur.toLowerCase().includes(chip.toLowerCase())
        ? `${cur}, ${chip}`
        : chip
    setChangesMade(next)
  }

  const handleSaveLicensed = async (e) => {
    e.preventDefault()
    const cleanPageUrl = normalizeWebUrl(sourcePageUrl)
    if (!imageFile && !imageDownloadUrl.trim()) {
      setFormErr('Drop, browse, or Paste an image on the left — or Auto-Fill a webpage that exposes an image.')
      return
    }
    setSaving(true)
    setFormErr('')
    try {
      await onCaptureLicensed({
        imageFile,
        proofFile,
        fileName: fileName.trim(),
        videoTime: videoTime.trim(),
        sourcePageUrl: cleanPageUrl,
        originalSource: originalSource.trim(),
        licenseType: licenseType.trim(),
        downloadDate: downloadDate.trim() || todayIso(),
        author: author.trim(),
        changesMade: changesMade.trim(),
        attributionText: attributionText.trim(),
        imageDownloadUrl: imageFile ? '' : imageDownloadUrl.trim(),
      })
      resetLicensedForm()
    } catch (err) {
      setFormErr(err.message)
    } finally {
      setSaving(false)
    }
  }

  const directLinkWarn = isDirectImageLink(sourcePageUrl)
  const riskyLicenseWarn = RISKY_RE.test(licenseType)

  return (
    <div className="space-y-2.5">
      {/* Equal 2-Column Dual Drop Boxes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <DropZone
          active={normalDrag}
          onDragOver={(e) => {
            e.preventDefault()
            setNormalDrag(true)
          }}
          onDragLeave={() => setNormalDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setNormalDrag(false)
            handleNormalFiles(e.dataTransfer.files)
          }}
          onClick={() => !disabled && normalInputRef.current?.click()}
          className="p-3 cursor-pointer bg-panel hover:bg-elevated"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ImagePlus className="w-4 h-4 text-info shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-ink">1. Normal Image Drop</div>
                <div className="text-[10.5px] text-ink-muted truncate">
                  AI / personal / thumbnails → saves instantly to <code className="font-mono">Assets/</code>
                </div>
              </div>
            </div>
            <Badge tone="info" size="xxs">
              {normalBusy ? 'Saving…' : 'Instant'}
            </Badge>
          </div>
          <input
            ref={normalInputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleNormalFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </DropZone>

        <DropZone
          active={licensedDrag || openForm}
          onDragOver={(e) => {
            e.preventDefault()
            setLicensedDrag(true)
          }}
          onDragLeave={() => setLicensedDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setLicensedDrag(false)
            const first = e.dataTransfer.files?.[0]
            if (first) pickImageForLicensed(first)
          }}
          onClick={() => !disabled && setOpenForm(true)}
          className="p-3 cursor-pointer bg-panel hover:bg-elevated border-accent-border"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-accent shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-ink">2. Licensed / Public Domain Drop</div>
                <div className="text-[10.5px] text-ink-muted truncate">
                  Drop image or click to add Page URL + Proof → <code className="font-mono">Licensed_Assets/</code>
                </div>
              </div>
            </div>
            <Badge tone="accent" size="xxs">
              + Proof &amp; CSV
            </Badge>
          </div>
        </DropZone>
      </div>

      {/* Expandable Box 2 Intake Form (Strict Grid Alignment) */}
      {openForm && (
        <Panel as="form" onSubmit={handleSaveLicensed} className="p-3.5 !border-accent-border space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-line-subtle">
            <span className="text-xs font-semibold text-ink inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-accent" />
              Save Licensed Asset + Proof (Auto-Fill or Manual · Any Website)
            </span>
            <IconButton size="xs" variant="ghost" icon={X} label="Close form" onClick={resetLicensedForm} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* Left Slots: Image + Proof */}
            <div className="lg:col-span-4 grid grid-cols-2 gap-2">
              <DropZone
                tabIndex={0}
                onPaste={(e) => {
                  const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'))
                  if (item) {
                    e.preventDefault()
                    pickImageForLicensed(item.getAsFile())
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  const f = e.dataTransfer.files?.[0]
                  if (f) pickImageForLicensed(f)
                }}
                className="p-2.5 flex flex-col items-center justify-center text-center min-h-[112px] focus:outline-none focus:border-accent"
              >
                {imagePreview ? (
                  <img src={imagePreview} alt="Asset" className="max-h-14 rounded-[var(--radius-xs)] object-contain mb-1" />
                ) : imageDownloadUrl ? (
                  <img src={imageDownloadUrl} alt="Asset" className="max-h-14 rounded-[var(--radius-xs)] object-contain mb-1" />
                ) : (
                  <UploadCloud className="w-4 h-4 text-ink-muted mb-1" />
                )}
                <span className="text-[10.5px] font-medium text-ink">
                  {imageFile ? 'Image Ready ✓' : imageDownloadUrl ? 'From Page URL ✓' : 'Image File'}
                </span>
                <div className="flex items-center gap-1 mt-1.5">
                  <Button size="xs" variant="secondary" onClick={handlePasteImage}>
                    Paste
                  </Button>
                  <Button size="xs" variant="subtle" onClick={() => licensedImgInputRef.current?.click()}>
                    File
                  </Button>
                </div>
                <input
                  ref={licensedImgInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) pickImageForLicensed(e.target.files[0])
                    e.target.value = ''
                  }}
                />
              </DropZone>

              <ProofUploadSlot
                variant="intake"
                proofUrl={proofPreview}
                hasFile={Boolean(proofFile)}
                onUploadProof={pickProofFile}
                onPasteClipboard={handlePasteProof}
              />
            </div>

            {/* Right Metadata Grid (Every Row Strictly Baseline-Aligned) */}
            <div className="lg:col-span-8 space-y-2.5">
              <FormField label="Source Page URL" hint="Any website page URL (not bare .jpg)">
                <Input
                  size="xs"
                  mono
                  value={sourcePageUrl}
                  onChange={(e) => setSourcePageUrl(e.target.value)}
                  onBlur={() => runDuplicateCheck(sourcePageUrl)}
                  placeholder="Paste ANY website URL (news, archive, blog, Wikimedia, LOC…)"
                  className="flex-1 min-w-0"
                />
                <Button
                  size="xs"
                  variant="secondary"
                  icon={Sparkles}
                  loading={resolving}
                  disabled={!sourcePageUrl.trim() || resolving}
                  onClick={handleAutoFill}
                >
                  Auto-Fill
                </Button>
              </FormField>

              {directLinkWarn && (
                <Alert tone="warning" compact>
                  This looks like a direct image link. Paste the webpage URL where the license text appears (or click Auto-Fill if Wikimedia).
                </Alert>
              )}
              {dupMatches.length > 0 && (
                <Alert tone="warning" compact>
                  Duplicate Source URL: already logged as{' '}
                  <strong className="font-mono">{dupMatches.map((m) => m.file_name).join(', ')}</strong>.
                </Alert>
              )}
              {riskyLicenseWarn && (
                <Alert tone="error" compact>
                  Risky / Avoid License detected (CC BY-SA, NonCommercial, NoDerivatives, or Restricted). Double-check before using on YouTube.
                </Alert>
              )}
              {formWarn && <Alert tone="info" compact>{formWarn}</Alert>}
              {formErr && <Alert tone="error" compact>{formErr}</Alert>}

              {/* Row 1: 3 Equal Columns */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-start">
                <FormField label="File Name" hint="Licensed_Assets/">
                  <Input
                    size="xs"
                    mono
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                    placeholder="01_earhart_1920.jpg"
                  />
                </FormField>
                <FormField label="Original Source / Archive ID">
                  <Input
                    size="xs"
                    value={originalSource}
                    onChange={(e) => setOriginalSource(e.target.value)}
                    placeholder="Library of Congress (hec.36880)"
                  />
                </FormField>
                <FormField label="License Type">
                  <Input
                    size="xs"
                    list="fstudio-license-presets"
                    value={licenseType}
                    onChange={(e) => setLicenseType(e.target.value)}
                    placeholder="Unverified (pick or type)"
                  />
                </FormField>
              </div>

              {/* Row 2: 2 Equal Columns (Chips in Footer so Inputs Align!) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
                <FormField label="Author / Creator" hint="For CC BY credit">
                  <Input
                    size="xs"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Photographer / Artist / Archive Agency"
                  />
                </FormField>
                <FormField
                  label="Changes Made"
                  hint="Optional"
                  footer={
                    <ChipGroup
                      size="xxs"
                      prefix="+"
                      items={CHANGE_CHIPS}
                      onPick={handlePickChip}
                      className="pt-0.5"
                    />
                  }
                >
                  <Input
                    size="xs"
                    value={changesMade}
                    onChange={(e) => setChangesMade(e.target.value)}
                    placeholder="Cropped, color graded..."
                  />
                </FormField>
              </div>

              {/* Row 3: Video Time · Download Date · Actions (12-Col Baseline Aligned) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1">
                <FormField label="Video Time" hint="Optional" className="sm:col-span-3">
                  <Input
                    size="xs"
                    mono
                    value={videoTime}
                    onChange={(e) => setVideoTime(e.target.value)}
                    placeholder="00:05 - 00:08"
                  />
                </FormField>
                <FormField label="Download Date" className="sm:col-span-3">
                  <Input
                    size="xs"
                    mono
                    value={downloadDate}
                    onChange={(e) => setDownloadDate(e.target.value)}
                  />
                </FormField>
                <div className="sm:col-span-6 flex items-center justify-end gap-1.5">
                  <Button size="xs" variant="subtle" onClick={resetLicensedForm}>
                    Cancel
                  </Button>
                  <Button type="submit" size="xs" variant="primary" icon={Check} loading={saving} disabled={saving}>
                    Save to Licensed_Assets &amp; CSV
                  </Button>
                </div>
              </div>
            </div>
          </div>

          <datalist id="fstudio-license-presets">
            {LICENSE_PRESETS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Panel>
      )}
    </div>
  )
}
