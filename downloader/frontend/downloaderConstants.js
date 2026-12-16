import { Film, Image as ImageIcon, Music } from 'lucide-react'

export const MEDIA_TABS = [
  { id: 'video', label: 'Video', icon: Film, rootFolder: '02_Videos', defaultSub: 'Downloads' },
  { id: 'audio', label: 'Audio', icon: Music, rootFolder: '03_Audio', defaultSub: 'Music' },
  {
    id: 'image',
    label: 'Image',
    icon: ImageIcon,
    rootFolder: '04_Images_and_Thumbnails',
    defaultSub: 'Assets',
  },
]

export const VIDEO_FORMATS = [
  {
    value: 'davinci_dnxhr_lb',
    label: 'DaVinci Free .mov (DNxHR LB · Compact)',
    hint: 'Smallest DNxHR editing file (~half the size of SQ). Works in DaVinci Resolve Free on Linux.',
  },
  {
    value: 'davinci_dnxhr',
    label: 'DaVinci Free .mov (DNxHR SQ · Standard)',
    hint: 'Standard-quality DNxHR + PCM 48kHz. Works in DaVinci Resolve Free on Linux.',
  },
  {
    value: 'davinci_dnxhr_hq',
    label: 'DaVinci Free .mov (DNxHR HQ · High)',
    hint: 'Highest-quality 8-bit DNxHR + PCM 48kHz (largest file size).',
  },
  {
    value: 'davinci_h264',
    label: 'DaVinci Studio .mov (H.264 + PCM)',
    hint: 'Small file with PCM audio. Requires DaVinci Resolve Studio on Linux (or Windows/macOS).',
  },
  {
    value: 'original_mp4',
    label: 'Original .mp4 (Smallest · No convert)',
    hint: 'Saves the downloaded .mp4 directly with zero re-encoding. Convert later in Video Tools if needed.',
  },
]

export const VIDEO_FORMAT_VALUES = new Set(VIDEO_FORMATS.map((opt) => opt.value))

export const AUDIO_FORMATS = [
  { value: 'audio_wav', label: 'WAV 48kHz PCM' },
  { value: 'audio_mp3', label: 'MP3 High Quality' },
]

export const QUALITY_OPTIONS = [
  { value: 'best', label: 'Best' },
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
]

export function collectSubfolders(node, prefix = '') {
  if (!node || !node.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'folder') {
      const rel = prefix ? `${prefix}/${child.name}` : child.name
      list.push({ label: rel, path: child.path })
      list.push(...collectSubfolders(child, rel))
    }
  }
  return list
}
