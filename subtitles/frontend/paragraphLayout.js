import { applyTextTransform, stripWordPunctuation, wrapWordsIntoLines } from './subtitleUtils.js'

const MAX_JUSTIFY_GAP_MULT = 3.8

export function autoContrastTextColor(bgHex) {
  let s = String(bgHex || '#FACC15').trim().replace(/^#/, '')
  if (s.length === 3) s = s.split('').map((c) => c + c).join('')
  if (s.length !== 6) return '#09090B'
  const r = parseInt(s.slice(0, 2), 16)
  const g = parseInt(s.slice(2, 4), 16)
  const b = parseInt(s.slice(4, 6), 16)
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return lum > 0.58 ? '#09090B' : '#FFFFFF'
}

export function resolveEffectiveTextAlign(style) {
  const ta = String(style?.typography?.text_align || 'auto').trim().toLowerCase()
  if (['left', 'center', 'right', 'justify', 'justify_center'].includes(ta)) return ta
  const colAlign = ((Number(style?.layout?.alignment || 2) - 1) % 3)
  return colAlign === 0 ? 'left' : colAlign === 2 ? 'right' : 'center'
}

function measureSpaced(ctx, text, letterSp) {
  if (!text) return 0
  if (Math.abs(letterSp) < 0.2) return ctx.measureText(text).width
  let total = 0
  for (let i = 0; i < text.length; i++) {
    total += ctx.measureText(text[i]).width + (i + 1 < text.length ? letterSp : 0)
  }
  return total
}

function wrapItemsByPixelWidth(items, maxBoxW, spaceW) {
  if (!items.length) return []
  const lines = []
  let cur = []
  let curW = 0
  for (const it of items) {
    const addW = it.w + (cur.length ? spaceW : 0)
    if (cur.length && curW + addW > maxBoxW) {
      lines.push(cur)
      cur = [it]
      curW = it.w
    } else {
      cur.push(it)
      curW += addW
    }
  }
  if (cur.length) lines.push(cur)
  return lines
}

export function fitCanvasParagraphFontPx(ctx, words, style, { baseFontPx, sf, canvasW, canvasH, fontStack }) {
  if (!words?.length) return baseFontPx
  const typo = style.typography || {}
  const pacing = style.pacing || {}
  const lay = style.layout || {}
  const maxLines = Math.max(1, Number(pacing.max_lines || 10))
  const targetW = Math.max(24, canvasW * (Number(typo.max_width_pct || 92) / 100))
  const marginY = Math.max(2, Math.min(25, Number(lay.safe_margin_y_pct ?? 6)))
  const targetH = Math.max(24, canvasH * (1 - (2 * marginY) / 100))
  const letterSp = Number(typo.letter_spacing || 0) * sf
  const lhMult = Math.max(0.75, Number(typo.line_height || 1.25))
  const weight = typo.font_weight || 700
  const italic = typo.italic ? 'italic ' : ''

  // Scale minimum font proportionally with preview stage sf so 9:16 preview matches 1080p export 1:1
  let lo = Math.max(4, Math.round(16 * sf))
  let hi = Math.max(lo, Math.round(baseFontPx))

  const fits = (px) => {
    ctx.font = `${italic}${weight} ${px}px ${fontStack}`
    const spW = Math.max(1, px * 0.28 + Number(typo.word_spacing || 0) * sf)
    const items = []
    for (let i = 0; i < words.length; i++) {
      const raw = pacing.strip_punctuation ? stripWordPunctuation(words[i].text) : words[i].text
      const disp = applyTextTransform(raw, typo.text_transform)
      if (!disp) continue
      const w = measureSpaced(ctx, disp, letterSp)
      if (w > targetW) return false
      items.push({ w })
    }
    if (!items.length) return true
    const lines = wrapItemsByPixelWidth(items, targetW, spW)
    if (lines.length > maxLines) return false
    const totalH = lines.length * Math.max(Math.round(px * 0.75), Math.round(px * lhMult))
    return totalH <= targetH
  }

  if (fits(hi)) return hi

  let best = lo
  for (let step = 0; step < 10; step++) {
    if (lo > hi) break
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid)) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

/**
 * Compute pixel-exact line wrapping & word positions matching backend/paragraph_layout.py 1:1.
 */
export function computeCanvasCueLayout(ctx, words, style, { fontPx, letterSp, spaceW, lineH, canvasW }) {
  const typo = style.typography || {}
  const pacing = style.pacing || {}
  const effAlign = resolveEffectiveTextAlign(style)
  const isPara = pacing.display_mode === 'paragraph_reveal'
  const isJustify = effAlign === 'justify' || effAlign === 'justify_center'
  const targetBoxW = Math.max(24, canvasW * (Number(typo.max_width_pct || 82) / 100))

  let measuredLines = []
  let lineWidths = []
  let blockW = 0

  if (isPara || isJustify) {
    const allItems = []
    words.forEach((w, idx) => {
      const raw = pacing.strip_punctuation ? stripWordPunctuation(w.text) : w.text
      const disp = applyTextTransform(raw, typo.text_transform)
      if (!disp) return
      allItems.push({ word: w, text: disp, idx, w: measureSpaced(ctx, disp, letterSp) })
    })
    if (!allItems.length) return null
    measuredLines = wrapItemsByPixelWidth(allItems, targetBoxW, spaceW)
    lineWidths = measuredLines.map(
      (row) => row.reduce((acc, it) => acc + it.w, 0) + spaceW * Math.max(0, row.length - 1)
    )
    blockW = isJustify && measuredLines.length > 1 ? Math.max(targetBoxW, ...lineWidths) : Math.max(...lineWidths)
  } else {
    const wrapped = wrapWordsIntoLines(words, pacing)
    if (!wrapped.length) return null
    let flatIdx = 0
    for (const lw of wrapped) {
      const row = []
      let rw = 0
      for (let j = 0; j < lw.length; j++) {
        const w = lw[j]
        const raw = pacing.strip_punctuation ? stripWordPunctuation(w.text) : w.text
        const disp = applyTextTransform(raw, typo.text_transform)
        if (!disp) continue
        const ww = measureSpaced(ctx, disp, letterSp)
        row.push({ word: w, text: disp, idx: flatIdx, w: ww })
        rw += ww + (j > 0 ? spaceW : 0)
        flatIdx += 1
      }
      if (row.length) {
        measuredLines.push(row)
        lineWidths.push(rw)
      }
    }
    if (!measuredLines.length) return null
    blockW = Math.max(...lineWidths)
  }

  const blockH = measuredLines.length * lineH
  const align = Number(style.layout?.alignment || 2)
  const colAlign = (align - 1) % 3
  const rowAlign = Math.floor((align - 1) / 3)
  const baseLeft = colAlign === 0 ? 0 : colAlign === 2 ? -blockW : -blockW / 2
  const baseTop = rowAlign === 0 ? -blockH : rowAlign === 2 ? 0 : -blockH / 2

  const wordBoxes = []
  const lineBoxes = []
  const numLines = measuredLines.length

  measuredLines.forEach((row, rIdx) => {
    const rw = lineWidths[rIdx]
    const isLast = rIdx === numLines - 1
    let wordGap = spaceW
    let drawnW = rw
    let sx = baseLeft

    if (isJustify && !isLast && row.length > 1) {
      const extra = Math.max(0, blockW - rw)
      const cand = spaceW + extra / (row.length - 1)
      if (cand <= spaceW * MAX_JUSTIFY_GAP_MULT) {
        wordGap = cand
        drawnW = blockW
      }
      sx = baseLeft
    } else if (effAlign === 'left' || effAlign === 'justify') {
      sx = baseLeft
    } else if (effAlign === 'right') {
      sx = baseLeft + (blockW - rw)
    } else {
      sx = baseLeft + (blockW - rw) / 2
    }

    const sy = baseTop + rIdx * lineH
    lineBoxes.push({ x: sx, y: sy, w: drawnW, h: fontPx * 1.12 })
    let cx = sx
    for (const item of row) {
      wordBoxes.push({ ...item, x: cx, y: sy, row: rIdx })
      cx += item.w + wordGap
    }
  })

  return { wordBoxes, lineBoxes, blockW, blockH, baseLeft, baseTop, effAlign }
}

export function buildCanvasMarkerRuns(drawnBoxes, defaultBg) {
  const runs = []
  for (const wb of drawnBoxes) {
    const w = wb.word
    if (!w?.marker) continue
    const mStyle = String(w.marker_style || 'box').trim().toLowerCase()
    if (mStyle === 'text') continue
    const mColor = String(w.marker_color || defaultBg || '#EF4444').trim()
    const prev = runs[runs.length - 1]
    if (
      prev &&
      prev.row === wb.row &&
      prev.color === mColor &&
      prev.style === mStyle &&
      prev.lastIdx + 1 === wb.idx
    ) {
      prev.x1 = Math.max(prev.x1, wb.x + wb.w)
      prev.lastIdx = wb.idx
      prev.opacity = Math.max(prev.opacity, wb.revealOp ?? 1)
    } else {
      runs.push({
        row: wb.row,
        color: mColor,
        style: mStyle,
        x0: wb.x,
        y0: wb.y,
        x1: wb.x + wb.w,
        lastIdx: wb.idx,
        opacity: wb.revealOp ?? 1,
      })
    }
  }
  return runs
}

export const SAMPLE_STANDARD_TEXT = 'Sample subtitle text'
export const SAMPLE_PARAGRAPH_TEXT =
  'A ten-mile bus ride was all it was supposed to be. Yet a full century later, seventy-five-year-old Marvin Clark still has not arrived in American history.'

export function buildModalSampleDraft(rawText, rawStyle, canvasW, canvasH, { demoEmphasis, demoEmoji }) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) {
    return {
      version: 3,
      canvas_width: canvasW,
      canvas_height: canvasH,
      duration: 2.0,
      render_ranges: [],
      style: rawStyle,
      segments: [],
    }
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean)
  const isLong = tokens.length >= 10
  const perWord = isLong ? 0.24 : 0.65
  const totalDur = Math.max(2.0, tokens.length * perWord)
  const step = totalDur / tokens.length
  const emphIdx = demoEmphasis && tokens.length >= 2 ? 1 : -1
  return {
    version: 3,
    canvas_width: canvasW,
    canvas_height: canvasH,
    duration: totalDur,
    render_ranges: [],
    style: rawStyle,
    segments: [
      {
        id: 'sample_preview',
        start: 0.0,
        end: totalDur,
        text: tokens.join(' '),
        enabled: true,
        emoji: demoEmoji ? '🔥' : '',
        words: tokens.map((tok, i) => ({
          text: tok,
          start: Number((i * step).toFixed(3)),
          end: Number(((i + 1) * step).toFixed(3)),
          highlight: false,
          emphasis: i === emphIdx,
          marker: false,
        })),
      },
    ],
  }
}

