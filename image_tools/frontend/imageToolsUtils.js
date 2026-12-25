export const ACTIVE_JOB_STATUSES = new Set(['queued', 'waiting', 'converting', 'compressing'])

export const OUTPUT_FORMATS = [
  { id: 'png', label: 'PNG (.png)', hint: 'Lossless · Keeps transparency · DaVinci & YouTube ready', alpha: true, lossy: false },
  { id: 'jpg', label: 'JPG (.jpg)', hint: 'Universal · Small file · Best for photos & thumbnails', alpha: false, lossy: true },
  { id: 'webp', label: 'WebP (.webp)', hint: 'Modern web · Very small · Supports alpha & lossless', alpha: true, lossy: true },
  { id: 'tiff', label: 'TIFF (.tiff)', hint: 'Lossless archive · High compatibility in editors', alpha: true, lossy: false },
  { id: 'bmp', label: 'BMP (.bmp)', hint: 'Uncompressed bitmap', alpha: false, lossy: false },
  { id: 'gif', label: 'GIF (.gif)', hint: '256-color graphic', alpha: true, lossy: false },
  { id: 'ico', label: 'ICO (.ico)', hint: 'Multi-size app / website favicon (up to 256px)', alpha: true, lossy: false },
]

export const QUICK_PRESETS = [
  {
    id: 'webp_to_png',
    label: 'WebP → PNG',
    patch: { outputFormat: 'png', resizeMode: 'none', targetKb: '', losslessWebp: false },
  },
  {
    id: 'webp_to_jpg',
    label: 'WebP → JPG (92%)',
    patch: { outputFormat: 'jpg', quality: 92, resizeMode: 'none', targetKb: '' },
  },
  {
    id: 'compact_webp',
    label: 'Compact WebP (82%)',
    patch: { outputFormat: 'webp', quality: 82, losslessWebp: false, resizeMode: 'none', targetKb: '' },
  },
  {
    id: 'yt_thumb',
    label: 'YT Thumb 1280px JPG',
    patch: { outputFormat: 'jpg', quality: 90, resizeMode: 'max_width', maxWidth: '1280', targetKb: '1800' },
  },
]

export const BG_SWATCHES = [
  { hex: '#ffffff', label: 'White' },
  { hex: '#000000', label: 'Black' },
  { hex: '#14181f', label: 'Dark Slate' },
]

export function formatBytesDec(bytes) {
  const n = Number(bytes || 0)
  if (n <= 0) return '0 B'
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} GB`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} MB`
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)} KB`
  return `${n} B`
}

export function getFileExt(name = '') {
  const idx = String(name).lastIndexOf('.')
  return idx >= 0 ? String(name).slice(idx).toLowerCase() : ''
}

export function collectImages(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file' && child.kind === 'image') {
      list.push(child)
    } else if (
      child.type === 'folder' &&
      child.name !== '.fstudio_trash' &&
      child.name !== 'license_proof' &&
      child.name !== '.fstudio_research'
    ) {
      list.push(...collectImages(child))
    }
  }
  return list
}

export function collectProjectFolders(project) {
  if (!project) return []
  const opts = [{ label: `${project.name} (All Project)`, path: project.path }]
  const walk = (node, prefix = '') => {
    for (const c of node?.children || []) {
      if (c.type !== 'folder' || c.name === '.fstudio_trash' || c.name === 'license_proof' || c.name === '.fstudio_research') {
        continue
      }
      const label = prefix ? `${prefix}/${c.name}` : c.name
      opts.push({ label, path: c.path })
      walk(c, label)
    }
  }
  walk(project)
  return opts
}

export function formatApiError(data, fallback = 'Image conversion failed') {
  const detail = data?.detail
  if (!detail) return fallback
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail.map((d) => d?.msg || '').filter(Boolean).join(' · ') || fallback
  }
  return fallback
}
