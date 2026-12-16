import { useEffect, useState } from 'react'
import { KeyRound, Sparkles } from 'lucide-react'
import { API_URL, Input, Select } from '@fstudio/sdk'

export default function AiChatSettings({ open, registerSaveHandler }) {
  const [aiPrefs, setAiPrefs] = useState(null)
  const [geminiKeyInput, setGeminiKeyInput] = useState('')
  const [geminiModel, setGeminiModel] = useState('gemini-2.5-flash')
  const [geminiImageModel, setGeminiImageModel] = useState('gemini-2.5-flash-image')

  useEffect(() => {
    if (!open) return
    let alive = true
    fetch(`${API_URL}/api/ai/settings`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data) return
        setAiPrefs(data)
        setGeminiKeyInput('')
        setGeminiModel(data.default_model || 'gemini-2.5-flash')
        setGeminiImageModel(data.image_model || 'gemini-2.5-flash-image')
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [open])

  useEffect(() => {
    if (!registerSaveHandler) return
    registerSaveHandler(async () => {
      const payload = {
        default_model: geminiModel,
        image_model: geminiImageModel,
      }
      if (geminiKeyInput.trim()) {
        payload.gemini_api_key = geminiKeyInput.trim()
      }
      const res = await fetch(`${API_URL}/api/ai/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Failed to save Gemini AI settings')
      }
    })
    return () => registerSaveHandler(null)
  }, [registerSaveHandler, geminiModel, geminiImageModel, geminiKeyInput])

  return (
    <div className="pt-3.5 border-t border-line-subtle space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-ink inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-pink" />
          <span>Gemini AI Assistant</span>
        </label>
        <span className="text-[11px] text-ink-muted">
          {aiPrefs?.has_gemini_key ? `Active (${aiPrefs.gemini_key_masked})` : 'Not configured'}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <KeyRound className="w-3.5 h-3.5 text-ink-muted shrink-0" />
        <Input
          mono
          type="password"
          value={geminiKeyInput}
          onChange={(e) => setGeminiKeyInput(e.target.value)}
          placeholder={
            aiPrefs?.has_gemini_key
              ? 'Enter new AIza... key to replace existing'
              : 'Paste Gemini API key (AIza...)'
          }
          className="flex-1 min-w-0"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Select
          size="xs"
          value={geminiModel}
          onChange={(e) => setGeminiModel(e.target.value)}
          title="Default Gemini chat model"
        >
          {(
            aiPrefs?.models || [
              { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Latest & Fast)' },
              { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast & Multimodal)' },
              { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Deep Reasoning)' },
            ]
          ).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>

        <Select
          size="xs"
          value={geminiImageModel}
          onChange={(e) => setGeminiImageModel(e.target.value)}
          title="Default Gemini image generation model"
        >
          {(
            aiPrefs?.image_models || [
              { id: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image (Nano Banana)' },
              { id: 'imagen-3.0-generate-002', label: 'Imagen 3.0' },
            ]
          ).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}
