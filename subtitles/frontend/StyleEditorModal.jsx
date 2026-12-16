import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { BookmarkPlus, Pause, Play, RotateCcw, Save, SlidersHorizontal } from 'lucide-react'
import { Alert, Button, IconButton, Input, Modal, Select } from '@fstudio/sdk'
import { drawCueOnCanvas } from './canvasRenderer.js'
import DynamicStyleTab from './DynamicStyleTab.jsx'
import JsonAiTab from './JsonAiTab.jsx'
import { normalizeStyleV3, PRESET_SCHEMA_VERSION } from './subtitleUtils.js'

const STAGE_BACKGROUNDS = [
  { id: 'checker', label: 'Alpha' },
  { id: 'dark', label: 'Dark' },
  { id: 'bright', label: 'Bright' },
  { id: 'cinema', label: 'Scene' },
]

function buildSampleCue(rawText) {
  const tokens = String(rawText || 'THIS FIRE HOOK, WORKS!')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const list = tokens.length ? tokens : ['THIS', 'FIRE', 'HOOK!']
  const totalDur = Math.max(2.2, list.length * 0.65)
  const step = totalDur / list.length
  return {
    id: 'sample_preview',
    start: 0.0,
    end: totalDur,
    text: list.join(' '),
    emoji: '🔥',
    words: list.map((tok, i) => ({
      text: tok,
      start: Number((i * step).toFixed(3)),
      end: Number(((i + 1) * step).toFixed(3)),
      highlight: false,
      emphasis: i === Math.min(1, list.length - 1),
      marker: false,
    })),
  }
}

function stageBgStyle(mode) {
  if (mode === 'dark') return { backgroundColor: '#0B0C10' }
  if (mode === 'bright') return { backgroundColor: '#E5E7EB' }
  if (mode === 'cinema') {
    return {
      backgroundImage:
        'linear-gradient(135deg, #1E293B 0%, #334155 45%, #0F172A 100%)',
    }
  }
  return {
    backgroundColor: '#16171C',
    backgroundImage:
      'linear-gradient(45deg, rgba(255,255,255,0.08) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.08) 75%), linear-gradient(45deg, rgba(255,255,255,0.08) 25%, transparent 25%, transparent 75%, rgba(255,255,255,0.08) 75%)',
    backgroundPosition: '0 0, 10px 10px',
    backgroundSize: '20px 20px',
  }
}

