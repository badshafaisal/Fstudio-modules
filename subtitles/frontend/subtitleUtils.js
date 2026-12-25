export const PRESET_SCHEMA_VERSION = 'fstudio.subtitle_preset.v3'

export const RATIO_PRESETS = [
  { value: '1920x1080', label: '16:9 (1920×1080)', w: 1920, h: 1080 },
  { value: '1080x1920', label: '9:16 Shorts (1080×1920)', w: 1080, h: 1920 },
  { value: '1080x1080', label: '1:1 Square (1080×1080)', w: 1080, h: 1080 },
  { value: '1080x1350', label: '4:5 Portrait (1080×1350)', w: 1080, h: 1350 },
]

export const DEFAULT_STYLE_V3 = {
  preset_id: null,
  preset_name: 'Neon Cyberpunk Pop',
  pacing: {
    display_mode: 'chunk',
    max_words_per_line: 3,
    max_lines: 2,
    word_reveal_mode: 'fade_in',
    word_reveal_ms: 110,
    paragraph_max_words: 36,
    auto_fit_frame: false,
    strip_punctuation: true,
  },
  typography: {
    font_family: 'DejaVu Sans',
    fallback_font: 'Noto Sans',
    font_size: 66,
    font_weight: 800,
    italic: false,
    underline: false,
    text_transform: 'uppercase',
    letter_spacing: 1.0,
    line_height: 1.15,
    word_spacing: 0.0,
    max_width_pct: 88,
    text_align: 'auto',
    rotation: 0.0,
    fill_mode: 'solid',
    primary_color: '#FFFFFF',
    gradient_colors: ['#FFFFFF', '#A5F3FC'],
    gradient_angle: 180,
  },
  active_word: {
    enabled: true,
    mode: 'pill',
    text_color: '#09090B',
    spoken_color: '#E4E4E7',
    upcoming_opacity: 0.7,
    pill_bg_color: '#22D3EE',
    pill_padding_x: 14,
    pill_padding_y: 6,
    pill_radius: 10,
    pill_sliding: true,
    pop_scale: 112,
    y_offset_px: -4,
    jitter_rotation_deg: 0.0,
    emphasis_color: '#FACC15',
    emphasis_scale: 116,
    marker_bg_color: '#EF4444',
    marker_text_color: '#FFFFFF',
  },
  outline: {
    enabled: true,
    color: '#09090B',
    width: 3.5,
    opacity: 1.0,
    line_join: 'round',
    sticker_enabled: false,
    sticker_color: '#FFFFFF',
    sticker_width: 8.0,
  },
  extrusion_3d: { enabled: false, color: '#0E7490', depth_px: 6.0, angle_deg: 135 },
  shadow: { enabled: true, color: '#000000', opacity: 0.65, offset_x: 0.0, offset_y: 5.0, blur: 6.0 },
  glow: { enabled: true, color: '#22D3EE', spread: 6.0, blur: 14.0, opacity: 0.72, inner_core: true, apply_to: 'active_word' },
  backdrop: {
    mode: 'none',
    scope: 'block',
    color: '#18181B',
    opacity: 0.78,
    blur_px: 0,
    padding_x: 22,
    padding_y: 10,
    border_radius: 14,
    skew_x: 0.0,
    border_color: '#FFFFFF',
    border_width: 0.0,
    neumorph_light: '#FFFFFF',
    neumorph_dark: '#000000',
    neumorph_intensity: 0.45,
  },
  decorations: { emoji_enabled: false, emoji_position: 'top', emoji_scale: 1.2, emoji_bounce: true },
  sfx: { enabled: false, preset: 'mech_thock', trigger: 'per_word', hits_per_word: 1, chars_per_click: 2, volume: 0.55, pitch_variance: 0.08, custom_path: '' },
  layout: {
    reference_width: 1080,
    reference_height: 1920,
    alignment: 2,
    anchor: 'center',
    pos_x: 0.5,
    pos_y: 0.82,
    safe_margin_x_pct: 6,
    safe_margin_y_pct: 10,
  },
  motion: {
    enter_type: 'bounce',
    exit_type: 'fade',
    easing: 'spring',
    scale_from: 72,
    scale_peak: 114,
    bounce_intensity: 0.7,
    duration_ms: 160,
    stagger_ms: 30,
    slide_px: 26,
    blur_in_px: 0,
    fade_in_ms: 50,
    fade_out_ms: 50,
    ambient_effect: 'none',
    ambient_intensity: 0.3,
  },
}

function isPlainObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

export function isEmptyValue(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
}

export function stripInternalStyleKeys(raw) {
  if (!isPlainObj(raw)) return {}
  const out = structuredClone(raw)
  delete out.preset_id
  delete out.preset_name
  delete out.__resolved_v3
  return out
}

export function cloneRawStyle(raw) {
  if (!isPlainObj(raw)) return {}
  return stripInternalStyleKeys(raw)
}

export function buildEmptyPresetMeta() {
  return {
    name: '',
    category: '',
    role: '',
    tags: [],
    description: '',
  }
}

export function buildEmptyStyleV3(styleSchema = null) {
  if (isPlainObj(styleSchema?.empty_template?.config)) {
    return structuredClone(styleSchema.empty_template.config)
  }
  const out = {}
  const tabs = styleSchema?.tabs || []
  if (tabs.length > 0) {
    for (const tab of tabs) {
      for (const sec of tab.sections || []) {
        const bucket = (out[sec.id] = out[sec.id] || {})
        for (const fld of sec.fields || []) {
          if (fld.type === 'ref_res') {
            bucket.reference_width = ''
            bucket.reference_height = ''
          } else if (fld.type === 'toggle') {
            bucket[fld.key] = false
          } else if (fld.type === 'gradient') {
            bucket[fld.key] = []
          } else {
            bucket[fld.key] = ''
          }
        }
      }
    }
    if (out.layout) {
      if (!('alignment' in out.layout)) out.layout.alignment = ''
      if (!('anchor' in out.layout)) out.layout.anchor = ''
    }
    return out
  }
  // Fallback derived directly from DEFAULT_STYLE_V3 structure when schema hasn't loaded yet
  for (const [secKey, secVal] of Object.entries(DEFAULT_STYLE_V3)) {
    if (!isPlainObj(secVal)) continue
    const bucket = {}
    for (const [k, v] of Object.entries(secVal)) {
      if (typeof v === 'boolean') bucket[k] = false
      else if (Array.isArray(v)) bucket[k] = []
      else bucket[k] = ''
    }
    out[secKey] = bucket
  }
  return out
}

const NONE_WHEN_EMPTY = new Set([
  'typography.text_transform',
  'backdrop.mode',
  'motion.enter_type',
  'motion.exit_type',
  'motion.ambient_effect',
])

const RENDER_NEUTRAL_FALLBACK = {
  ...DEFAULT_STYLE_V3,
  layout: {
    ...DEFAULT_STYLE_V3.layout,
    reference_width: 1920,
    reference_height: 1080,
    alignment: 2,
    pos_x: 0.5,
    pos_y: 0.84,
  },
}

export function isStyleMostlyEmpty(raw) {
  if (!isPlainObj(raw)) return true
  for (const [secKey, secVal] of Object.entries(raw)) {
    if (secKey === 'preset_id' || secKey === 'preset_name' || secKey === '__resolved_v3') continue
    if (!isPlainObj(secVal)) {
      if (!isEmptyValue(secVal) && secVal !== false) return false
      continue
    }
    for (const v of Object.values(secVal)) {
      if (Array.isArray(v)) {
        if (v.some((item) => !isEmptyValue(item))) return false
      } else if (typeof v === 'boolean') {
        if (v === true) return false
      } else if (!isEmptyValue(v)) {
        return false
      }
    }
  }
  return true
}

export function deepMergePreservingExtras(defaults, incoming) {
  const out = structuredClone(defaults || {})
  if (!isPlainObj(incoming)) return out
  for (const [k, v] of Object.entries(incoming)) {
    if (isPlainObj(v) && isPlainObj(out[k])) {
      out[k] = deepMergePreservingExtras(out[k], v)
    } else if (v !== undefined) {
      out[k] = structuredClone(v)
    }
  }
  return out
}

