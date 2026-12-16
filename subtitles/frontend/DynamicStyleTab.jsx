import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button, Input, Select } from '@fstudio/sdk'

function RangeControl({ field, value, onChange }) {
  const step = field.step ?? 1
  const numVal = value ?? field.default ?? 0
  return (
    <label className="space-y-0.5 text-[11px] text-ink-2">
      <div className="flex justify-between gap-2">
        <span className="truncate">{field.label}</span>
        <span className="font-mono text-ink shrink-0">
          {numVal}
          {field.suffix || ''}
        </span>
      </div>
      <input
        type="range"
        min={field.min ?? 0}
        max={field.max ?? 100}
        step={step}
        value={numVal}
        onChange={(e) =>
          onChange(step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value, 10))
        }
        className="w-full studio-range"
      />
    </label>
  )
}

function ColorControl({ field, value, onChange }) {
  const hex = value || field.default || '#FFFFFF'
  return (
    <label className="flex items-center justify-between gap-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2 py-1 text-[11px] text-ink-2 cursor-pointer">
      <span className="truncate">{field.label}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="font-mono text-[10px] text-ink-muted">{hex}</span>
        <input
          type="color"
          value={hex}
          onChange={(e) => onChange(e.target.value)}
          className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
        />
      </div>
    </label>
  )
}

function ToggleControl({ field, value, onChange }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] text-ink cursor-pointer select-none py-1">
      <input
        type="checkbox"
        checked={Boolean(value ?? field.default)}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-current cursor-pointer"
      />
      <span className="truncate">{field.label}</span>
    </label>
  )
}

function matchesShowWhen(sectionData, showWhen) {
  if (!showWhen || typeof showWhen !== 'object') return true
  return Object.entries(showWhen).every(([k, expected]) => {
    const cur = sectionData?.[k]
    if (Array.isArray(expected)) return expected.includes(cur)
    return cur === expected
  })
}

export default function DynamicStyleTab({
  tabSpec,
  style,
  fonts,
  onPatch,
  onUploadFont,
}) {
  const fileRef = useRef(null)
  const [uploading, setUploading] = useState(false)

  const handleFontFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !onUploadFont) return
    setUploading(true)
    try {
      const saved = await onUploadFont(file)
      if (saved?.family) onPatch('typography', { font_family: saved.family })
    } finally {
      setUploading(false)
    }
  }

  if (!tabSpec?.sections?.length) return null

  return (
    <div className="space-y-2.5">
      {tabSpec.sections.map((section) => {
        const secData = style?.[section.id] || {}
        const visibleFields = (section.fields || []).filter((f) =>
          matchesShowWhen(secData, f.show_when)
        )

        return (
          <div
            key={section.id}
            className="rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-2.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-ink">{section.title}</span>
              {section.header_action === 'upload_font' && (
                <div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".ttf,.otf"
                    onChange={handleFontFile}
                    className="hidden"
                  />
                  <Button
                    variant="subtle"
                    size="xs"
                    icon={Upload}
                    loading={uploading}
                    onClick={() => fileRef.current?.click()}
                  >
                    Upload .TTF / .OTF Font
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
              {visibleFields.map((field) => {
                const val = secData[field.key]
                const setVal = (next) => onPatch(section.id, { [field.key]: next })

                if (field.type === 'toggle') {
                  return <ToggleControl key={field.key} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'range') {
                  return <RangeControl key={field.key} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'color') {
                  return <ColorControl key={field.key} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'gradient') {
                  const arr = Array.isArray(val) && val.length >= 2 ? val : field.default || ['#FFFFFF', '#22D3EE']
                  return (
                    <div key={field.key} className="col-span-2 grid grid-cols-2 gap-2">
                      <ColorControl
                        field={{ ...field, label: 'Gradient Start' }}
                        value={arr[0]}
                        onChange={(c) => setVal([c, arr[1]])}
                      />
                      <ColorControl
                        field={{ ...field, label: 'Gradient End' }}
                        value={arr[1]}
                        onChange={(c) => setVal([arr[0], c])}
                      />
                    </div>
                  )
                }

                if (field.type === 'font') {
                  const curFont = val || field.default || 'DejaVu Sans'
                  return (
                    <label key={field.key} className="space-y-0.5 text-[10px] text-ink-2">
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={curFont}
                        onChange={(e) => setVal(e.target.value)}
                        className="w-full"
                      >
                        {!(fonts || []).some((f) => f.family === curFont) && (
                          <option value={curFont}>{curFont}</option>
                        )}
                        {(fonts || []).map((f) => (
                          <option key={`${f.source}-${f.family}`} value={f.family}>
                            {f.source === 'custom' ? '★ ' : ''}
                            {f.family}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )
                }

                if (field.type === 'ref_res') {
                  const refKey = `${secData.reference_width || 1920}x${secData.reference_height || 1080}`
                  return (
                    <label key={field.key} className="space-y-0.5 text-[10px] text-ink-2">
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={refKey}
                        onChange={(e) => {
                          const [rw, rh] = e.target.value.split('x').map((n) => parseInt(n, 10))
                          onPatch(section.id, { reference_width: rw, reference_height: rh })
                        }}
                        className="w-full"
                      >
                        <option value="1920x1080">1920×1080 (16:9 Ref)</option>
                        <option value="1080x1920">1080×1920 (9:16 Ref)</option>
                        <option value="1080x1080">1080×1080 (1:1 Ref)</option>
                      </Select>
                    </label>
                  )
                }

                if (field.type === 'select') {
                  const curVal = val ?? field.default ?? ''
                  const opts = field.options || []
                  return (
                    <label key={field.key} className="space-y-0.5 text-[10px] text-ink-2" title={field.hint || ''}>
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={curVal}
                        onChange={(e) => setVal(e.target.value)}
                        className="w-full"
                      >
                        {!opts.some((o) => o.value === curVal) && curVal !== '' && (
                          <option value={curVal}>{curVal}</option>
                        )}
                        {opts.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )
                }

                return (
                  <label key={field.key} className="space-y-0.5 text-[10px] text-ink-2">
                    <span>{field.label}</span>
                    <Input
                      size="xs"
                      value={val ?? field.default ?? ''}
                      onChange={(e) => setVal(e.target.value)}
                      placeholder={field.placeholder || ''}
                      className="w-full"
                    />
                  </label>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
