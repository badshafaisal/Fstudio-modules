import { runCanvasEffects } from './effectPlugins.js'
import {
  autoContrastTextColor,
  buildCanvasMarkerRuns,
  computeCanvasCueLayout,
  fitCanvasParagraphFontPx,
} from './paragraphLayout.js'
import {
  clamp01,
  deterministicJitterAngle,
  evalCueMotion,
  evalEasing,
  isCueRenderedInRanges,
  referenceScaleFactor,
  resolveEffectiveCueStyle,
  resolveRenderStyle,
} from './subtitleUtils.js'

function hexToRgba(hex, alpha = 1) {
  let s = String(hex || '#FFFFFF').trim().replace(/^#/, '')
  if (s.length === 3) s = s.split('').map((c) => c + c).join('')
  if (s.length !== 6) s = 'FFFFFF'
  const r = parseInt(s.slice(0, 2), 16)
  const g = parseInt(s.slice(2, 4), 16)
  const b = parseInt(s.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha)})`
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad)
  } else {
    ctx.moveTo(x + rad, y)
    ctx.lineTo(x + w - rad, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
    ctx.lineTo(x + w, y + h - rad)
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
    ctx.lineTo(x + rad, y + h)
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
    ctx.lineTo(x, y + rad)
    ctx.quadraticCurveTo(x, y, x + rad, y)
  }
  ctx.closePath()
}

function makeTextGradient(ctx, x, y, w, h, colors, angleDeg) {
  const stops = colors?.length >= 2 ? colors : ['#FFFFFF', '#A5F3FC']
  const rad = ((Number(angleDeg || 180) - 90) * Math.PI) / 180
  const cx = x + w / 2
  const cy = y + h / 2
  const len = Math.max(w, h) * 0.65
  const dx = Math.cos(rad) * len
  const dy = Math.sin(rad) * len
  const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
  stops.forEach((col, i) => grad.addColorStop(i / Math.max(1, stops.length - 1), col))
  return grad
}

function measureSpacedText(ctx, text, letterSp) {
  if (!text) return 0
  if (Math.abs(letterSp) < 0.2) return ctx.measureText(text).width
  let total = 0
  for (let i = 0; i < text.length; i++) {
    total += ctx.measureText(text[i]).width + (i + 1 < text.length ? letterSp : 0)
  }
  return total
}

function paintSpacedText(ctx, text, x, y, letterSp, mode = 'fill') {
  if (Math.abs(letterSp) < 0.2) {
    if (mode === 'stroke') ctx.strokeText(text, x, y)
    else ctx.fillText(text, x, y)
    return
  }
  let cx = x
  for (const ch of text) {
    if (mode === 'stroke') ctx.strokeText(ch, cx, y)
    else ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + letterSp
  }
}

/**
 * Render one v3 cue onto an HTML5 Canvas 2D context with 1:1 parity to backend rgba_pro.
 * Returns normalized bounding box { x, y, w, h } in [0..1] for hit-testing & drag handles.
 */
export function drawCueOnCanvas(ctx, { seg, style: rawStyle, currentTime, canvasW, canvasH, playing }) {
  const style = resolveRenderStyle(rawStyle)
  const sf = referenceScaleFactor(
    canvasW,
    canvasH,
    style.layout?.reference_width || 1920,
    style.layout?.reference_height || 1080
  )

  const elapsedMs = Math.max(0, (currentTime - Number(seg.start || 0)) * 1000)
  const remainingMs = Math.max(0, (Number(seg.end || 0) - currentTime) * 1000)
  // When paused at t=0 previewing style, show settled enter state cleanly
  const mot = playing
    ? evalCueMotion(elapsedMs, remainingMs, style.motion, sf)
    : {
        ...evalCueMotion(Math.max(elapsedMs, (style.motion?.duration_ms || 150) + 50), 9999, style.motion, sf),
        opacity: 1,
        blurPx: 0,
      }
  if (mot.opacity <= 0.01) return null

  const { typography: typo, active_word: aw, outline: out, extrusion_3d: ex, shadow: sh, glow: gl, backdrop: bp, decorations: dec, layout: lay } = style
  let fontPx = Math.max(4, Math.round((typo.font_size || 62) * sf))
  const fontStack = `"${typo.font_family || 'DejaVu Sans'}", "${typo.fallback_font || 'Noto Sans'}", sans-serif`
  let fontSpec = `${typo.italic ? 'italic ' : ''}${typo.font_weight || 800} ${fontPx}px ${fontStack}`
  const letterSp = Number(typo.letter_spacing || 0) * sf
  let spaceW = Math.max(1, fontPx * 0.28 + Number(typo.word_spacing || 0) * sf)
  let lineH = Math.max(Math.round(fontPx * 0.75), Math.round(fontPx * Number(typo.line_height || 1.18)))

  let words = (seg.words || []).filter((w) => (w.text || '').trim())
  if (!words.length) {
    const toks = String(seg.text || '').trim().split(/\s+/).filter(Boolean)
    if (!toks.length) return null
    const d = Math.max(0.1, Number(seg.end || 1) - Number(seg.start || 0))
    const step = d / toks.length
    words = toks.map((tk, i) => ({
      text: tk,
      start: Number(seg.start || 0) + i * step,
      end: Number(seg.start || 0) + (i + 1) * step,
      highlight: false,
      emphasis: false,
      marker: false,
    }))
  }

  let activeIdx = null
  let prevIdx = null
  let wordProgress = 1
  const isPara = style.pacing?.display_mode === 'paragraph_reveal'
  const isWordByWord = style.pacing?.display_mode === 'word_by_word'
  const isBuildUp = style.pacing?.display_mode === 'build_up' || style.motion?.enter_type === 'typewriter'
  if (aw.enabled || isBuildUp || isPara || isWordByWord) {
    for (let i = 0; i < words.length; i++) {
      if (currentTime >= Number(words[i].start) - 0.015) {
        activeIdx = i
        prevIdx = i > 0 ? i - 1 : null
        const wd = Math.max(0.04, Number(words[i].end) - Number(words[i].start))
        wordProgress = clamp01((currentTime - Number(words[i].start)) / wd)
      }
    }
    if (activeIdx === null && !playing) {
      // When paused on a paragraph preview, show ~60% revealed so user immediately sees justified layout + active word!
      activeIdx = isPara ? Math.min(words.length - 1, Math.max(0, Math.floor(words.length * 0.6))) : 0
      wordProgress = 0.72
    }
  }

  const activeWordPos = activeIdx !== null ? activeIdx : 0
  const layoutWords = isWordByWord
    ? [words[Math.min(activeWordPos, words.length - 1)]]
    : isBuildUp && !isPara
    ? words.slice(0, activeWordPos + 1)
    : words
  const effectiveActiveIdx = isWordByWord ? 0 : activeIdx

  ctx.save()
  if (isPara && style.pacing?.auto_fit_frame) {
    fontPx = fitCanvasParagraphFontPx(ctx, layoutWords, style, {
      baseFontPx: fontPx,
      sf,
      canvasW,
      canvasH,
      fontStack,
    })
    fontSpec = `${typo.italic ? 'italic ' : ''}${typo.font_weight || 800} ${fontPx}px ${fontStack}`
    spaceW = Math.max(1, fontPx * 0.28 + Number(typo.word_spacing || 0) * sf)
    lineH = Math.max(Math.round(fontPx * 0.75), Math.round(fontPx * Number(typo.line_height || 1.18)))
  }
  ctx.font = fontSpec
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'

  const laid = computeCanvasCueLayout(ctx, layoutWords, style, { fontPx, letterSp, spaceW, lineH, canvasW })
  if (!laid) {
    ctx.restore()
    return null
  }
  const { wordBoxes, lineBoxes, blockW, blockH, baseLeft, baseTop } = laid

  const revealMode = String(style.pacing?.word_reveal_mode || 'fade_in')
  const revealMs = Math.max(30, Number(style.pacing?.word_reveal_ms || 110))
  const drawnBoxes = []
  for (const wb of wordBoxes) {
    let revealOp = 1
    let revealScale = 1
    if (isPara) {
      if (effectiveActiveIdx === null || wb.idx > effectiveActiveIdx) {
        if (revealMode === 'ghost_preview') {
          revealOp = clamp01(aw.upcoming_opacity ?? 0.22)
        } else {
          continue
        }
      } else if (playing && revealMode !== 'instant') {
        const sinceMs = Math.max(0, (currentTime - Number(wb.word.start || 0)) * 1000)
        const rt = clamp01(sinceMs / revealMs)
        if (revealMode === 'fade_in') {
          revealOp = rt
        } else if (revealMode === 'pop_in') {
          revealOp = rt
          revealScale = 0.86 + 0.14 * (1 - (1 - rt) ** 3)
        } else if (revealMode === 'ghost_preview') {
          const baseG = clamp01(aw.upcoming_opacity ?? 0.22)
          revealOp = baseG + (1 - baseG) * rt
        }
      }
    }
    drawnBoxes.push({ ...wb, revealOp, revealScale })
  }

  const anchorX = clamp01(Number(lay.pos_x ?? 0.5)) * canvasW + mot.dx
  const anchorY = clamp01(Number(lay.pos_y ?? 0.84)) * canvasH + mot.dy

  ctx.translate(anchorX, anchorY)
  if (Math.abs((typo.rotation || 0) + mot.rotDeg) > 0.05) {
    ctx.rotate((((typo.rotation || 0) + mot.rotDeg) * Math.PI) / 180)
  }
  if (Math.abs(mot.scale - 1) > 0.005) {
    ctx.scale(mot.scale, mot.scale)
  }
  ctx.globalAlpha = mot.opacity
  if (mot.blurPx > 0.4) {
    ctx.filter = `blur(${mot.blurPx.toFixed(1)}px)`
  }

  const hookInfo = {
    seg,
    style,
    currentTime,
    elapsedMs,
    remainingMs,
    sf,
    fontPx,
    baseLeft,
    baseTop,
    blockW,
    blockH,
    lineBoxes,
    wordBoxes,
    mot,
    playing,
  }
  runCanvasEffects('before_backdrop', ctx, hookInfo)

  // 1. Backdrop (box / pill / frosted / neumorph)
  if (bp.mode && bp.mode !== 'none' && bp.opacity > 0.01) {
    const ppx = Number(bp.padding_x || 22) * sf
    const ppy = Number(bp.padding_y || 10) * sf
    const rad = Number(bp.border_radius || 14) * sf
    const rects =
      bp.scope === 'line'
        ? lineBoxes.map((r) => ({ x: r.x - ppx, y: r.y - ppy, w: r.w + ppx * 2, h: r.h + ppy * 2 }))
        : bp.scope === 'word'
        ? wordBoxes.map((wb) => ({ x: wb.x - ppx * 0.5, y: wb.y - ppy * 0.5, w: wb.w + ppx, h: fontPx * 1.12 + ppy }))
        : [{ x: baseLeft - ppx, y: baseTop - ppy, w: blockW + ppx * 2, h: blockH + ppy * 2 }]

    ctx.save()
    if (Math.abs(bp.skew_x || 0) > 0.1) {
      ctx.transform(1, 0, Math.tan((-(bp.skew_x || 0) * Math.PI) / 180), 1, 0, 0)
    }
    for (const rc of rects) {
      if (bp.mode === 'neumorph') {
        const off = Math.max(2, 5 * sf)
        const ni = clamp01(bp.neumorph_intensity ?? 0.45)
        ctx.save()
        ctx.shadowColor = hexToRgba(bp.neumorph_dark || '#000000', 0.65 * ni)
        ctx.shadowBlur = 10 * sf
        ctx.shadowOffsetX = off
        ctx.shadowOffsetY = off
        ctx.fillStyle = hexToRgba(bp.color, bp.opacity)
        drawRoundedRect(ctx, rc.x, rc.y, rc.w, rc.h, rad)
        ctx.fill()
        ctx.restore()

        ctx.save()
        ctx.shadowColor = hexToRgba(bp.neumorph_light || '#FFFFFF', 0.35 * ni)
        ctx.shadowBlur = 9 * sf
        ctx.shadowOffsetX = -off
        ctx.shadowOffsetY = -off
        ctx.fillStyle = hexToRgba(bp.color, bp.opacity)
        drawRoundedRect(ctx, rc.x, rc.y, rc.w, rc.h, rad)
        ctx.fill()
        ctx.restore()
      } else if (bp.mode === 'frosted') {
        ctx.save()
        if (bp.blur_px > 0) {
          ctx.shadowColor = hexToRgba(bp.color, bp.opacity * 0.55)
          ctx.shadowBlur = Math.max(2, bp.blur_px * sf * 0.7)
        }
        const fg = ctx.createLinearGradient(rc.x, rc.y, rc.x, rc.y + rc.h)
        fg.addColorStop(0, hexToRgba('#FFFFFF', Math.min(0.28, bp.opacity * 0.25)))
        fg.addColorStop(0.4, hexToRgba(bp.color, bp.opacity))
        fg.addColorStop(1, hexToRgba(bp.color, Math.min(1, bp.opacity * 1.05)))
        ctx.fillStyle = fg
        drawRoundedRect(ctx, rc.x, rc.y, rc.w, rc.h, rad)
        ctx.fill()
        ctx.restore()
      } else {
        ctx.fillStyle = hexToRgba(bp.color, bp.opacity)
        drawRoundedRect(ctx, rc.x, rc.y, rc.w, rc.h, rad)
        ctx.fill()
      }
      if (bp.border_width > 0) {
        ctx.lineWidth = bp.border_width * sf
        ctx.strokeStyle = hexToRgba(bp.border_color || '#FFFFFF', bp.mode === 'frosted' ? 0.35 : 0.8)
        drawRoundedRect(ctx, rc.x, rc.y, rc.w, rc.h, rad)
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  runCanvasEffects('after_backdrop', ctx, hookInfo)

  // 2. Smooth Sliding Active-Word Pill + Marker Pills
  if (aw.enabled && aw.mode === 'pill' && effectiveActiveIdx !== null && wordBoxes[effectiveActiveIdx]) {
    const cb = wordBoxes[effectiveActiveIdx]
    const ppx = Number(aw.pill_padding_x || 14) * sf
    const ppy = Number(aw.pill_padding_y || 6) * sf
    let rx = cb.x - ppx
    let ry = cb.y - ppy
    let rw = cb.w + ppx * 2
    let rh = fontPx * 1.12 + ppy * 2

    if (!isWordByWord && aw.pill_sliding && prevIdx !== null && wordBoxes[prevIdx] && playing) {
      const pb = wordBoxes[prevIdx]
      const glideMs = Math.min(115, Math.max(45, (Number(cb.word.end) - Number(cb.word.start)) * 450))
      const gt = evalEasing(clamp01(((currentTime - Number(cb.word.start)) * 1000) / glideMs), style.motion?.easing, 0.35)
      const px0 = pb.x - ppx
      const py0 = pb.y - ppy
      const pw0 = pb.w + ppx * 2
      rx = px0 + (rx - px0) * gt
      ry = py0 + (ry - py0) * gt
      rw = pw0 + (rw - pw0) * gt
    }
    ctx.save()
    ctx.fillStyle = aw.pill_bg_color || '#22D3EE'
    if (gl.enabled && gl.apply_to === 'active_word') {
      ctx.shadowColor = hexToRgba(gl.color, gl.opacity * mot.glowMult)
      ctx.shadowBlur = Number(gl.blur || 14) * sf
    }
    drawRoundedRect(ctx, rx, ry, rw, rh, Number(aw.pill_radius || 10) * sf)
    ctx.fill()
    ctx.restore()
  }

  // 2b. Per-Word & Continuous Phrase Custom Markers (box | brush | underline)
  for (const run of buildCanvasMarkerRuns(drawnBoxes, aw.marker_bg_color)) {
    const ppx = Number(aw.pill_padding_x || 14) * sf * 0.65
    const ppy = Number(aw.pill_padding_y || 6) * sf * 0.65
    const rop = clamp01(run.opacity ?? 1)
    ctx.save()
    if (run.style === 'underline') {
      const uh = Math.max(4, Math.round(fontPx * 0.16))
      ctx.fillStyle = hexToRgba(run.color, 0.92 * rop)
      drawRoundedRect(ctx, run.x0 - ppx * 0.3, run.y0 + fontPx * 0.96, run.x1 - run.x0 + ppx * 0.6, uh, uh / 2)
      ctx.fill()
    } else if (run.style === 'brush') {
      const by0 = run.y0 + fontPx * 0.18
      const by1 = run.y0 + fontPx * 1.08
      ctx.fillStyle = hexToRgba(run.color, 0.82 * rop)
      ctx.beginPath()
      ctx.moveTo(run.x0 - ppx * 0.8, by0 + 2 * sf)
      ctx.lineTo(run.x1 + ppx * 0.9, by0 - 2 * sf)
      ctx.lineTo(run.x1 + ppx * 0.6, by1)
      ctx.lineTo(run.x0 - ppx * 1.1, by1 + 2 * sf)
      ctx.closePath()
      ctx.fill()
    } else {
      ctx.fillStyle = hexToRgba(run.color, rop)
      drawRoundedRect(
        ctx,
        run.x0 - ppx,
        run.y0 - ppy,
        run.x1 - run.x0 + ppx * 2,
        fontPx * 1.12 + ppy * 2,
        Number(aw.pill_radius || 10) * sf
      )
      ctx.fill()
    }
    ctx.restore()
  }

  runCanvasEffects('before_text', ctx, hookInfo)

  // 3. Draw Words (Extrusion 3D -> Sticker -> Outline -> Shadow/Glow -> Gradient/Solid -> Karaoke/Underline -> Glitch)
  const strokeW = out.enabled ? Number(out.width || 0) * sf * 2 : 0
  const stickerW = out.sticker_enabled ? Number(out.sticker_width || 0) * sf * 2 : 0
  ctx.lineJoin = out.line_join === 'miter' ? 'miter' : 'round'
  ctx.miterLimit = 3

  for (const wb of drawnBoxes) {
    const { word: w, text: disp, idx } = wb
    const isCur = effectiveActiveIdx !== null && idx === effectiveActiveIdx
    const isSpoken = !isWordByWord && effectiveActiveIdx !== null && idx < effectiveActiveIdx
    const isUpcoming = !isWordByWord && effectiveActiveIdx !== null && idx > effectiveActiveIdx
    const baseOp = aw.enabled && isUpcoming && !isPara ? clamp01(aw.upcoming_opacity ?? 0.7) : 1
    const wOp = clamp01(baseOp * (wb.revealOp ?? 1))
    if (wOp <= 0.01) continue
    const baseScale = w.emphasis
      ? Number(aw.emphasis_scale || 115) / 100
      : aw.enabled && (isCur || w.highlight)
      ? Number(aw.pop_scale || 110) / 100
      : 1
    const wScale = baseScale * (wb.revealScale ?? 1)
    const wDy = aw.enabled && (isCur || w.highlight) ? Number(aw.y_offset_px || 0) * sf : 0
    const wRot =
      aw.enabled && isCur && Number(aw.jitter_rotation_deg || 0) > 0.1
        ? deterministicJitterAngle(`${seg.id}:${idx}:${w.text}`, Number(aw.jitter_rotation_deg))
        : 0

    ctx.save()
    ctx.globalAlpha = mot.opacity * wOp
    const cx = wb.x + wb.w / 2
    const cy = wb.y + fontPx * 0.55 + wDy
    ctx.translate(cx, cy)
    if (Math.abs(wRot) > 0.1) ctx.rotate((wRot * Math.PI) / 180)
    if (Math.abs(wScale - 1) > 0.005) ctx.scale(wScale, wScale)
    const tx = -wb.w / 2
    const ty = -fontPx * 0.55

    // 3D Extrusion
    if (ex.enabled && ex.depth_px >= 1) {
      const rad = (Number(ex.angle_deg || 135) * Math.PI) / 180
      const steps = Math.max(1, Math.min(18, Math.round(ex.depth_px * sf)))
      ctx.fillStyle = ex.color || '#0E7490'
      ctx.strokeStyle = ex.color || '#0E7490'
      ctx.lineWidth = strokeW
      for (let k = steps; k >= 1; k--) {
        const ox = Math.cos(rad) * k
        const oy = Math.sin(rad) * k
        if (strokeW > 0) paintSpacedText(ctx, disp, tx + ox, ty + oy, letterSp, 'stroke')
        paintSpacedText(ctx, disp, tx + ox, ty + oy, letterSp, 'fill')
      }
    }

    // Outer Sticker Cutout
    if (stickerW > 0) {
      ctx.strokeStyle = out.sticker_color || '#FFFFFF'
      ctx.lineWidth = strokeW + stickerW
      paintSpacedText(ctx, disp, tx, ty, letterSp, 'stroke')
    }

    // Shadow & Glow pass
    const applyGlow = gl.enabled && gl.opacity > 0.01 && (gl.apply_to === 'all' || isCur || w.emphasis || w.highlight)
    if (applyGlow) {
      const spreadPx = Math.max(0, Number(gl.spread || 0) * sf * 2)
      ctx.save()
      ctx.shadowColor = hexToRgba(gl.color, gl.opacity * mot.glowMult)
      ctx.shadowBlur = Math.max(2, Number(gl.blur || 14) * sf)
      ctx.fillStyle = hexToRgba(gl.color, gl.opacity * (gl.inner_core ? 0.92 : 0.72))
      if (spreadPx > 0.5) {
        ctx.strokeStyle = hexToRgba(gl.color, gl.opacity * 0.55)
        ctx.lineWidth = spreadPx
        paintSpacedText(ctx, disp, tx, ty, letterSp, 'stroke')
      }
      paintSpacedText(ctx, disp, tx, ty, letterSp, 'fill')
      ctx.restore()
    }

    if (sh.enabled && sh.opacity > 0.01) {
      ctx.shadowColor = hexToRgba(sh.color, sh.opacity)
      ctx.shadowBlur = Number(sh.blur || 6) * sf
      ctx.shadowOffsetX = Number(sh.offset_x || 0) * sf
      ctx.shadowOffsetY = Number(sh.offset_y || 4) * sf
    }

    // Primary stroke
    if (strokeW > 0) {
      ctx.strokeStyle = hexToRgba(out.color, out.opacity ?? 1)
      ctx.lineWidth = strokeW
      paintSpacedText(ctx, disp, tx, ty, letterSp, 'stroke')
    }

    // Reset shadow before fill so fill stays crisp
    ctx.shadowColor = 'transparent'
    ctx.shadowBlur = 0
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 0

    // RGB Glitch ghost pass
    if (mot.glitchPx > 0.5) {
      ctx.save()
      ctx.globalAlpha = mot.opacity * 0.65
      ctx.fillStyle = '#EF4444'
      paintSpacedText(ctx, disp, tx - mot.glitchPx, ty, letterSp, 'fill')
      ctx.fillStyle = '#22D3EE'
      paintSpacedText(ctx, disp, tx + mot.glitchPx, ty, letterSp, 'fill')
      ctx.restore()
    }

    const useGrad =
      typo.fill_mode === 'gradient' &&
      !w.marker &&
      !w.emphasis &&
      !(aw.enabled && isCur && (aw.mode === 'color' || aw.mode === 'pill'))

    const mStyle = String(w.marker_style || 'box').trim().toLowerCase()
    const mColor = String(w.marker_color || aw.marker_bg_color || '#EF4444').trim()
    const mTextCol = String(w.marker_text_color || '').trim()

    if (useGrad) {
      ctx.fillStyle = makeTextGradient(ctx, tx, ty, wb.w, fontPx, typo.gradient_colors, typo.gradient_angle)
    } else if (w.marker) {
      if (mStyle === 'text') {
        ctx.fillStyle = mColor
      } else if (mStyle === 'underline') {
        ctx.fillStyle = mTextCol || typo.primary_color || '#FFFFFF'
      } else {
        ctx.fillStyle = mTextCol || (w.marker_color ? autoContrastTextColor(mColor) : aw.marker_text_color || '#FFFFFF')
      }
    } else if (w.emphasis) {
      ctx.fillStyle = aw.emphasis_color || '#FACC15'
    } else if (aw.enabled && (isCur || w.highlight) && aw.mode !== 'karaoke_fill') {
      ctx.fillStyle = aw.text_color || '#FACC15'
    } else if (aw.enabled && isSpoken) {
      ctx.fillStyle = aw.spoken_color || '#E4E4E7'
    } else {
      ctx.fillStyle = typo.primary_color || '#FFFFFF'
    }
    paintSpacedText(ctx, disp, tx, ty, letterSp, 'fill')

    // Karaoke left-to-right sweep fill
    if (aw.enabled && aw.mode === 'karaoke_fill' && isCur && wordProgress > 0.01) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(tx - 2, ty - 4, wb.w * wordProgress + 2, fontPx * 1.35)
      ctx.clip()
      ctx.fillStyle = aw.text_color || '#22D3EE'
      paintSpacedText(ctx, disp, tx, ty, letterSp, 'fill')
      ctx.restore()
    }

    // Active word underline / typography underline
    if ((aw.enabled && aw.mode === 'underline' && isCur) || typo.underline) {
      const ulH = Math.max(2, Math.round(fontPx * 0.08))
      ctx.fillStyle = isCur ? aw.text_color || '#34D399' : typo.primary_color || '#FFFFFF'
      drawRoundedRect(ctx, tx, ty + fontPx * 1.04, wb.w, ulH, ulH / 2)
      ctx.fill()
    }

    ctx.restore()
  }

  runCanvasEffects('after_text', ctx, hookInfo)

  // 4. Emoji Decoration Overlay (top | floating | inline)
  if (dec?.emoji_enabled && seg.emoji) {
    const emBounce = dec.emoji_bounce && playing ? 1 + 0.14 * Math.sin(Math.min(Math.PI, (elapsedMs / 180) * Math.PI)) : 1
    const emPx = Math.max(16, Math.round(fontPx * Number(dec.emoji_scale || 1.2) * emBounce))
    ctx.save()
    ctx.font = `${emPx}px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
    if (dec.emoji_position === 'inline') {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(seg.emoji, baseLeft + blockW + 10 * sf, baseTop + blockH * 0.5)
    } else if (dec.emoji_position === 'floating') {
      const floatY = playing ? Math.sin(elapsedMs / 320) * 6 * sf : 0
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText(seg.emoji, baseLeft + blockW * 0.85, baseTop - 6 * sf + floatY)
    } else {
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText(seg.emoji, baseLeft + blockW / 2, baseTop - 6 * sf)
    }
    ctx.restore()
  }

  runCanvasEffects('post_motion', ctx, hookInfo)
  ctx.restore()
  return {
    x: (anchorX + baseLeft) / canvasW,
    y: (anchorY + baseTop) / canvasH,
    w: blockW / canvasW,
    h: blockH / canvasH,
  }
}

export function drawSubtitleStage(ctx, { draft, presetsById, currentTime, canvasW, canvasH, playing, selectedCueId }) {
  ctx.clearRect(0, 0, canvasW, canvasH)
  if (!draft?.segments?.length) return null

  const active = draft.segments.filter(
    (s) =>
      isCueRenderedInRanges(s, draft.render_ranges) &&
      currentTime >= Number(s.start) &&
      currentTime <= Number(s.end) + 0.04
  )

  const toDraw =
    active.length > 0
      ? active
      : selectedCueId
      ? draft.segments.filter((s) => s.id === selectedCueId)
      : draft.segments.slice(0, 1)

  let hitBox = null
  for (const seg of toDraw) {
    const effStyle = resolveEffectiveCueStyle(draft.style, seg, presetsById)
    const box = drawCueOnCanvas(ctx, { seg, style: effStyle, currentTime, canvasW, canvasH, playing })
    if (box) hitBox = { ...box, segId: seg.id }
  }
  return hitBox
}
