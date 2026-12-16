import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Check,
  Copy,
  FilePlus,
  History,
  KeyRound,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import { API_URL } from '@fstudio/sdk'
import {
  Alert,
  Badge,
  Button,
  IconButton,
  Input,
  MediaKindIcon,
  Select,
  Textarea,
} from '@fstudio/sdk'
import ToolActionBadge from './ToolActionBadge.jsx'

const STARTER_PROMPTS = [
  {
    label: 'Analyze project',
    text: 'Analyze my entire active project (folders, scripts, media) and suggest what to improve or do next.',
  },
  {
    label: 'Fix script hook',
    text: 'Read my script in 01_Scripts_and_Prompts, polish the opening hook to be more engaging, and save an updated draft.',
  },
  {
    label: 'Generate thumbnail',
    text: 'Generate a cinematic 16:9 YouTube thumbnail image based on my project topic and save it in 04_Images_and_Thumbnails/Thumbnails.',
  },
  {
    label: 'Organize folders',
    text: 'Review my folders and filenames, and suggest or create any helpful subfolders for clean editing.',
  },
]

function collectProjectFiles(node) {
  if (!node?.children) return []
  const list = []
  for (const child of node.children) {
    if (child.type === 'file') list.push(child)
    else if (child.type === 'folder') list.push(...collectProjectFiles(child))
  }
  return list
}

function renderFormattedText(text = '') {
  const segments = String(text).split(/(```[\s\S]*?```)/g)
  return segments.map((seg, idx) => {
    if (seg.startsWith('```') && seg.endsWith('```')) {
      const inner = seg.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, '')
      return (
        <pre
          key={idx}
          className="my-1.5 p-2 rounded-[var(--radius-xs)] border border-line-subtle bg-input text-[11px] font-mono text-ink overflow-x-auto whitespace-pre-wrap break-words"
        >
          {inner.trim()}
        </pre>
      )
    }
    if (!seg) return null
    return (
      <div key={idx} className="whitespace-pre-wrap break-words leading-relaxed">
        {seg}
      </div>
    )
  })
}

