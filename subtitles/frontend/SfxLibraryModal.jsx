import { useMemo, useRef, useState } from 'react'
import { Check, FolderOpen, Layers, Music2, Pencil, Play, Plus, Trash2, Upload, Volume2 } from 'lucide-react'
import { Alert, Badge, Button, IconButton, Input, Modal } from '@fstudio/sdk'
import { auditionSfxPattern, evictCustomSfxBuffer, playKeyboardPreviewHit } from './sfxPreview.js'

function formatBytes(n) {
  const b = Number(n || 0)
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(1)} MB`
}

export default function SfxLibraryModal({
  open,
  onClose,
  sfxLibrary,
  activePresetId = 'mech_thock',
  sfxEnabled = false,
  sfxVolume = 0.55,
  sfxPitchVar = 0.08,
  onSelectSfx,
  onUploadSfx,
  onDeleteSfx,
  onSavePack,
  onDeletePack,
}) {
  const fileRef = useRef(null)
  const [dragOver, setDragOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [savingPack, setSavingPack] = useState(false)
  const [editingPackId, setEditingPackId] = useState(null)
  const [packName, setPackName] = useState('')
  const [selectedForPack, setSelectedForPack] = useState([])
  const [err, setErr] = useState('')

  const builtins = useMemo(() => sfxLibrary?.builtins || [], [sfxLibrary])
  const files = useMemo(() => sfxLibrary?.files || [], [sfxLibrary])
  const packs = useMemo(() => sfxLibrary?.packs || [], [sfxLibrary])

  const labelById = useMemo(() => {
    const map = new Map()
    for (const b of builtins) map.set(b.id, b.label)
    for (const f of files) map.set(f.id, f.label)
    return map
  }, [builtins, files])

  const togglePackItem = (id) => {
    setSelectedForPack((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const handleFiles = async (fileList) => {
    const arr = Array.from(fileList || []).filter(Boolean)
    if (!arr.length || !onUploadSfx) return
    setUploading(true)
    setErr('')
    try {
      const res = await onUploadSfx(arr)
      const addedIds = (res?.uploaded || []).map((u) => u.id).filter(Boolean)
      if (addedIds.length > 0) {
        setSelectedForPack((prev) => Array.from(new Set([...prev, ...addedIds])))
      }
    } catch (e) {
      setErr(e.message || 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handleSavePackSubmit = async () => {
    if (!packName.trim()) {
      setErr('Give your Sound Pack a name first (e.g. "Pixabay Typewriter Kit").')
      return
    }
    if (!selectedForPack.length) {
      setErr('Check at least 1 sound on the left to include in this pack.')
      return
    }
    setSavingPack(true)
    setErr('')
    try {
      const res = await onSavePack?.({
        id: editingPackId,
        name: packName.trim(),
        items: selectedForPack,
      })
      if (res?.pack?.preset_id) {
        onSelectSfx?.(res.pack.preset_id, true)
      }
      setPackName('')
      setSelectedForPack([])
      setEditingPackId(null)
    } catch (e) {
      setErr(e.message || 'Could not save pack')
    } finally {
      setSavingPack(false)
    }
  }

  const handleTestDraftPack = () => {
    if (!selectedForPack.length) return
    const tempLib = {
      ...sfxLibrary,
      packs: [{ id: '__preview__', name: 'Draft', items: selectedForPack }],
    }
    auditionSfxPattern('pack:__preview__', sfxVolume, sfxPitchVar, tempLib)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Master Sound Effects Library"
      subtitle="· data/sound_effects/ (Global across all projects)"
      icon={Music2}
      maxWidth="max-w-4xl"
      bodyClassName="h-[min(86vh,720px)]"
    >
      <div className="flex-1 min-h-0 flex flex-col gap-3 p-3.5 overflow-y-auto studio-scroll">
        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            handleFiles(e.dataTransfer.files)
          }}
          className={`shrink-0 rounded-[var(--radius-sm)] border border-dashed px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors ${
            dragOver ? 'border-accent bg-elevated' : 'border-line bg-input'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-4 h-4 text-accent shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-ink">
                Upload Keyboard / Typewriter Sounds (Pixabay, Freesound, custom .mp3 / .wav)
              </div>
              <div className="text-[10px] text-ink-muted">
                Saved permanently in global <span className="font-mono text-ink-2">data/sound_effects/</span> · auto-trimmed for zero-lag word sync.
              </div>
            </div>
          </div>

          <div className="shrink-0">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".mp3,.wav,.ogg,.m4a,.flac,.aac,.webm"
              onChange={(e) => {
                handleFiles(e.target.files)
                e.target.value = ''
              }}
              className="hidden"
            />
            <Button
              variant="primary"
              size="xs"
              icon={Upload}
              loading={uploading}
              onClick={() => fileRef.current?.click()}
            >
              Upload Sounds
            </Button>
          </div>
        </div>

        {err && (
          <Alert tone="error" compact className="shrink-0">
            {err}
          </Alert>
        )}

        {/* All-in-One 2-Column Workspace: Left = All Sounds | Right = Sound Packs */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
          {/* LEFT: Built-in + Uploaded Master Sounds */}
          <div className="space-y-3 min-w-0">
            {/* Built-in Presets */}
            <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">Built-in Keyboard &amp; Typewriter</span>
                <span className="text-[9.5px] text-ink-muted">Check box to add to Pack</span>
              </div>

              <div className="space-y-1">
                {builtins.map((b) => {
                  const isActive = sfxEnabled && activePresetId === b.id
                  const inPack = selectedForPack.includes(b.id)
                  return (
                    <div
                      key={b.id}
                      className={`flex items-center justify-between gap-2 rounded-[var(--radius-xs)] border px-2 py-1.5 text-[11px] transition-colors ${
                        isActive ? 'border-accent bg-elevated' : 'border-line-subtle bg-input'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={inPack}
                          onChange={() => togglePackItem(b.id)}
                          title="Include in Sound Pack"
                          className="accent-current cursor-pointer shrink-0"
                        />
                        <IconButton
                          variant="ghost"
                          size="xs"
                          onClick={() => playKeyboardPreviewHit(b.id, sfxVolume, sfxPitchVar, sfxLibrary)}
                          title={`Play "${b.label}"`}
                          className="text-accent shrink-0"
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </IconButton>
                        <span className="truncate font-medium text-ink">{b.label}</span>
                      </div>

                      <Button
                        variant={isActive ? 'primary' : 'subtle'}
                        size="xs"
                        icon={isActive ? Check : Volume2}
                        onClick={() => {
                          playKeyboardPreviewHit(b.id, sfxVolume, sfxPitchVar, sfxLibrary)
                          onSelectSfx?.(b.id, true)
                        }}
                      >
                        {isActive ? 'Active' : 'Use'}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Uploaded Master Files */}
            <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">
                  My Master Sounds ({files.length})
                </span>
                <Badge tone="neutral" mono size="xxs">
                  data/sound_effects
                </Badge>
              </div>

              {files.length === 0 ? (
                <div className="rounded-[var(--radius-xs)] border border-dashed border-line-subtle bg-input p-3 text-center text-[10.5px] text-ink-muted">
                  No uploaded sound effects yet. Upload `.mp3` / `.wav` hits above — they stay available in every project.
                </div>
              ) : (
                <div className="space-y-1">
                  {files.map((f) => {
                    const isActive = sfxEnabled && activePresetId === f.id
                    const inPack = selectedForPack.includes(f.id)
                    return (
                      <div
                        key={f.id}
                        className={`flex items-center justify-between gap-1.5 rounded-[var(--radius-xs)] border px-2 py-1.5 text-[11px] transition-colors ${
                          isActive ? 'border-accent bg-elevated' : 'border-line-subtle bg-input'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={inPack}
                            onChange={() => togglePackItem(f.id)}
                            title="Include in Sound Pack"
                            className="accent-current cursor-pointer shrink-0"
                          />
                          <IconButton
                            variant="ghost"
                            size="xs"
                            onClick={() => playKeyboardPreviewHit(f.id, sfxVolume, sfxPitchVar, sfxLibrary)}
                            title={`Audition "${f.label}"`}
                            className="text-accent shrink-0"
                          >
                            <Play className="w-3 h-3 fill-current" />
                          </IconButton>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink" title={f.filename}>
                              {f.label}
                            </div>
                            <div className="text-[9.5px] font-mono text-ink-muted">
                              {f.ext.toUpperCase()} · {formatBytes(f.size)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            variant={isActive ? 'primary' : 'subtle'}
                            size="xs"
                            icon={isActive ? Check : Volume2}
                            onClick={() => {
                              playKeyboardPreviewHit(f.id, sfxVolume, sfxPitchVar, sfxLibrary)
                              onSelectSfx?.(f.id, true)
                            }}
                          >
                            {isActive ? 'Active' : 'Use'}
                          </Button>
                          <IconButton
                            variant="ghost"
                            size="xs"
                            className="hover:text-danger"
                            title={`Delete "${f.filename}" from master folder`}
                            onClick={async () => {
                              if (!window.confirm(`Delete "${f.filename}" from global Sound Effects?`)) return
                              evictCustomSfxBuffer(f.filename)
                              setSelectedForPack((prev) => prev.filter((x) => x !== f.id))
                              await onDeleteSfx?.(f.filename)
                            }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </IconButton>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Sound Pack Builder + Saved Packs */}
          <div className="space-y-3 min-w-0">
            {/* Create / Edit Pack Card */}
            <div className="rounded-[var(--radius-sm)] border border-line bg-surface p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-accent" />
                  <span className="text-[11px] font-semibold text-ink">
                    {editingPackId ? 'Edit Sound Pack' : 'Create Sound Pack (Auto-Mix)'}
                  </span>
                </div>
                <Badge tone="info" size="xxs">
                  {selectedForPack.length} selected
                </Badge>
              </div>

              <p className="text-[10px] text-ink-muted">
                Check multiple sounds on the left to bundle them into one Pack — each word automatically cycles through them so typing sounds natural and never boring!
              </p>

              <div className="flex flex-wrap gap-1 min-h-[26px] rounded-[var(--radius-xs)] border border-line-subtle bg-input p-1.5">
                {selectedForPack.length === 0 ? (
                  <span className="text-[10px] text-ink-muted italic px-1">
                    Select checkboxes on the left to add sounds...
                  </span>
                ) : (
                  selectedForPack.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => togglePackItem(id)}
                      title="Click to remove from pack"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-accent/40 bg-elevated text-[10px] text-ink cursor-pointer hover:border-danger"
                    >
                      <span className="truncate max-w-[130px]">{labelById.get(id) || id}</span>
                      <span className="text-ink-muted">×</span>
                    </button>
                  ))
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  size="xs"
                  autoComplete="off"
                  name="sfx_pack_title"
                  value={packName}
                  onChange={(e) => setPackName(e.target.value)}
                  placeholder="Pack name (e.g. Typewriter Pro Mix)..."
                  className="flex-1 min-w-[140px]"
                />
                <Button
                  variant="subtle"
                  size="xs"
                  icon={Play}
                  disabled={!selectedForPack.length}
                  onClick={handleTestDraftPack}
                  title="Hear 4-word typing rhythm using selected sounds"
                >
                  Test
                </Button>
                <Button
                  variant="primary"
                  size="xs"
                  icon={Plus}
                  loading={savingPack}
                  disabled={!selectedForPack.length || !packName.trim()}
                  onClick={handleSavePackSubmit}
                >
                  {editingPackId ? 'Update' : 'Save Pack'}
                </Button>
                {editingPackId && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setEditingPackId(null)
                      setPackName('')
                      setSelectedForPack([])
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </div>

            {/* Saved Packs */}
            <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-surface p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink">
                  Saved Sound Packs ({packs.length})
                </span>
                <span className="text-[9.5px] text-ink-muted">Shared across all projects</span>
              </div>

              {packs.length === 0 ? (
                <div className="rounded-[var(--radius-xs)] border border-dashed border-line-subtle bg-input p-3 text-center text-[10.5px] text-ink-muted">
                  No Sound Packs yet. Bundle 2+ sounds above to auto-mix them on every word!
                </div>
              ) : (
                <div className="space-y-1.5">
                  {packs.map((pk) => {
                    const isActive = sfxEnabled && activePresetId === pk.preset_id
                    return (
                      <div
                        key={pk.id}
                        className={`rounded-[var(--radius-xs)] border p-2 space-y-1.5 transition-colors ${
                          isActive ? 'border-accent bg-elevated' : 'border-line-subtle bg-input'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <IconButton
                              variant="ghost"
                              size="xs"
                              onClick={() => auditionSfxPattern(pk.preset_id, sfxVolume, sfxPitchVar, sfxLibrary)}
                              title={`Test 4-hit rhythm of "${pk.name}"`}
                              className="text-accent shrink-0"
                            >
                              <Play className="w-3 h-3 fill-current" />
                            </IconButton>
                            <span className="text-[11px] font-semibold text-ink truncate">{pk.name}</span>
                            <Badge tone="neutral" size="xxs">
                              {pk.items.length} sounds
                            </Badge>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant={isActive ? 'primary' : 'subtle'}
                              size="xs"
                              icon={isActive ? Check : Volume2}
                              onClick={() => {
                                auditionSfxPattern(pk.preset_id, sfxVolume, sfxPitchVar, sfxLibrary)
                                onSelectSfx?.(pk.preset_id, true)
                              }}
                            >
                              {isActive ? 'Active' : 'Use Pack'}
                            </Button>
                            <IconButton
                              variant="ghost"
                              size="xs"
                              title={`Edit "${pk.name}"`}
                              onClick={() => {
                                setEditingPackId(pk.id)
                                setPackName(pk.name)
                                setSelectedForPack([...pk.items])
                              }}
                            >
                              <Pencil className="w-3 h-3" />
                            </IconButton>
                            <IconButton
                              variant="ghost"
                              size="xs"
                              className="hover:text-danger"
                              title={`Delete pack "${pk.name}"`}
                              onClick={async () => {
                                if (!window.confirm(`Delete Sound Pack "${pk.name}"?`)) return
                                await onDeletePack?.(pk.id)
                              }}
                            >
                              <Trash2 className="w-3 h-3" />
                            </IconButton>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {pk.items.map((it) => (
                            <span
                              key={it}
                              className="px-1.5 py-0.5 rounded-[var(--radius-xs)] border border-line-subtle bg-surface text-[9.5px] text-ink-2 truncate max-w-[140px]"
                            >
                              {labelById.get(it) || it}
                            </span>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}
