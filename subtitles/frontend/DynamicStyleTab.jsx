import { useRef, useState } from 'react'
import { Play, Plus, Upload, X } from 'lucide-react'
import { Button, IconButton, Input, Select } from '@fstudio/sdk'
import { auditionSfxPattern } from './sfxPreview.js'
import { isEmptyValue } from './subtitleUtils.js'

const HEX6_RE = /^#[0-9a-fA-F]{6}$/
const HEX3_RE = /^#[0-9a-fA-F]{3}$/

function toPickerHex(val, fallback) {
  const tryVal = (v) => {
    if (typeof v !== 'string') return null
    const s = v.trim()
    if (HEX6_RE.test(s)) return s.toLowerCase()
    if (HEX3_RE.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase()
    return null
  }
  return tryVal(val) || tryVal(fallback) || '#ffffff'
}

function RangeControl({ field, value, onChange }) {
  const step = field.step ?? 1
  const min = field.min ?? 0
  const max = field.max ?? 100
  const empty = isEmptyValue(value)
  const numeric = empty ? Number(field.default ?? min) : Number(value)
  const safeSliderVal = Number.isFinite(numeric) ? Math.max(min, Math.min(max, numeric)) : min

  return (
    <div className="space-y-1 text-[11px] text-ink-2 min-w-0">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate" title={field.hint || field.label}>
          {field.label}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          {empty ? (
            <span className="font-mono text-[10px] text-ink-muted italic">empty</span>
          ) : (
            <>
              <span className="font-mono text-[10px] text-ink tabular-nums">
                {value}
                {field.suffix || ''}
              </span>
              <button
                type="button"
                onClick={() => onChange('')}
                className="p-0.5 rounded-[var(--radius-xs)] text-ink-muted hover:text-danger cursor-pointer"
                title={`Clear ${field.label} to empty ("")`}
                aria-label={`Clear ${field.label}`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </>
          )}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={safeSliderVal}
        onChange={(e) =>
          onChange(step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value, 10))
        }
        className={`w-full studio-range transition-opacity ${empty ? 'opacity-40 hover:opacity-80' : ''}`}
      />
    </div>
  )
}

function ColorControl({ field, value, onChange, onRemove = null }) {
  const empty = isEmptyValue(value)
  const pickerVal = toPickerHex(value, field.default)

  return (
    <div className="flex items-center justify-between gap-1.5 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2 py-1 text-[11px] text-ink-2 min-w-0">
      <span className="truncate">{field.label}</span>
      <div className="flex items-center gap-1 shrink-0">
        {empty ? (
          <span className="font-mono text-[10px] text-ink-muted italic">empty</span>
        ) : (
          <span className="font-mono text-[10px] text-ink uppercase">{String(value).trim()}</span>
        )}
        <label className="relative w-5 h-5 shrink-0 cursor-pointer" title={empty ? `Pick ${field.label}` : `Change ${field.label}`}>
          <span
            aria-hidden="true"
            style={empty ? undefined : { backgroundColor: pickerVal }}
            className={`block w-5 h-5 rounded-[var(--radius-xs)] border ${
              empty ? 'border-dashed border-line-strong bg-surface' : 'border-line'
            }`}
          />
          <input
            type="color"
            value={pickerVal}
            onChange={(e) => onChange(e.target.value.toUpperCase())}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            aria-label={field.label}
          />
        </label>
        {(!empty || onRemove) && (
          <button
            type="button"
            onClick={() => (onRemove ? onRemove() : onChange(''))}
            className="p-0.5 rounded-[var(--radius-xs)] text-ink-muted hover:text-danger cursor-pointer"
            title={onRemove ? 'Remove gradient stop' : `Clear ${field.label} to empty ("")`}
            aria-label={onRemove ? `Remove ${field.label}` : `Clear ${field.label}`}
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
    </div>
  )
}

function ToggleControl({ field, value, onChange }) {
  const checked = value === true
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] text-ink cursor-pointer select-none py-1 min-w-0">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="accent-current cursor-pointer shrink-0"
      />
      <span className={`truncate ${checked ? 'text-ink' : 'text-ink-2'}`}>{field.label}</span>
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
  presetMode = 'standard',
  style,
  fonts,
  sfxLibrary = null,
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
    <div className="@container space-y-2.5">
      {tabSpec.sections.map((section) => {
        const secData = style?.[section.id] || {}
        const visibleFields = (section.fields || []).filter(
          (f) => (!f.modes || f.modes.includes(presetMode)) && matchesShowWhen(secData, f.show_when)
        )
        if (!visibleFields.length) return null

        return (
          <div
            key={section.id}
            className="rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-3 space-y-2.5"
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
                    Upload .TTF / .OTF
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 @[380px]:grid-cols-2 @[600px]:grid-cols-3 gap-2.5 items-end">
              {visibleFields.map((field) => {
                const fKey = `${section.id}-${field.key}-${presetMode}`
                const val = secData[field.key]
                const setVal = (next) => onPatch(section.id, { [field.key]: next })

                if (field.type === 'toggle') {
                  return <ToggleControl key={fKey} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'range') {
                  return <RangeControl key={fKey} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'color') {
                  return <ColorControl key={fKey} field={field} value={val} onChange={setVal} />
                }

                if (field.type === 'gradient') {
                  const stops = Array.isArray(val) ? val : []
                  return (
                    <div key={fKey} className="col-span-full space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-ink-2">
                        <span>
                          {field.label}{' '}
                          <span className="font-mono text-ink-muted">({stops.length} stops)</span>
                        </span>
                        {stops.length < 4 && (
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={Plus}
                            onClick={() => setVal([...stops, ''])}
                          >
                            Add Stop
                          </Button>
                        )}
                      </div>
                      {stops.length === 0 ? (
                        <div className="rounded-[var(--radius-xs)] border border-dashed border-line-subtle bg-input px-2.5 py-1.5 text-[10px] text-ink-muted italic">
                          Empty gradient array ([]) — click Add Stop to add colors.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 @[380px]:grid-cols-2 @[600px]:grid-cols-3 gap-2">
                          {stops.map((stopHex, sIdx) => (
                            <ColorControl
                              key={`${field.key}-${sIdx}`}
                              field={{ ...field, label: `Stop ${sIdx + 1}` }}
                              value={stopHex}
                              onChange={(c) => {
                                const next = [...stops]
                                next[sIdx] = c
                                setVal(next)
                              }}
                              onRemove={() => setVal(stops.filter((_, i) => i !== sIdx))}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )
                }

                if (field.type === 'font') {
                  const curFont = isEmptyValue(val) ? '' : String(val)
                  return (
                    <label key={fKey} className="space-y-0.5 text-[10px] text-ink-2 min-w-0">
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={curFont}
                        onChange={(e) => setVal(e.target.value)}
                        className="w-full"
                      >
                        <option value="">— Empty —</option>
                        {curFont !== '' && !(fonts || []).some((f) => f.family === curFont) && (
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
                  const rw = secData.reference_width
                  const rh = secData.reference_height
                  const refKey = !isEmptyValue(rw) && !isEmptyValue(rh) ? `${rw}x${rh}` : ''
                  const known = new Set(['1920x1080', '1080x1920', '1080x1080', '1080x1350'])
                  return (
                    <label key={fKey} className="space-y-0.5 text-[10px] text-ink-2 min-w-0">
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={refKey}
                        onChange={(e) => {
                          if (!e.target.value) {
                            onPatch(section.id, { reference_width: '', reference_height: '' })
                            return
                          }
                          const [nw, nh] = e.target.value.split('x').map((n) => parseInt(n, 10))
                          onPatch(section.id, { reference_width: nw, reference_height: nh })
                        }}
                        className="w-full"
                      >
                        <option value="">— Empty —</option>
                        {refKey !== '' && !known.has(refKey) && <option value={refKey}>{refKey}</option>}
                        <option value="1920x1080">1920×1080 (16:9 Ref)</option>
                        <option value="1080x1920">1080×1920 (9:16 Ref)</option>
                        <option value="1080x1080">1080×1080 (1:1 Ref)</option>
                        <option value="1080x1350">1080×1350 (4:5 Ref)</option>
                      </Select>
                    </label>
                  )
                }

                if (field.type === 'sfx') {
                  const curVal = isEmptyValue(val) ? 'mech_thock' : String(val)
                  const builtinOpts = field.options || []
                  const packOpts = sfxLibrary?.packs || []
                  const fileOpts = sfxLibrary?.files || []
                  const allKnown = new Set([
                    ...builtinOpts.map((o) => o.value),
                    ...packOpts.map((p) => p.preset_id),
                    ...fileOpts.map((f) => f.id),
                  ])
                  return (
                    <div key={fKey} className="space-y-0.5 text-[10px] text-ink-2 min-w-0">
                      <span>{field.label}</span>
                      <div className="flex items-center gap-1">
                        <Select
                          size="xs"
                          value={curVal}
                          onChange={(e) => {
                            const nextId = e.target.value
                            setVal(nextId)
                            auditionSfxPattern(
                              nextId,
                              Number(secData.volume || 0.55),
                              Number(secData.pitch_variance ?? 0.08),
                              sfxLibrary
                            )
                          }}
                          className="flex-1 min-w-0"
                        >
                          {curVal && !allKnown.has(curVal) && <option value={curVal}>{curVal}</option>}
                          <optgroup label="Built-in Keyboard & Typewriter">
                            {builtinOpts.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </optgroup>
                          {packOpts.length > 0 && (
                            <optgroup label="Saved Sound Packs (Auto-Mix)">
                              {packOpts.map((pk) => (
                                <option key={pk.preset_id} value={pk.preset_id}>
                                  🎛 {pk.name} ({pk.items.length})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {fileOpts.length > 0 && (
                            <optgroup label="Master Sound Effects (data/sound_effects)">
                              {fileOpts.map((f) => (
                                <option key={f.id} value={f.id}>
                                  🎵 {f.label}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </Select>
                        <IconButton
                          variant="subtle"
                          size="xs"
                          className="text-accent shrink-0"
                          title="Audition selected sound / pack"
                          onClick={() =>
                            auditionSfxPattern(
                              curVal,
                              Number(secData.volume || 0.55),
                              Number(secData.pitch_variance ?? 0.08),
                              sfxLibrary
                            )
                          }
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </IconButton>
                      </div>
                    </div>
                  )
                }

                if (field.type === 'select') {
                  const curVal = isEmptyValue(val) ? '' : String(val)
                  const opts = field.options || []
                  return (
                    <label key={fKey} className="space-y-0.5 text-[10px] text-ink-2 min-w-0" title={field.hint || ''}>
                      <span>{field.label}</span>
                      <Select
                        size="xs"
                        value={curVal}
                        onChange={(e) => setVal(e.target.value)}
                        className="w-full"
                      >
                        <option value="">— Empty —</option>
                        {curVal !== '' && !opts.some((o) => o.value === curVal) && (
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
                  <label key={fKey} className="space-y-0.5 text-[10px] text-ink-2 min-w-0">
                    <span>{field.label}</span>
                    <Input
                      size="xs"
                      value={val ?? ''}
                      onChange={(e) => setVal(e.target.value)}
                      placeholder="empty"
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