export function normalizeStyleV3(raw, schemaDefaults = null) {
  const baseDefaults = schemaDefaults
    ? deepMergePreservingExtras(DEFAULT_STYLE_V3, schemaDefaults)
    : structuredClone(DEFAULT_STYLE_V3)
  if (!isPlainObj(raw)) return baseDefaults

  const hasNested = Object.values(raw).some((v) => isPlainObj(v))
  const hasLegacyFlat = 'font_family' in raw || 'highlight_color' in raw || 'outline_width' in raw || 'animation_type' in raw
  if (!hasNested && hasLegacyFlat) {
    const base = structuredClone(baseDefaults)
    base.preset_name = raw.preset_name || raw.name || 'Custom'
    base.typography.font_family = raw.font_family || 'DejaVu Sans'
    base.typography.font_size = Number(raw.font_size || 62)
    base.typography.primary_color = raw.primary_color || '#FFFFFF'
    base.active_word.text_color = raw.highlight_color || '#FACC15'
    base.outline.color = raw.outline_color || '#000000'
    base.outline.width = Number(raw.outline_width ?? 3)
    base.layout.alignment = Number(raw.alignment || 2)
    base.layout.pos_x = Number(raw.pos_x ?? 0.5)
    base.layout.pos_y = Number(raw.pos_y ?? 0.84)
    return base
  }
  return deepMergePreservingExtras(baseDefaults, raw)
}

/**
 * Single source of truth for resolving an authored (possibly sparse/empty-valued) preset config
 * into a complete render-safe style object. Mirrors backend `prepare_render_style_dict` 1:1.
 * NEVER mutates or replaces the authored raw object shown in JSON / Customize UI.
 */
export function resolveRenderStyle(raw, schemaDefaults = null) {
  if (raw?.__resolved_v3) return raw
  const baseDefaults = schemaDefaults
    ? deepMergePreservingExtras(RENDER_NEUTRAL_FALLBACK, schemaDefaults)
    : structuredClone(RENDER_NEUTRAL_FALLBACK)
  const merged = normalizeStyleV3(raw, baseDefaults)

  for (const [secKey, defSec] of Object.entries(baseDefaults)) {
    if (!isPlainObj(defSec)) continue
    const sec = merged[secKey]
    if (!isPlainObj(sec)) {
      merged[secKey] = structuredClone(defSec)
      continue
    }
    for (const [k, defVal] of Object.entries(defSec)) {
      const val = sec[k]
      if (typeof defVal === 'boolean') {
        sec[k] = isEmptyValue(val) ? false : Boolean(val)
      } else if (Array.isArray(defVal)) {
        const valid = Array.isArray(val) ? val.filter((c) => typeof c === 'string' && c.trim() !== '') : []
        if (valid.length >= 2) {
          sec[k] = valid.slice(0, 4)
        } else {
          const primary = !isEmptyValue(sec.primary_color) ? sec.primary_color : defVal[0] || '#FFFFFF'
          sec[k] = valid.length === 1 ? [valid[0], valid[0]] : [primary, primary]
        }
      } else if (NONE_WHEN_EMPTY.has(`${secKey}.${k}`)) {
        sec[k] = isEmptyValue(val) ? 'none' : val
      } else if (typeof defVal === 'number') {
        if (isEmptyValue(val)) {
          sec[k] = defVal
        } else {
          const num = Number(val)
          sec[k] = Number.isFinite(num) ? num : defVal
        }
      } else if (isEmptyValue(val)) {
        sec[k] = defVal
      }
    }
  }
  Object.defineProperty(merged, '__resolved_v3', { value: true, enumerable: false })
  return merged
}

