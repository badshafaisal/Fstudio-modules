// Pluggable Canvas 2D effect hooks mirroring backend effect_plugins.py.
// Stages: 'before_backdrop' | 'after_backdrop' | 'before_text' | 'after_text' | 'post_motion'
//
// Example to add a future visual effect without editing canvasRenderer.js:
//   registerCanvasEffect('neon_flicker', 'post_motion', (ctx, info) => { ... })

const HOOKS = {
  before_backdrop: [],
  after_backdrop: [],
  before_text: [],
  after_text: [],
  post_motion: [],
}

export function registerCanvasEffect(name, stage = 'after_text', fn) {
  if (!HOOKS[stage]) {
    throw new Error(`Unknown canvas effect stage "${stage}"`)
  }
  HOOKS[stage] = HOOKS[stage].filter((item) => item.name !== name)
  HOOKS[stage].push({ name, fn })
}

export function runCanvasEffects(stage, ctx, info) {
  const list = HOOKS[stage]
  if (!list?.length) return
  for (const item of list) {
    try {
      item.fn(ctx, info)
    } catch {
      // Never let a single visual plugin break core subtitle preview
    }
  }
}

export function listCanvasEffects() {
  return Object.fromEntries(Object.entries(HOOKS).map(([k, v]) => [k, v.map((i) => i.name)]))
}