export default function AiChatDrawer({
  currentProject,
  aiSettingsVersion,
  onClose,
  onRefreshProjects,
  onSelectFile,
  onNotify,
}) {
  const feedEndRef = useRef(null)
  const composerRef = useRef(null)

  const [aiSettings, setAiSettings] = useState(null)
  const [model, setModel] = useState('gemini-3.8-flash')
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [agentMode, setAgentMode] = useState(() => {
    try {
      return localStorage.getItem('fstudio:ai-agent-mode:v1') === '1'
    } catch {
      return false
    }
  })
  const [lowTokenMode, setLowTokenMode] = useState(true)
  const [lastUsage, setLastUsage] = useState(null)
  const [sessionTokens, setSessionTokens] = useState(0)

  useEffect(() => {
    try {
      localStorage.setItem('fstudio:ai-agent-mode:v1', agentMode ? '1' : '0')
    } catch {
      // Ignore
    }
  }, [agentMode])

  // Persistent SQLite sessions per project
  const [sessions, setSessions] = useState([])
  const [activeSessionId, setActiveSessionId] = useState('')
  const [messages, setMessages] = useState([])
  const [loadingSession, setLoadingSession] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  // API key quick bar
  const [keyBarOpen, setKeyBarOpen] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [savingKey, setSavingKey] = useState(false)

  // Composer state
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [copiedMsgId, setCopiedMsgId] = useState(null)
  const [dropActive, setDropActive] = useState(false)

  const allFiles = useMemo(() => collectProjectFiles(currentProject), [currentProject])
  const attachableFiles = useMemo(
    () =>
      allFiles.filter((f) => ['text', 'subtitle', 'image', 'video'].includes(f.kind)),
    [allFiles]
  )

  const loadSettings = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshingModels(true)
    try {
      const qs = forceRefresh ? '?refresh_models=true' : ''
      const res = await fetch(`${API_URL}/api/ai/settings${qs}`)
      if (!res.ok) return
      const data = await res.json()
      setAiSettings(data)
      const list = data.models || []
      setModel((prev) => {
        if (list.length > 0 && !list.some((m) => m.id === prev)) {
          return data.default_model || list[0].id
        }
        return prev || data.default_model || 'gemini-3.8-flash'
      })
    } catch {
      // Ignore
    } finally {
      if (forceRefresh) setRefreshingModels(false)
    }
  }, [])

  const loadSessionDetail = useCallback(async (sessionId) => {
    if (!sessionId) {
      setMessages([])
      return
    }
    setLoadingSession(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/ai/sessions/${encodeURIComponent(sessionId)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not load chat session')
      setActiveSessionId(sessionId)
      setMessages(data.messages || [])
      if (data.session?.model) setModel(data.session.model)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoadingSession(false)
    }
  }, [])

  const loadSessions = useCallback(
    async (selectLatest = false) => {
      if (!currentProject?.path) return
      try {
        const res = await fetch(
          `${API_URL}/api/ai/sessions?project_path=${encodeURIComponent(currentProject.path)}`
        )
        if (!res.ok) return
        const data = await res.json()
        const list = data.sessions || []
        setSessions(list)
        if (selectLatest) {
          if (list.length > 0) {
            await loadSessionDetail(list[0].id)
          } else {
            setActiveSessionId('')
            setMessages([])
          }
        }
      } catch {
        // Ignore
      }
    },
    [currentProject?.path, loadSessionDetail]
  )

  useEffect(() => {
    loadSettings()
  }, [loadSettings, aiSettingsVersion])

  useEffect(() => {
    setAttachments([])
    setError('')
    setHistoryOpen(false)
    setActiveSessionId('')
    setMessages([])
    setLastUsage(null)
    setSessionTokens(0)
    // Load saved chats into History drawer without auto-reopening a heavy old thread on refresh
    loadSessions(false)
  }, [currentProject?.path, loadSessions])

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, sending])

  const handleSaveApiKey = async (e) => {
    e.preventDefault()
    setSavingKey(true)
    setError('')
    try {
      const res = await fetch(`${API_URL}/api/ai/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gemini_api_key: keyInput.trim(), default_model: model }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Could not save Gemini API key')
      setAiSettings(data)
      if (data.default_model) setModel(data.default_model)
      setKeyInput('')
      setKeyBarOpen(false)
      if (onNotify) {
        onNotify(data.has_gemini_key ? 'Gemini API key saved' : 'Gemini API key cleared', 'success')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSavingKey(false)
    }
  }

  const handleNewChat = () => {
    setActiveSessionId('')
    setMessages([])
    setAttachments([])
    setHistoryOpen(false)
    setLastUsage(null)
    setSessionTokens(0)
    setError('')
    composerRef.current?.focus()
  }

  const handleDeleteSession = async (e, sid) => {
    e.stopPropagation()
    try {
      const res = await fetch(`${API_URL}/api/ai/sessions/${encodeURIComponent(sid)}`, {
        method: 'DELETE',
      })
      if (!res.ok) return
      const next = sessions.filter((s) => s.id !== sid)
      setSessions(next)
      if (activeSessionId === sid) {
        if (next.length > 0) {
          await loadSessionDetail(next[0].id)
        } else {
          setActiveSessionId('')
          setMessages([])
        }
      }
    } catch {
      // Ignore
    }
  }

  const addAttachment = (filePath) => {
    if (!filePath) return
    setAttachments((prev) => (prev.includes(filePath) ? prev : [...prev.slice(0, 3), filePath]))
  }

  const removeAttachment = (filePath) => {
    setAttachments((prev) => prev.filter((p) => p !== filePath))
  }

  const handleSend = async (overrideText = null) => {
    const text = (overrideText !== null ? overrideText : input).trim()
    if (!text || sending || !currentProject?.path) return
    if (!aiSettings?.has_gemini_key) {
      setKeyBarOpen(true)
      setError('Add your Gemini API key first to start chatting.')
      return
    }

    const usedAttachments = [...attachments]
    const optimisticId = `tmp-${Date.now()}`
    setMessages((prev) => [
      ...prev,
      {
        id: optimisticId,
        role: 'user',
        content: text,
        attachments: usedAttachments,
        tool_actions: [],
      },
    ])
    setInput('')
    setAttachments([])
    setSending(true)
    setError('')

    try {
      const res = await fetch(`${API_URL}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_path: currentProject.path,
          session_id: activeSessionId,
          message: text,
          model,
          agent_mode: agentMode,
          low_token_mode: lowTokenMode,
          attachments: usedAttachments,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Gemini request failed')

      setActiveSessionId(data.session?.id || activeSessionId)
      if (data.session?.model && data.session.model !== model) {
        setModel(data.session.model)
        loadSettings(false)
      }
      if (data.usage?.total_tokens) {
        setLastUsage(data.usage)
        setSessionTokens((prev) => prev + Number(data.usage.total_tokens || 0))
      }
      const assistantWithUsage = {
        ...data.assistant_message,
        usage: data.usage || null,
      }
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticId),
        data.user_message,
        assistantWithUsage,
      ])
      await loadSessions(false)

      if (data.project_mutated && onRefreshProjects) {
        await onRefreshProjects()
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId))
      setInput(text)
      setAttachments(usedAttachments)
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  const handleOpenActionPath = (action) => {
    if (!action?.path || !onSelectFile) return
    const existing = allFiles.find((f) => f.path === action.path)
    if (existing) {
      onSelectFile(existing)
      return
    }
    const name = action.path.split('/').pop() || action.path
    onSelectFile({
      name,
      path: action.path,
      type: 'file',
      kind: action.kind || 'text',
      size: 0,
    })
  }

  const handleCopyReply = async (msg) => {
    try {
      await navigator.clipboard.writeText(msg.content || '')
      setCopiedMsgId(msg.id)
      window.setTimeout(() => setCopiedMsgId(null), 1500)
    } catch {
      // Ignore clipboard failure
    }
  }

  const handleSaveReplyAsScript = async (msg) => {
    if (!currentProject) return
    const name = window.prompt('Save reply as script inside 01_Scripts_and_Prompts:', 'ai_script.md')
    if (!name || !name.trim()) return
    const trimmed = name.trim()
    const targetPath = `${currentProject.path}/01_Scripts_and_Prompts/${trimmed}`
    try {
      const res = await fetch(`${API_URL}/api/projects/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath, content: msg.content || '' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || 'Failed to save script')
      if (onRefreshProjects) await onRefreshProjects()
      if (onNotify) onNotify(`Saved "${trimmed}"`, 'success')
    } catch (err) {
      if (onNotify) onNotify(err.message, 'error')
    }
  }

  const handleDropFile = (e) => {
    setDropActive(false)
    const raw = e.dataTransfer.getData('application/x-fstudio-file')
    if (!raw) return
    e.preventDefault()
    try {
      const file = JSON.parse(raw)
      if (file?.path && file.type === 'file') {
        addAttachment(file.path)
        composerRef.current?.focus()
      }
    } catch {
      // Ignore
    }
  }

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-fstudio-file')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDropActive(true)
        }
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDropFile}
      className={`h-full flex flex-col min-h-0 min-w-0 bg-surface ${
        dropActive ? 'studio-drop-active' : ''
      }`}
    >
      {/* Compact Header */}
      <div className="shrink-0 px-3 py-2 border-b border-line-subtle bg-panel flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-pink shrink-0" />
          <span className="text-xs font-semibold text-ink truncate">Gemini AI</span>
          <button
            type="button"
            onClick={() => setAgentMode((v) => !v)}
            data-active={agentMode ? 'true' : 'false'}
            aria-pressed={agentMode}
            title="Agent Mode: lets Gemini inspect folders, edit scripts, rename/create folders, analyze media & generate images (turn OFF for lowest token chat)"
            className="studio-toggle-pill px-1.5 py-0.5 text-[10px] shrink-0"
          >
            <Wrench className="w-2.5 h-2.5" />
            <span>Agent</span>
          </button>
          <button
            type="button"
            onClick={() => setLowTokenMode((v) => !v)}
            data-active={lowTokenMode ? 'true' : 'false'}
            aria-pressed={lowTokenMode}
            title="Eco Mode: saves ~75% tokens (compact tree, 6-turn window, concise replies, disables extra thinking tokens)"
            className="studio-toggle-pill px-1.5 py-0.5 text-[10px] shrink-0"
          >
            <span>Eco</span>
          </button>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <IconButton
            variant="ghost"
            size="xs"
            active={historyOpen}
            onClick={() => setHistoryOpen((o) => !o)}
            title={`Saved chats (${sessions.length})`}
          >
            <History className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton variant="ghost" size="xs" onClick={handleNewChat} title="New chat">
            <Plus className="w-3.5 h-3.5" />
          </IconButton>

          <IconButton
            variant="ghost"
            size="xs"
            active={keyBarOpen}
            onClick={() => setKeyBarOpen((o) => !o)}
            title={
              aiSettings?.has_gemini_key
                ? `Gemini API Key configured (${aiSettings.gemini_key_masked})`
                : 'Configure Gemini API Key'
            }
          >
            <KeyRound
              className={`w-3.5 h-3.5 ${aiSettings?.has_gemini_key ? 'text-accent' : 'text-warning'}`}
            />
          </IconButton>

          <IconButton variant="ghost" size="xs" onClick={onClose} title="Close AI Chat panel">
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      </div>

      {/* Model Selector Sub-strip */}
      <div className="shrink-0 px-3 py-1.5 border-b border-line-subtle bg-surface flex items-center justify-between gap-1.5">
        <Select
          size="xs"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className="flex-1 min-w-0"
          title="Live Gemini model (auto-fetched from your API key)"
        >
          {(aiSettings?.models || [
            { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Latest & Fast)' },
            { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast & Multimodal)' },
            { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Deep Reasoning)' },
          ]).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>

        <IconButton
          variant="ghost"
          size="xs"
          onClick={() => loadSettings(true)}
          disabled={refreshingModels}
          title="Refresh live available Gemini models from Google API"
        >
          <RefreshCw className={`w-3 h-3 ${refreshingModels ? 'animate-spin' : ''}`} />
        </IconButton>

        <Badge tone={agentMode ? 'accent' : 'neutral'} size="xxs" className="shrink-0">
          {agentMode ? 'Sandbox' : 'Chat'}
        </Badge>
      </div>

      {/* Collapsible Saved Chat History List */}
      {historyOpen && (
        <div className="shrink-0 border-b border-line-subtle bg-panel p-2 space-y-1 max-h-44 studio-scroll studio-animate-deck">
          <div className="flex items-center justify-between px-1 text-[10px] text-ink-muted">
            <span>Saved Chats ({sessions.length})</span>
            <button
              type="button"
              onClick={handleNewChat}
              className="text-accent hover:underline cursor-pointer"
            >
              + New
            </button>
          </div>
          {sessions.length === 0 ? (
            <p className="text-[11px] text-ink-muted px-1 py-2 text-center">
              No saved chats for this project yet.
            </p>
          ) : (
            sessions.map((s) => {
              const active = s.id === activeSessionId
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    loadSessionDetail(s.id)
                    setHistoryOpen(false)
                  }}
                  className={`group px-2 py-1.5 rounded-[var(--radius-xs)] flex items-center justify-between gap-1.5 cursor-pointer text-[11px] transition-colors ${
                    active
                      ? 'studio-nav-item-active text-ink'
                      : 'text-ink-2 hover:bg-hover hover:text-ink'
                  }`}
                >
                  <span className="truncate flex-1">{s.title}</span>
                  <span className="text-[9px] font-mono text-ink-muted shrink-0">
                    {s.message_count}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteSession(e, s.id)}
                    title="Delete chat"
                    className="opacity-0 group-hover:opacity-100 text-ink-muted hover:text-danger cursor-pointer transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Inline Gemini API Key Setup Bar */}
      {(keyBarOpen || (aiSettings && !aiSettings.has_gemini_key)) && (
        <form
          onSubmit={handleSaveApiKey}
          className="shrink-0 border-b border-line-subtle bg-panel p-2.5 space-y-1.5 studio-animate-deck"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-ink">
              Gemini API Key{' '}
              {aiSettings?.has_gemini_key && (
                <span className="font-mono text-[10px] text-accent">
                  ({aiSettings.gemini_key_masked})
                </span>
              )}
            </span>
            {aiSettings?.has_gemini_key && (
              <IconButton variant="ghost" size="xs" onClick={() => setKeyBarOpen(false)}>
                <X className="w-3 h-3" />
              </IconButton>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              size="xs"
              mono
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="Paste AIza... key (saved in local studio.db)"
              className="flex-1 min-w-0"
            />
            <Button type="submit" variant="primary" size="xs" loading={savingKey}>
              Save
            </Button>
          </div>
        </form>
      )}

      {/* Messages Feed */}
      <div className="flex-1 min-h-0 studio-scroll px-3 py-3 space-y-3">
        {loadingSession ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin text-accent" />
            <span>Loading chat history...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="py-4 space-y-3">
            <div className="rounded-[var(--radius-sm)] border border-line-subtle bg-panel p-3 space-y-1.5">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-accent shrink-0" />
                <p className="text-xs font-semibold text-ink">
                  {currentProject?.name} · AI Agent Ready
                </p>
              </div>
              <p className="text-[11px] text-ink-2 leading-relaxed">
                Ask Gemini to analyze folders, polish scripts, rename/create folders, inspect videos
                &amp; images, or generate new thumbnails directly into your project. Drop any media
                card here to attach it.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={sending}
                  onClick={() => {
                    setAgentMode(true)
                    setInput(item.text)
                    composerRef.current?.focus()
                  }}
                  title="Click to fill prompt into composer (press Enter to send)"
                  className="text-left px-2.5 py-2 rounded-[var(--radius-xs)] border border-line-subtle bg-panel hover:bg-hover hover:border-line text-[11px] text-ink-2 hover:text-ink cursor-pointer transition-colors"
                >
                  <span className="font-medium text-ink block">{item.label}</span>
                  <span className="text-[10px] text-ink-muted line-clamp-1">{item.text}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user'
            return (
              <div
                key={msg.id}
                className={`flex flex-col gap-1 ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[94%] rounded-[var(--radius-sm)] border px-3 py-2 text-xs space-y-2 ${
                    isUser
                      ? 'studio-badge-accent text-ink'
                      : 'border-line-subtle bg-panel text-ink'
                  }`}
                >
                  {/* Attached file chips on user message */}
                  {isUser && msg.attachments?.length > 0 && (
                    <div className="flex flex-wrap gap-1 pb-1 border-b border-line-subtle">
                      {msg.attachments.map((att) => (
                        <span
                          key={att}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-surface border border-line-subtle text-[10px] font-mono text-ink-2 max-w-full"
                        >
                          <Paperclip className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{att.split('/').pop()}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Agent Tool Action Badges + Inline Generated Images */}
                  {!isUser && msg.tool_actions?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pb-1.5 border-b border-line-subtle">
                      {msg.tool_actions.map((act, idx) => (
                        <ToolActionBadge
                          key={`${msg.id}-act-${idx}`}
                          action={act}
                          onOpenPath={handleOpenActionPath}
                        />
                      ))}
                    </div>
                  )}

                  {/* Message Content */}
                  <div className="text-[12px] text-ink space-y-1">
                    {renderFormattedText(msg.content)}
                  </div>

                  {/* Quick Copy / Save Script + Exact Turn Token Badge */}
                  {!isUser && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-line-subtle">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopyReply(msg)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] text-ink-muted hover:text-ink hover:bg-hover cursor-pointer transition-colors"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check className="w-2.5 h-2.5 text-accent" />
                          ) : (
                            <Copy className="w-2.5 h-2.5" />
                          )}
                          <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveReplyAsScript(msg)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] text-ink-muted hover:text-ink hover:bg-hover cursor-pointer transition-colors"
                        >
                          <FilePlus className="w-2.5 h-2.5" />
                          <span>Save Script</span>
                        </button>
                      </div>

                      {msg.usage?.total_tokens > 0 && (
                        <span
                          className="text-[10px] font-mono text-ink-muted shrink-0"
                          title={`Input: ${msg.usage.prompt_tokens} · Output: ${msg.usage.output_tokens} · Calls: ${msg.usage.api_calls}`}
                        >
                          {msg.usage.total_tokens} tok
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-[var(--radius-sm)] border border-line-subtle bg-panel text-xs text-ink-2">
            <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
            <span>Gemini is replying...</span>
          </div>
        )}

        <div ref={feedEndRef} />
      </div>

      {error && (
        <div className="shrink-0 px-3 pb-2">
          <Alert tone="error" compact>
            {error}
          </Alert>
        </div>
      )}

      {/* Composer Footer */}
      <div className="shrink-0 border-t border-line-subtle bg-panel p-2.5 space-y-2">
        {/* Attached Files Bar */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {attachments.map((att) => {
              const found = allFiles.find((f) => f.path === att)
              return (
                <span
                  key={att}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border studio-badge-info text-[10px] max-w-full"
                >
                  <MediaKindIcon kind={found?.kind || 'text'} className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate max-w-[140px]">{att.split('/').pop()}</span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(att)}
                    className="hover:text-danger cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              )
            })}
          </div>
        )}

        <div className="flex items-end gap-1.5">
          <Textarea
            ref={composerRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSend()
              }
            }}
            placeholder={
              dropActive
                ? 'Drop file here to attach...'
                : 'Ask Gemini anything, edit scripts, or generate images... (Enter to send)'
            }
            className="flex-1 min-w-0 min-h-[54px] max-h-32 resize-none text-xs"
          />

          <Button
            variant="primary"
            size="md"
            icon={Send}
            loading={sending}
            disabled={sending || !input.trim()}
            onClick={() => handleSend()}
            title="Send message (Enter)"
            className="shrink-0 h-9"
          />
        </div>

        {/* Bottom Mini Toolbar: Attach Project File */}
        <div className="flex items-center justify-between gap-2">
          {attachableFiles.length > 0 ? (
            <Select
              size="xs"
              value=""
              onChange={(e) => addAttachment(e.target.value)}
              className="max-w-[190px]"
              title="Attach a project script, image, or video to your message"
            >
              <option value="">+ Attach script / image / video...</option>
              {attachableFiles.map((f) => (
                <option key={f.path} value={f.path}>
                  [{f.kind.toUpperCase()}] {f.name}
                </option>
              ))}
            </Select>
          ) : (
            <span className="text-[10px] text-ink-muted">Drop any file here to attach</span>
          )}

          <span
            className="text-[10px] font-mono text-ink-muted shrink-0"
            title={
              lastUsage
                ? `Last turn: ${lastUsage.prompt_tokens} in + ${lastUsage.output_tokens} out (+${lastUsage.thought_tokens || 0} thought) across ${lastUsage.api_calls} call(s)`
                : 'Chat history is saved in studio.db'
            }
          >
            {sessionTokens > 0
              ? `${sessionTokens >= 1000 ? `${(sessionTokens / 1000).toFixed(1)}k` : sessionTokens} tok`
              : sessions.length > 0
              ? `${sessions.length} saved`
              : 'Saved in DB'}
          </span>
        </div>
      </div>
    </div>
  )
}
