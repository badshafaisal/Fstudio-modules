import { Highlighter, Paintbrush } from 'lucide-react'
import { Select } from '@fstudio/sdk'

const MARKER_SWATCHES = [
  { color: '#FACC15', label: 'Yellow' },
  { color: '#EF4444', label: 'Red' },
  { color: '#22C55E', label: 'Green' },
  { color: '#38BDF8', label: 'Cyan' },
  { color: '#A855F7', label: 'Purple' },
  { color: '#F97316', label: 'Orange' },
]

export const MARKER_STYLES = [
  { value: 'box', label: 'Pill Box' },
  { value: 'brush', label: 'Brush Stroke' },
  { value: 'underline', label: 'Thick Underline' },
  { value: 'text', label: 'Text Color' },
]

export default function WordMarkerBar({
  paintMode,
  setPaintMode,
  markerColor,
  setMarkerColor,
  markerTextColor,
  setMarkerTextColor,
  markerStyle,
  setMarkerStyle,
}) {
  return (
    <div className="shrink-0 rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2 py-1 flex flex-wrap items-center gap-1.5 text-[10px]">
      <button
        type="button"
        onClick={() => setPaintMode((v) => !v)}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border cursor-pointer transition-colors ${
          paintMode
            ? 'border-accent bg-accent-soft text-accent font-semibold'
            : 'border-line bg-surface text-ink-2 hover:text-ink'
        }`}
        title="Enable Marker Paint Mode: click any word (or Shift+Click a range) to mark with your chosen color & style"
      >
        {paintMode ? <Paintbrush className="w-3 h-3" /> : <Highlighter className="w-3 h-3" />}
        <span>{paintMode ? 'Marker Paint: ON' : 'Marker Paint'}</span>
      </button>

      {paintMode && (
        <>
          <div className="flex items-center gap-1">
            {MARKER_SWATCHES.map((sw) => (
              <button
                key={sw.color}
                type="button"
                onClick={() => setMarkerColor(sw.color)}
                title={`${sw.label} (${sw.color})`}
                className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                  markerColor.toUpperCase() === sw.color
                    ? 'scale-110 ring-2 ring-accent border-white'
                    : 'border-black/40 hover:scale-105'
                }`}
                style={{ backgroundColor: sw.color }}
              />
            ))}
            <label
              className="inline-flex items-center gap-1 pl-0.5 text-ink-muted cursor-pointer"
              title="Pick any custom marker color"
            >
              <input
                type="color"
                value={markerColor}
                onChange={(e) => setMarkerColor(e.target.value.toUpperCase())}
                className="w-4 h-4 rounded cursor-pointer border-0 bg-transparent p-0"
              />
            </label>
          </div>

          <Select
            size="xs"
            value={markerStyle}
            onChange={(e) => setMarkerStyle(e.target.value)}
            title="Marker highlight shape"
            className="w-[104px]"
          >
            {MARKER_STYLES.map((st) => (
              <option key={st.value} value={st.value}>
                {st.label}
              </option>
            ))}
          </Select>

          <label
            className="inline-flex items-center gap-1 text-ink-muted"
            title="Optional custom text color inside marked words (leave Auto for smart contrast)"
          >
            <span>Txt:</span>
            <input
              type="color"
              value={markerTextColor || '#09090B'}
              onChange={(e) => setMarkerTextColor(e.target.value.toUpperCase())}
              className="w-4 h-4 rounded cursor-pointer border-0 bg-transparent p-0"
            />
            {markerTextColor && (
              <button
                type="button"
                onClick={() => setMarkerTextColor('')}
                className="text-[9.5px] underline hover:text-ink cursor-pointer"
                title="Reset text color to Auto contrast"
              >
                Auto
              </button>
            )}
          </label>

          <span className="text-[9.5px] text-ink-muted hidden sm:inline ml-auto">
            Click word · Shift+Click range
          </span>
        </>
      )}
    </div>
  )
}