export function isParagraphPreset(preset) {
  if (!preset) return false
  const mode = String(preset.config?.pacing?.display_mode || '').toLowerCase()
  const cat = String(preset.category || '').toLowerCase()
  return mode === 'paragraph_reveal' || cat.includes('paragraph')
}

export function regroupSegmentsByWordCount(segments, maxWords = 4, maxPauseGap = 0.65, maxDuration = 4.2) {
  const cap = Math.max(1, Math.min(10, Number(maxWords || 4)))
  const out = []
  let buf = []
  let idxCounter = 0

  const flush = () => {
    if (!buf.length) return
    idxCounter += 1
    const start = Number(buf[0].start || 0)
    const end = Math.max(Number(buf[buf.length - 1].end || start + 0.08), start + 0.08)
    out.push({
      id: `seg_${String(idxCounter).padStart(4, '0')}`,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text: buf.map((w) => w.text).join(' '),
      words: buf,
      enabled: true,
      role: 'subtitle',
      preset_id: null,
      emoji: '',
      override: null,
    })
    buf = []
  }

  for (const seg of segments || []) {
    if (seg.role === 'hook' || seg.role === 'title_card') {
      flush()
      out.push(structuredClone(seg))
      continue
    }
    let segWords = Array.isArray(seg.words) && seg.words.length ? seg.words : []
    if (!segWords.length && (seg.text || '').trim()) {
      const toks = seg.text.trim().split(/\s+/)
      const step = Math.max(0.08, Number(seg.end || 1) - Number(seg.start || 0)) / toks.length
      segWords = toks.map((tk, i) => ({
        text: tk,
        start: Number((Number(seg.start || 0) + i * step).toFixed(3)),
        end: Number((Number(seg.start || 0) + (i + 1) * step).toFixed(3)),
        highlight: false,
        emphasis: false,
        marker: false,
        marker_color: '',
        marker_text_color: '',
        marker_style: '',
      }))
    }
    for (const w of segWords) {
      if (buf.length) {
        const gap = Number(w.start || 0) - Number(buf[buf.length - 1].end || 0)
        const elapsed = Number(w.end || 0) - Number(buf[0].start || 0)
        if (buf.length >= cap || gap >= maxPauseGap || elapsed >= maxDuration) {
          flush()
        }
      }
      buf.push({ ...w })
      const trimmed = String(w.text || '').replace(/["'”’)\]]+$/, '')
      const endsSent = /[.!?।]$/.test(trimmed)
      if (endsSent || buf.length >= cap) {
        flush()
      }
    }
  }
  flush()
  return out
}

export function regroupSegmentsAsParagraphs(segments, maxWords = 36, maxPauseGap = 1.4, maxDuration = 22.0) {
  const cap = Math.max(10, Math.min(100, Number(maxWords || 36)))
  const out = []
  let buf = []
  let idxCounter = 0

  const flush = () => {
    if (!buf.length) return
    idxCounter += 1
    const start = Number(buf[0].start || 0)
    const end = Math.max(Number(buf[buf.length - 1].end || start + 0.12), start + 0.12)
    out.push({
      id: `seg_${String(idxCounter).padStart(4, '0')}`,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text: buf.map((w) => w.text).join(' '),
      words: buf,
      enabled: true,
      role: 'subtitle',
      preset_id: null,
      emoji: '',
      override: null,
    })
    buf = []
  }

  for (const seg of segments || []) {
    if (seg.role === 'hook' || seg.role === 'title_card') {
      flush()
      out.push(structuredClone(seg))
      continue
    }
    let segWords = Array.isArray(seg.words) && seg.words.length ? seg.words : []
    if (!segWords.length && (seg.text || '').trim()) {
      const toks = seg.text.trim().split(/\s+/)
      const step = Math.max(0.08, Number(seg.end || 1) - Number(seg.start || 0)) / toks.length
      segWords = toks.map((tk, i) => ({
        text: tk,
        start: Number((Number(seg.start || 0) + i * step).toFixed(3)),
        end: Number((Number(seg.start || 0) + (i + 1) * step).toFixed(3)),
        highlight: false,
        emphasis: false,
        marker: false,
        marker_color: '',
        marker_text_color: '',
        marker_style: '',
      }))
    }
    for (const w of segWords) {
      if (buf.length) {
        const gap = Number(w.start || 0) - Number(buf[buf.length - 1].end || 0)
        const elapsed = Number(w.end || 0) - Number(buf[0].start || 0)
        if (buf.length >= cap || gap >= maxPauseGap || elapsed >= maxDuration) {
          flush()
        }
      }
      buf.push({ ...w })
      const trimmed = String(w.text || '').replace(/["'”’)\]]+$/, '')
      const endsSent = /[.!?।]$/.test(trimmed)
      if ((endsSent && buf.length >= Math.max(10, Math.floor(cap * 0.72))) || buf.length >= cap) {
        flush()
      }
    }
  }
  flush()
  return out
}