export function resolveEffectiveCueStyle(baseStyle, cue, presetsById) {
  const chosenRaw =
    cue?.preset_id != null && presetsById?.has(cue.preset_id)
      ? presetsById.get(cue.preset_id).config
      : baseStyle
  const eff = structuredClone(resolveRenderStyle(chosenRaw))

  const ov = cue?.override
  if (ov) {
    if (ov.alignment != null) eff.layout.alignment = ov.alignment
    if (ov.pos_x != null) eff.layout.pos_x = ov.pos_x
    if (ov.pos_y != null) eff.layout.pos_y = ov.pos_y
    if (ov.font_size != null) eff.typography.font_size = ov.font_size
    if (ov.primary_color) eff.typography.primary_color = ov.primary_color
    if (ov.active_color) eff.active_word.text_color = ov.active_color
    if (ov.enter_type != null) eff.motion.enter_type = ov.enter_type
    if (ov.backdrop_mode != null) eff.backdrop.mode = ov.backdrop_mode
    if (ov.glow_enabled != null) eff.glow.enabled = ov.glow_enabled
  }
  return eff
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function referenceScaleFactor(canvasW, canvasH, refW = 1920, refH = 1080) {
  return Math.max(1, Math.min(canvasW, canvasH)) / Math.max(1, Math.min(refW || 1920, refH || 1080))
}

export function evalEasing(t, easing = 'ease_out_back', bounceIntensity = 0.6) {
  const x = clamp01(t)
  if (x <= 0) return 0
  if (x >= 1) return 1
  if (easing === 'linear') return x
  if (easing === 'ease_out_cubic') return 1 - (1 - x) ** 3
  if (easing === 'ease_out_back') {
    const c1 = 1.2 + 2.2 * clamp01(bounceIntensity)
    const c3 = c1 + 1
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2
  }
  if (easing === 'spring') {
    const b = clamp01(bounceIntensity)
    const decay = 6.8 - 2.6 * b
    const freq = 7.5 + 7.5 * b
    const raw = 1 - Math.exp(-decay * x) * Math.cos(freq * x)
    const endVal = 1 - Math.exp(-decay) * Math.cos(freq)
    return Math.abs(endVal) > 1e-5 ? raw / endVal : raw
  }
  return 1 - (1 - x) ** 3
}

export function deterministicJitterAngle(seedKey, maxDeg) {
  if (!maxDeg || maxDeg <= 0) return 0
  let h = 2166136261
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  let signed = ((h >>> 0) / 0xffffffff) * 2 - 1
  if (Math.abs(signed) < 0.25) signed = signed >= 0 ? 0.35 : -0.35
  return Math.round(signed * maxDeg * 100) / 100
}

export function evalCueMotion(elapsedMs, remainingMs, motion, sf = 1) {
  const m = motion || DEFAULT_STYLE_V3.motion
  const dur = Math.max(40, Number(m.duration_ms || 150))
  const enterT = clamp01(elapsedMs / dur)
  const eased = evalEasing(enterT, m.easing, m.bounce_intensity)
  let scale = 1
  let dx = 0
  let dy = 0
  let opacity = 1
  let blurPx = 0
  let rotDeg = 0
  let glitchPx = 0
  let glowMult = 1

  if (m.enter_type === 'popup' || m.enter_type === 'bounce') {
    const sFrom = Number(m.scale_from || 80) / 100
    scale = sFrom + (1 - sFrom) * eased
  } else if (m.enter_type === 'hook_slam') {
    const sFrom = Math.max(1.15, Number(m.scale_from || 160) / 100)
    scale = sFrom + (1 - sFrom) * eased
  } else if (m.enter_type === 'slide_up') {
    dy = Number(m.slide_px || 26) * sf * (1 - eased)
  } else if (m.enter_type === 'slide_down') {
    dy = -Number(m.slide_px || 26) * sf * (1 - eased)
  } else if (m.enter_type === 'fade') {
    opacity *= enterT
  }

  if (m.fade_in_ms > 0 && elapsedMs < m.fade_in_ms) {
    opacity *= clamp01(elapsedMs / m.fade_in_ms)
  }
  if (m.blur_in_px > 0 && enterT < 1) {
    blurPx = Number(m.blur_in_px) * sf * (1 - clamp01(eased))
  }

  const exitMs = Math.max(40, Number(m.fade_out_ms || 90))
  if (m.exit_type !== 'none' && remainingMs < exitMs) {
    const ep = 1 - clamp01(remainingMs / exitMs)
    if (m.exit_type === 'fade') opacity *= 1 - ep
    else if (m.exit_type === 'scale_down') {
      scale *= 1 - 0.28 * ep
      opacity *= 1 - ep
    } else if (m.exit_type === 'slide_down') {
      dy += Number(m.slide_px || 26) * sf * 0.7 * ep
      opacity *= 1 - ep
    }
  } else if (m.fade_out_ms > 0 && remainingMs < m.fade_out_ms) {
    opacity *= clamp01(remainingMs / m.fade_out_ms)
  }

  const inten = clamp01(Number(m.ambient_intensity ?? 0.3))
  const tSec = Math.max(0, elapsedMs / 1000)
  if (m.ambient_effect === 'pulse_glow' && inten > 0) {
    glowMult = 1 + 0.55 * inten * Math.sin(tSec * 6)
  } else if (m.ambient_effect === 'float' && inten > 0) {
    dy += Math.sin(tSec * 3.4) * (9 * inten * sf)
  } else if (m.ambient_effect === 'micro_shake' && inten > 0) {
    dx += Math.sin(tSec * 42) * (3.2 * inten * sf)
    dy += Math.cos(tSec * 53) * (2.6 * inten * sf)
    rotDeg += Math.sin(tSec * 31) * (0.8 * inten)
  } else if (m.ambient_effect === 'glitch' && inten > 0) {
    const phase = (tSec * 2.2) % 1
    if (phase < 0.14 || (phase > 0.52 && phase < 0.59)) {
      glitchPx = (6 + 10 * inten) * sf
      dx += (Math.floor(tSec * 30) % 2 === 0 ? 1 : -1) * (4 * inten * sf)
    }
  }

  return {
    scale: Math.max(0.05, scale),
    dx,
    dy,
    opacity: clamp01(opacity),
    blurPx: Math.max(0, blurPx),
    rotDeg,
    glitchPx,
    glowMult: Math.max(0.2, glowMult),
  }
}

export function stripWordPunctuation(text) {
  const cleaned = String(text || '').replace(/[,.;:।]+/g, '').trim()
  return cleaned || String(text || '').trim()
}

export function applyTextTransform(text, transform) {
  const s = String(text || '')
  if (transform === 'uppercase') return s.toUpperCase()
  if (transform === 'lowercase') return s.toLowerCase()
  if (transform === 'title') return s.replace(/\b\w/g, (c) => c.toUpperCase())
  return s
}

export function wrapWordsIntoLines(words, pacing) {
  if (!words?.length) return []
  const perLine = Math.max(1, Number(pacing?.max_words_per_line || 4))
  const maxLines = Math.max(1, Number(pacing?.max_lines || 2))
  if (pacing?.display_mode === 'word_by_word') return [[words[0]]]
  const lines = []
  let cur = []
  for (const w of words) {
    if (cur.length >= perLine && lines.length + 1 < maxLines) {
      lines.push(cur)
      cur = []
    }
    cur.push(w)
  }
  if (cur.length) lines.push(cur)
  return lines
}

export function isCueRenderedInRanges(seg, renderRanges) {
  if (!seg?.enabled) return false
  const active = (renderRanges || []).filter((r) => r.enabled && Number(r.end) > Number(r.start))
  if (!active.length) return true
  return active.some((r) => Math.min(Number(seg.end), Number(r.end)) - Math.max(Number(seg.start), Number(r.start)) >= 0.04)
}

export function formatApiError(data, fallback = 'Request failed') {
  const detail = data?.detail
  if (!detail) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const isStaleBlankReject =
      detail.length >= 5 &&
      detail.some((d) => d?.input === '' && /int_parsing|float_parsing|decimal_parsing/i.test(String(d?.type || '')))
    if (isStaleBlankReject) {
      return 'Backend is still running the previous Subtitle Studio module. Restart Fstudio (sidebar Restart button or re-run run_gpu.sh) to load the v3.1.0 backend.'
    }
    const parts = detail.slice(0, 4).map((d) => {
      if (typeof d === 'string') return d
      const loc = Array.isArray(d?.loc) ? d.loc.filter((x) => x !== 'body').join('.') : ''
      const msg = d?.msg || d?.message || JSON.stringify(d)
      return loc ? `${loc}: ${msg}` : msg
    })
    return detail.length > 4 ? `${parts.join(' · ')} (+${detail.length - 4} more)` : parts.join(' · ')
  }
  if (typeof detail === 'object') {
    return detail.message || detail.msg || JSON.stringify(detail)
  }
  return String(detail)
}

export function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const t = Math.floor((sec % 1) * 10)
  return `${m}:${String(s).padStart(2, '0')}.${t}`
}

export function formatTs(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const t = Math.floor((sec % 1) * 10)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`
}

export function collectAllFiles(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file') list.push(child)
    else if (child.type === 'folder') list.push(...collectAllFiles(child))
  }
  return list
}

export function collectSubtitleFolders(project) {
  if (!project) return []
  const rootPath = `${project.path}/05_Subtitles`
  const subNode = (project.children || []).find((c) => c.type === 'folder' && c.name === '05_Subtitles')
  const opts = [{ label: '05_Subtitles', path: rootPath }]
  if (subNode?.children) {
    for (const c of subNode.children) {
      if (c.type === 'folder') opts.push({ label: `05_Subtitles/${c.name}`, path: c.path })
    }
  }
  opts.push({ label: `${project.name} (Root)`, path: project.path })
  return opts
}
