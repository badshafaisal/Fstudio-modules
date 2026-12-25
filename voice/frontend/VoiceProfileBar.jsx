import { useState } from 'react'
import { Bookmark, BookmarkPlus, Braces, Check, Pencil, Save, Trash2, X } from 'lucide-react'
import { Badge, Button, IconButton, Input, Select } from '@fstudio/sdk'

export default function VoiceProfileBar({
  profiles,
  activeProfileId,
  onSelectProfile,
  onCreateProfile,
  onUpdateProfile,
  onDeleteProfile,
  onOpenJson,
  savingProfile,
}) {
  const [editorMode, setEditorMode] = useState('') // '' | 'create' | 'edit'
  const [nameInput, setNameInput] = useState('')
  const [descInput, setDescInput] = useState('')

  const activeProfile = (profiles || []).find((p) => p.id === activeProfileId) || null

  const openCreate = () => {
    setNameInput('')
    setDescInput('')
    setEditorMode('create')
  }

  const openEdit = () => {
    if (!activeProfile) return
    setNameInput(activeProfile.name || '')
    setDescInput(activeProfile.description || '')
    setEditorMode('edit')
  }

  const handleSubmit = async () => {
    const cleanName = nameInput.trim()
    if (!cleanName) return
    if (editorMode === 'edit' && activeProfile) {
      await onUpdateProfile?.(activeProfile.id, cleanName, descInput.trim())
    } else {
      await onCreateProfile?.(cleanName, descInput.trim())
    }
    setEditorMode('')
    setNameInput('')
    setDescInput('')
  }

  return (
    <div className="rounded-[var(--radius-xs)] border border-line-subtle bg-input px-2.5 py-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Bookmark className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="text-[11px] font-semibold text-ink">Master Voice Profiles</span>
          <Badge tone="neutral" size="xxs" title="Saved globally — works in every Fstudio project">
            All Projects
          </Badge>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            type="button"
            variant="subtle"
            size="xs"
            icon={Braces}
            onClick={onOpenJson}
            title="Copy/Paste AI JSON preset or export current voice settings"
          >
            JSON
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="xs"
            icon={BookmarkPlus}
            onClick={openCreate}
            title="Save current voice tone, pitch, speed & emotion as a reusable Master Profile"
          >
            New
          </Button>
        </div>
      </div>

      {/* Selector + Quick Update / Edit / Delete */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Select
          size="xs"
          value={activeProfileId || ''}
          onChange={(e) => onSelectProfile?.(e.target.value)}
          className="flex-1 min-w-[140px]"
          aria-label="Master Voice Profile"
        >
          <option value="">
            {profiles?.length ? `Select master profile (${profiles.length})...` : 'No master profiles saved yet'}
          </option>
          {(profiles || []).map((p) => {
            const pitchTag =
              Math.abs(Number(p.pitch_semitones || 0)) >= 0.05
                ? ` · ${Number(p.pitch_semitones) > 0 ? '+' : ''}${Number(p.pitch_semitones).toFixed(1)}st`
                : ''
            const bodyTag = p.voice_body && p.voice_body !== 'natural' ? ` · ${p.voice_body}` : ''
            return (
              <option key={p.id} value={p.id}>
                {p.name} ({Number(p.speed || 0.95).toFixed(2)}x{pitchTag}{bodyTag})
              </option>
            )
          })}
        </Select>

        {activeProfile && (
          <>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              icon={Save}
              loading={savingProfile}
              onClick={() =>
                onUpdateProfile?.(activeProfile.id, activeProfile.name, activeProfile.description || '')
              }
              title={`Save current slider & tone tweaks back into "${activeProfile.name}"`}
            >
              Update
            </Button>
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              onClick={openEdit}
              title="Rename / edit profile notes"
            >
              <Pencil className="w-3 h-3" />
            </IconButton>
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onDeleteProfile?.(activeProfile)}
              title={`Delete master profile "${activeProfile.name}"`}
              className="hover:text-danger"
            >
              <Trash2 className="w-3 h-3" />
            </IconButton>
          </>
        )}
      </div>

      {activeProfile?.description && !editorMode && (
        <p className="text-[10px] text-ink-muted truncate" title={activeProfile.description}>
          {activeProfile.description}
        </p>
      )}

      {/* Inline Create / Rename Form */}
      {editorMode && (
        <div className="pt-1.5 border-t border-line-subtle space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              size="xs"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleSubmit())}
              placeholder={editorMode === 'edit' ? 'Profile name...' : 'e.g. Deep Documentary Male'}
              className="flex-1 min-w-[130px]"
              autoFocus
            />
            <Input
              size="xs"
              value={descInput}
              onChange={(e) => setDescInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleSubmit())}
              placeholder="Short note (optional)"
              className="flex-1 min-w-[120px]"
            />
            <Button
              type="button"
              variant="primary"
              size="xs"
              icon={Check}
              loading={savingProfile}
              disabled={!nameInput.trim() || savingProfile}
              onClick={handleSubmit}
            >
              {editorMode === 'edit' ? 'Save' : 'Create'}
            </Button>
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setEditorMode('')}
              title="Cancel"
            >
              <X className="w-3.5 h-3.5" />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  )
}