export default function StyleEditorModal({
  open,
  initialTab = 'typography',
  isNewMode = false,
  baseStyle,
  activePreset,
  styleSchema,
  fonts,
  onClose,
  onApplyToDraft,
  onSavePreset,
  onImportPresetsJson,
  onUploadFont,
}) {
  const schemaTabs = useMemo(() => styleSchema?.tabs || [], [styleSchema])
  const allTabs = useMemo(
    () => [
      ...schemaTabs.map((t) => ({ id: t.id, label: t.label, spec: t })),
      { id: 'json', label: 'JSON / AI', spec: null },
    ],
    [schemaTabs]
  )
  const schemaDefaults = styleSchema?.defaults || null
  const idPrefix = useId()
  const boxRef = useRef(null)
  const canvasRef = useRef(null)
  const tabRefs = useRef({})
  const prevOpenRef = useRef(false)
  const startTsRef = useRef(performance.now())

  const [tab, setTab] = useState(initialTab)
  const [localStyle, setLocalStyle] = useState(() => normalizeStyleV3(baseStyle))
  const [meta, setMeta] = useState({
    name: '',
    category: 'Custom',
    role: 'subtitle',
    tags: [],
    description: '',
  })
  const [sampleText, setSampleText] = useState('THIS FIRE HOOK, WORKS!')
  const [stageBg, setStageBg] = useState('checker')
  const [stageSize, setStageSize] = useState({ w: 680, h: 172 })
  const [animating, setAnimating] = useState(true)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const sampleCue = useMemo(() => buildSampleCue(sampleText), [sampleText])

  // Keep live refs so dragging sliders NEVER tears down rAF or resets animation to t=0!
  const styleRef = useRef(localStyle)
  styleRef.current = localStyle
  const cueRef = useRef(sampleCue)
  cueRef.current = sampleCue
  const sizeRef = useRef(stageSize)
  sizeRef.current = stageSize
  const animRef = useRef(animating)
  animRef.current = animating

  // Initialize modal state ONLY on open transition (false -> true) so polling never resets edits
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current
    prevOpenRef.current = open
    if (!justOpened) return
    const firstTabId = schemaTabs[0]?.id || 'json'
    setTab(initialTab === 'new' ? firstTabId : initialTab || firstTabId)
    setLocalStyle(normalizeStyleV3(baseStyle, schemaDefaults))
    setMeta({
      name: isNewMode
        ? `${baseStyle?.preset_name || 'Custom'} Pro`
        : activePreset?.name || baseStyle?.preset_name || 'Custom Style',
      category: activePreset?.category || 'Custom',
      role: activePreset?.role || 'subtitle',
      tags: activePreset?.tags || [],
      description: activePreset?.description || '',
    })
    startTsRef.current = performance.now()
    setErr('')
  }, [activePreset, baseStyle, initialTab, isNewMode, open])

  // Track responsive preview container width via ResizeObserver
  useEffect(() => {
    if (!open) return
    const el = boxRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      if (r.width > 60 && r.height > 60) {
        setStageSize({ w: Math.round(r.width), h: Math.round(r.height) })
      }
    }
    measure()
    const obs = new ResizeObserver(measure)
    obs.observe(el)
    return () => obs.disconnect()
  }, [open])

  // Stable 60fps Canvas preview render loop (reads refs; zero flicker on slider drag!)
  useEffect(() => {
    if (!open) return
    let rafId = 0

    const drawNow = (now) => {
      const cv = canvasRef.current
      const box = boxRef.current
      const st = styleRef.current
      const cue = cueRef.current
      const isAnim = animRef.current
      const measuredW = box?.clientWidth ? Math.round(box.clientWidth) : sizeRef.current.w
      const measuredH = box?.clientHeight ? Math.round(box.clientHeight) : sizeRef.current.h
      const pw = Math.max(200, measuredW)
      const ph = Math.max(120, measuredH)

      if (cv) {
        if (cv.style.width !== `${pw}px` || cv.style.height !== `${ph}px`) {
          cv.style.width = `${pw}px`
          cv.style.height = `${ph}px`
        }
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        const cw = Math.round(pw * dpr)
        const ch = Math.round(ph * dpr)
        if (cv.width !== cw || cv.height !== ch) {
          cv.width = cw
          cv.height = ch
        }
        const ctx = cv.getContext('2d')
        if (ctx) {
          ctx.save()
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, pw, ph)

          const loopDur = cue.end + 0.35
          const tSec = isAnim
            ? ((now - startTsRef.current) / 1000) % loopDur
            : cue.words[Math.min(1, cue.words.length - 1)]?.start + 0.25 || 0.9

          // Use a balanced preview reference height (~310px) so font_size=66 renders crisp ~36px,
          // and EVERY slider (size, stroke, glow, extrusion, shadow, padding) scales proportionally!
          const previewStyle = {
            ...st,
            layout: {
              ...st.layout,
              reference_width: 550,
              reference_height: 310,
              alignment: 5,
              pos_x: 0.5,
              pos_y: st.decorations?.emoji_enabled && st.decorations?.emoji_position !== 'inline' ? 0.62 : 0.52,
            },
          }

          drawCueOnCanvas(ctx, {
            seg: cue,
            style: previewStyle,
            currentTime: Math.min(cue.end - 0.02, Math.max(0, tSec)),
            canvasW: pw,
            canvasH: ph,
            playing: isAnim,
          })
          ctx.restore()
        }
      }
      rafId = requestAnimationFrame(drawNow)
    }

    rafId = requestAnimationFrame(drawNow)
    return () => cancelAnimationFrame(rafId)
  }, [open])

  const patchSection = (section, patch) => {
    // Re-trigger enter motion cleanly only when user picks a different enter/exit animation
    if (section === 'motion' && ('enter_type' in patch || 'easing' in patch)) {
      startTsRef.current = performance.now()
    }
    setLocalStyle((prev) => ({
      ...prev,
      [section]: { ...(prev[section] || {}), ...patch },
    }))
  }

  const handleReplay = () => {
    startTsRef.current = performance.now()
    setAnimating(true)
  }

  const handleTabKeyDown = (e, idx) => {
    let next = idx
    if (e.key === 'ArrowRight') next = (idx + 1) % allTabs.length
    else if (e.key === 'ArrowLeft') next = (idx - 1 + allTabs.length) % allTabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = allTabs.length - 1
    else return
    e.preventDefault()
    const nextId = allTabs[next].id
    setTab(nextId)
    const el = tabRefs.current[nextId]
    el?.focus()
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const handleSave = async (asNew) => {
    if (!meta.name.trim()) {
      setErr('Preset name is required.')
      return
    }
    setSaving(true)
    setErr('')
    try {
      await onSavePreset(
        {
          schema_version: PRESET_SCHEMA_VERSION,
          name: meta.name.trim(),
          category: meta.category.trim() || 'Custom',
          role: meta.role,
          tags: meta.tags,
          description: meta.description,
          config: localStyle,
        },
        asNew ? null : activePreset?.id || null
      )
      onClose()
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Subtitle Style & Preset Studio"
      subtitle="· v3 Engine (1:1 Transparent .mov Parity)"
      icon={SlidersHorizontal}
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-col min-h-0 overflow-hidden">
        {/* Live Full-Width Interactive Sample Stage */}
        <div className="px-4 py-2.5 bg-stage border-b border-line-subtle space-y-2 shrink-0">
          <div
            ref={boxRef}
            style={stageBgStyle(stageBg)}
            className="w-full h-[172px] rounded-[var(--radius-xs)] border border-line-subtle overflow-hidden relative flex items-center justify-center"
          >
            <canvas
              ref={canvasRef}
              style={{ width: `${stageSize.w}px`, height: `${stageSize.h}px` }}
              className="block pointer-events-none"
            />
          </div>

          {/* Preview Stage Mini Toolbar: Sample Text, Background Switch, Replay & Play/Pause */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <span className="text-ink-muted shrink-0">Preview Text:</span>
              <Input
                size="xs"
                value={sampleText}
                onChange={(e) => setSampleText(e.target.value)}
                placeholder="Type sample subtitle..."
                className="flex-1 max-w-[260px]"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <div className="inline-flex rounded-[var(--radius-xs)] border border-line-subtle bg-surface p-0.5">
                {STAGE_BACKGROUNDS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setStageBg(bg.id)}
                    className={`px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] cursor-pointer transition-colors ${
                      stageBg === bg.id
                        ? 'bg-accent-solid text-stage font-medium'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>

              <IconButton variant="secondary" size="xs" onClick={handleReplay} title="Replay enter animation">
                <RotateCcw className="w-3 h-3" />
              </IconButton>
              <IconButton
                variant={animating ? 'primary' : 'secondary'}
                size="xs"
                onClick={() => setAnimating((v) => !v)}
                title={animating ? 'Pause loop (inspect static frame)' : 'Play animation loop'}
              >
                {animating ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </IconButton>
            </div>
          </div>
        </div>

        {/* Accessible Single-Row Horizontally Scrollable Tablist */}
        <div
          role="tablist"
          aria-label="Subtitle style categories"
          className="px-4 bg-panel border-b border-line-subtle flex items-center gap-1 overflow-x-auto shrink-0"
        >
          {allTabs.map((t, idx) => {
            const selected = tab === t.id
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el
                }}
                id={`${idPrefix}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                onClick={(e) => {
                  setTab(t.id)
                  e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                }}
                className={`relative px-3 py-2 text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                  selected ? 'text-accent' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.label}
                {selected && (
                  <span className="absolute inset-x-1 bottom-0 border-b-2 border-accent" aria-hidden="true" />
                )}
              </button>
            )
          })}
        </div>

        {/* Active Tab Panel (100% Schema-Driven from backend /api/subtitles/style-schema) */}
        <div
          role="tabpanel"
          aria-labelledby={`${idPrefix}-tab-${tab}`}
          className="p-4 flex-1 min-h-0 studio-scroll bg-panel space-y-2"
        >
          {tab === 'json' ? (
            <JsonAiTab
              meta={meta}
              style={localStyle}
              schemaDefaults={schemaDefaults}
              onReplaceAllFromJson={({ meta: m, style: st }) => {
                setMeta(m)
                setLocalStyle(st)
              }}
              onImportToDb={onImportPresetsJson}
            />
          ) : (
            <DynamicStyleTab
              tabSpec={allTabs.find((t) => t.id === tab)?.spec}
              style={localStyle}
              fonts={fonts}
              onPatch={patchSection}
              onUploadFont={onUploadFont}
            />
          )}
          {err && <Alert tone="error" compact>{err}</Alert>}
        </div>

        {/* Footer: Preset Metadata + Save Actions */}
        <div className="px-4 py-2.5 border-t border-line-subtle bg-surface flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
            <Input
              size="xs"
              value={meta.name}
              onChange={(e) => setMeta((m) => ({ ...m, name: e.target.value }))}
              placeholder="Preset name..."
              className="w-40"
            />
            <Input
              size="xs"
              value={meta.category}
              onChange={(e) => setMeta((m) => ({ ...m, category: e.target.value }))}
              placeholder="Category"
              className="w-28"
            />
            <Select
              size="xs"
              value={meta.role}
              onChange={(e) => setMeta((m) => ({ ...m, role: e.target.value }))}
            >
              <option value="subtitle">Role: Subtitle</option>
              <option value="hook">Role: Hook</option>
              <option value="title_card">Role: Title Card</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button
              variant="secondary"
              size="xs"
              onClick={() => {
                onApplyToDraft(localStyle)
                onClose()
              }}
            >
              Apply to Draft
            </Button>
            {activePreset?.id && !isNewMode && (
              <Button variant="subtle" size="xs" icon={Save} loading={saving} onClick={() => handleSave(false)}>
                Update Preset
              </Button>
            )}
            <Button variant="primary" size="xs" icon={BookmarkPlus} loading={saving} onClick={() => handleSave(true)}>
              Save as New
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
