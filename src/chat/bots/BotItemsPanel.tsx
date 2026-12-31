import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  GitFork,
  Link2,
  ListTodo,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  Star,
  Workflow,
  XCircle,
} from 'lucide-react'
import type { AutomationMeta } from '../../api/automationContracts'
import { environmentView, subscribeEnvironmentView } from '../../api/environmentView'
import { isRemoteWebSession } from '../../api/remoteBridge'
import { api } from '../../api/tauri'
import type {
  BotItem,
  BotItemDetail,
  BotItemEvent,
  BotItemLink,
  BotItemStatus,
} from '../../api/botContracts'
import { Button, IconButton } from '../../components/Button'
import { pushEscapeHandler } from '../../components/escapeStack'
import { Input, SearchInput, Select, TextArea } from '../../settings/public/controls'
import { notifyError } from '../../components/appNoticeStore'
import type { Lang } from '../../components/i18n'
import { copyToClipboard } from '../../utils/clipboard'
import { chatApi } from '../api'
import { useTauriEvent } from '../hooks/useTauriEvent'
import { useScheduledTasks } from '../scheduledTasks/useScheduledTasks'
import { BotAvatar } from './BotAvatar'
import { SmoothCollapse } from './SmoothCollapse'
import { botErrorMessage, findBotById, markBotActivitySeen, refreshBotsSnapshot, useBotsSnapshot } from './botsStore'

type ItemGroupId = 'needs_you' | 'working' | 'waiting' | 'planned' | 'closed'

const GROUP_ORDER: readonly ItemGroupId[] = ['needs_you', 'working', 'waiting', 'planned', 'closed']
const GROUP_INITIAL_VISIBLE = 5
const AUTOMATIONS_INITIAL_VISIBLE = 5

const OWNER_STATUS_OPTIONS: Array<{ value: BotItemStatus; labelZh: string; labelEn: string }> = [
  { value: 'planned', labelZh: '计划中', labelEn: 'Planned' },
  { value: 'working', labelZh: '进行中', labelEn: 'Working' },
  { value: 'waiting', labelZh: '等待中', labelEn: 'Waiting' },
  { value: 'done', labelZh: '已完成', labelEn: 'Done' },
  { value: 'canceled', labelZh: '已取消', labelEn: 'Canceled' },
]

function statusLabel(status: string | undefined, zh: boolean): string {
  switch (status) {
    case 'needs_you':
      return zh ? '待你拍板' : 'Needs you'
    case 'working':
      return zh ? '进行中' : 'Working'
    case 'waiting':
      return zh ? '等待中' : 'Waiting'
    case 'done':
      return zh ? '已完成' : 'Done'
    case 'canceled':
      return zh ? '已取消' : 'Canceled'
    case 'planned':
    default:
      return zh ? '计划中' : 'Planned'
  }
}

function groupTitle(group: ItemGroupId, zh: boolean): string {
  switch (group) {
    case 'needs_you':
      return zh ? '待你拍板' : 'Needs you'
    case 'working':
      return zh ? '进行中' : 'Working'
    case 'waiting':
      return zh ? '等待中' : 'Waiting'
    case 'planned':
      return zh ? '计划中' : 'Planned'
    case 'closed':
      return zh ? '已完结' : 'Closed'
  }
}

function itemGroupOf(status: BotItemStatus): ItemGroupId {
  if (status === 'done' || status === 'canceled') return 'closed'
  if (status === 'needs_you' || status === 'working' || status === 'waiting') return status
  return 'planned'
}

/** 14x14 语义化事项状态几何图标 */
function ItemStatusGlyph({ status, className = '' }: { status: BotItemStatus; className?: string }) {
  switch (status) {
    case 'working':
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-info ${className}`.trim()}
        >
          <circle cx="7" cy="7" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.35" />
          <path d="M7 3.2A3.8 3.8 0 0 1 7 10.8Z" fill="currentColor" />
        </svg>
      )
    case 'waiting':
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-pending ${className}`.trim()}
        >
          <circle cx="7" cy="7" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M7 4.4v2.7l1.85 1.15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'needs_you':
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-warning ${className}`.trim()}
        >
          <circle cx="7" cy="7" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.35" />
          <circle cx="7" cy="7" r="2.6" fill="currentColor" />
        </svg>
      )
    case 'done':
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-success ${className}`.trim()}
        >
          <circle cx="7" cy="7" r="5.8" fill="currentColor" />
          <path
            d="M4.6 7.15l1.55 1.55 3.3-3.4"
            fill="none"
            className="stroke-blob-eye"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'canceled':
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-neutral-400 dark:text-neutral-500 ${className}`.trim()}
        >
          <circle cx="7" cy="7" r="5.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M4.8 4.8l4.4 4.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'planned':
    default:
      return (
        <svg
          viewBox="0 0 14 14"
          width={14}
          height={14}
          aria-hidden="true"
          className={`shrink-0 text-neutral-400 dark:text-neutral-500 ${className}`.trim()}
        >
          <circle
            cx="7"
            cy="7"
            r="5.3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeDasharray="2.3 2.1"
          />
        </svg>
      )
  }
}

function EventTimelineNode({ ev }: { ev: BotItemEvent }) {
  const data = ev.data ?? {}
  const dotBase =
    'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--theme-surface-soft)_88%,transparent)] backdrop-blur-[2px]'
  if (ev.kind === 'made') {
    return (
      <span className={`${dotBase} text-info`}>
        <Plus size={11} strokeWidth={2.3} />
      </span>
    )
  }
  if (ev.kind === 'status') {
    const to = typeof data.to === 'string' ? data.to : ''
    if (to === 'done') {
      return (
        <span className={`${dotBase} text-success`}>
          <CheckCircle2 size={11} strokeWidth={2.2} />
        </span>
      )
    }
    if (to === 'canceled') {
      return (
        <span className={`${dotBase} text-neutral-400`}>
          <XCircle size={11} strokeWidth={2} />
        </span>
      )
    }
    return (
      <span className={`${dotBase} text-info`}>
        <ArrowRight size={11} strokeWidth={2.2} />
      </span>
    )
  }
  if (ev.kind === 'commented') {
    const isDecision = Array.isArray(data.resolvedLines) || Boolean(data.answers)
    return (
      <span
        className={`${dotBase} ${
          isDecision
            ? 'text-warning'
            : 'text-[var(--text-muted)]'
        }`}
      >
        <MessageSquare size={10.5} strokeWidth={2.1} />
      </span>
    )
  }
  if (ev.kind === 'linked') {
    return (
      <span className={`${dotBase} text-pending`}>
        <Link2 size={10.5} strokeWidth={2.1} />
      </span>
    )
  }
  if (ev.kind === 'wait_ended') {
    return (
      <span className={`${dotBase} text-success`}>
        <Clock size={10.5} strokeWidth={2.1} />
      </span>
    )
  }
  return (
    <span className={`${dotBase} text-[var(--text-muted)]`}>
      <Pencil size={10} strokeWidth={2} />
    </span>
  )
}

function resolveFileLinkPath(rawRef: string, homePath?: string): string {
  const trimmed = rawRef.trim()
  if (!trimmed || !homePath) return trimmed
  if (trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return trimmed
  }
  const sep = homePath.includes('\\') ? '\\' : '/'
  return `${homePath.replace(/[\\/]+$/, '')}${sep}${trimmed.replace(/^\.[\\/]+/, '')}`
}

function formatEventTimestamp(epochSecs: number): string {
  const dt = new Date(epochSecs * 1000)
  const month = String(dt.getMonth() + 1).padStart(2, '0')
  const day = String(dt.getDate()).padStart(2, '0')
  const hh = String(dt.getHours()).padStart(2, '0')
  const mm = String(dt.getMinutes()).padStart(2, '0')
  return `${month}/${day} ${hh}:${mm}`
}

function formatRelativeAge(epochSecs: number, zh: boolean): string {
  if (!Number.isFinite(epochSecs) || epochSecs <= 0) return ''
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - epochSecs)
  if (diffSec < 60) return zh ? '刚刚' : 'now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`
  const days = Math.floor(diffSec / 86400)
  if (days < 30) return `${days}d`
  const dt = new Date(epochSecs * 1000)
  return `${dt.getMonth() + 1}/${dt.getDate()}`
}

function formatItemEvent(ev: BotItemEvent, zh: boolean): string {
  const data = ev.data ?? {}
  const actorKind = typeof ev.actor?.kind === 'string' ? ev.actor.kind : ''
  const actorName =
    actorKind === 'owner'
      ? zh
        ? '你'
        : 'You'
      : typeof ev.actor?.name === 'string'
        ? ev.actor.name
        : 'Bot'

  switch (ev.kind) {
    case 'made': {
      const st = typeof data.status === 'string' ? statusLabel(data.status, zh) : ''
      return zh
        ? `${actorName}创建事项${st ? ` · ${st}` : ''}`
        : `${actorName} created item${st ? ` · ${st}` : ''}`
    }
    case 'status': {
      const to = typeof data.to === 'string' ? statusLabel(data.to, zh) : ''
      const note = typeof data.closeNote === 'string' && data.closeNote ? ` · ${data.closeNote}` : ''
      return zh ? `状态变更为「${to}」${note}` : `Status -> ${to}${note}`
    }
    case 'edited':
      return zh ? `${actorName}更新了事项说明` : `${actorName} updated item details`
    case 'commented': {
      if (Array.isArray(data.resolvedLines) && data.resolvedLines.length > 0) {
        const joined = data.resolvedLines.map(String).join('；')
        return zh ? `你已完成拍板：${joined}` : `You answered: ${joined}`
      }
      if (data.answers && typeof data.answers === 'object') {
        const note = typeof data.note === 'string' && data.note ? ` · ${data.note}` : ''
        return zh ? `你已完成拍板${note}` : `You answered${note}`
      }
      const body = typeof data.body === 'string' ? data.body : ''
      return zh ? `${actorName}备注：${body}` : `${actorName}: ${body}`
    }
    case 'linked': {
      const removed = Boolean(data.removed)
      const ref = typeof data.label === 'string' && data.label ? data.label : String(data.ref ?? '')
      return removed
        ? zh
          ? `移除了关联 ${ref}`
          : `Unlinked ${ref}`
        : zh
          ? `关联了 ${ref}`
          : `Linked ${ref}`
    }
    case 'wait_ended': {
      const summary = typeof data.summary === 'string' ? data.summary : ''
      return summary || (zh ? '等待条件已触发' : 'Wait condition triggered')
    }
    default:
      return ev.kind
  }
}

function normalizeDisplayNewlines(text: string): string {
  if (!text || text.includes('\n') || !text.includes('\\n')) return text
  return text.replace(/(?:\\r)?\\n/g, '\n')
}

function makeStableRequestId(uid: string, version: number): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return `ny_${uid}_v${version}_${rand}`
}

function needsYouPreviewLine(item: BotItem): string {
  const firstAsk = item.question?.asks?.[0]?.question?.trim()
  if (firstAsk) return firstAsk
  const comment = normalizeDisplayNewlines(item.question?.comment ?? '').trim()
  if (comment) return comment.split('\n')[0] ?? comment
  return ''
}

function ItemLinksRow({
  links,
  homePath,
  onOpenConversation,
}: {
  links: BotItemLink[]
  homePath?: string
  onOpenConversation?: (id: string) => void
}) {
  const env = useSyncExternalStore(subscribeEnvironmentView, environmentView, environmentView)
  if (links.length === 0) return null
  const canOpenLocalPath = env.primaryLocal && !isRemoteWebSession()
  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link, idx) => {
        const icon = link.kind === 'delegation' ? (
          <GitFork size={11} className="shrink-0 text-info" />
        ) : link.kind === 'schedule' ? (
          <Clock size={11} className="shrink-0 text-pending" />
        ) : link.kind === 'automation' ? (
          <Workflow size={11} className="shrink-0 text-warning" />
        ) : link.kind === 'file' ? (
          <FileText size={11} className="shrink-0 text-success" />
        ) : (
          <ExternalLink size={11} className="shrink-0 text-[var(--text-muted)]" />
        )
        const label = link.label || link.ref
        if (link.kind === 'file' && !canOpenLocalPath) {
          return (
            <span
              key={`${link.kind}-${link.ref}-${idx}`}
              title={resolveFileLinkPath(link.ref, homePath)}
              className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--text)_5.5%,transparent)] px-2 py-0.5 text-[11.5px] text-[var(--text-muted)]"
            >
              {icon}
              <span className="truncate">{label}</span>
            </span>
          )
        }
        return (
          <button
            key={`${link.kind}-${link.ref}-${idx}`}
            type="button"
            onClick={() => {
              if (link.kind === 'delegation') {
                onOpenConversation?.(link.targetConversationId || link.ref)
              } else if (link.kind === 'schedule') {
                window.location.hash = `#chat/schedules/${encodeURIComponent(link.ref)}`
              } else if (link.kind === 'automation') {
                window.location.hash = `#chat/automations/${encodeURIComponent(link.ref)}`
              } else if (link.kind === 'file') {
                const targetPath = resolveFileLinkPath(link.ref, homePath)
                void api.openLocalFile(targetPath).catch((err) => notifyError(botErrorMessage(err)))
              } else if (link.kind === 'url') {
                if (/^https?:\/\//i.test(link.ref.trim())) {
                  window.open(link.ref.trim(), '_blank', 'noopener,noreferrer')
                }
              }
            }}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--text)_5.5%,transparent)] px-2 py-0.5 text-[11.5px] text-[var(--text)] transition-colors duration-[var(--kv-dur-fast)] hover:bg-[color-mix(in_srgb,var(--text)_9%,transparent)]"
          >
            {icon}
            <span className="truncate">{label}</span>
          </button>
        )
      })}
    </div>
  )
}

function NeedsYouDecisionSection({
  botId,
  item,
  zh,
  onResolved,
  onConflict,
  onCancelItem,
}: {
  botId: string
  item: BotItem
  zh: boolean
  onResolved: (updated: BotItem) => void
  onConflict: () => void
  onCancelItem: (item: BotItem) => void
}) {
  const asks = useMemo(() => item.question?.asks ?? [], [item.question?.asks])
  const [selectedByAsk, setSelectedByAsk] = useState<Record<string, string[]>>(() => {
    const init: Record<string, string[]> = {}
    for (const ask of asks) {
      init[ask.id] = []
    }
    return init
  })
  const [customByAsk, setCustomByAsk] = useState<Record<string, string>>({})
  const [customOpenByAsk, setCustomOpenByAsk] = useState<Record<string, boolean>>({})
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [requestId] = useState(() => makeStableRequestId(item.uid, item.version))

  const commentText = useMemo(
    () => normalizeDisplayNewlines(item.question?.comment ?? ''),
    [item.question?.comment],
  )

  const toggleChoice = (askId: string, option: string, multi?: boolean) => {
    setSelectedByAsk((prev) => {
      const current = prev[askId] ?? []
      if (multi) {
        const next = current.includes(option)
          ? current.filter((x) => x !== option)
          : [...current, option]
        return { ...prev, [askId]: next }
      }
      return { ...prev, [askId]: current.includes(option) ? [] : [option] }
    })
  }

  const effectiveAnswers = useMemo(() => {
    const out: Record<string, string | string[]> = {}
    for (const ask of asks) {
      const customText = (customByAsk[ask.id] ?? '').trim()
      if (ask.options.length === 0) {
        if (customText) out[ask.id] = customText
        continue
      }
      const chosen = [...(selectedByAsk[ask.id] ?? [])]
      if (customOpenByAsk[ask.id] && customText) {
        if (ask.multi) chosen.push(customText)
        else {
          out[ask.id] = customText
          continue
        }
      }
      if (chosen.length > 0) {
        out[ask.id] = ask.multi ? chosen : chosen[0]
      }
    }
    return out
  }, [asks, customByAsk, customOpenByAsk, selectedByAsk])

  const canSubmit = useMemo(() => {
    if (note.trim().length > 0) return true
    return Object.keys(effectiveAnswers).length > 0
  }, [effectiveAnswers, note])

  const handleSubmit = async () => {
    if (submitting || !canSubmit) return
    setSubmitting(true)
    try {
      const updated = await api.botsAnswerNeedsYou(
        botId,
        item.number,
        item.version,
        effectiveAnswers,
        note.trim() || null,
        requestId,
      )
      onResolved(updated)
      await refreshBotsSnapshot()
    } catch (err) {
      const message = botErrorMessage(err)
      notifyError(message)
      if (message.startsWith('conflict:')) onConflict()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="kv-bot-card-in rounded-xl border border-warning-border bg-warning-soft px-3 py-2.5"
      onKeyDown={(e) => {
        if (submitting || asks.length !== 1) return
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA') return
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const digit = Number(e.key)
        const onlyAsk = asks[0]
        if (Number.isInteger(digit) && digit >= 1 && digit <= onlyAsk.options.length) {
          e.preventDefault()
          const picked = onlyAsk.options[digit - 1]
          if (!onlyAsk.multi) {
            setCustomOpenByAsk((prev) => ({ ...prev, [onlyAsk.id]: false }))
          }
          toggleChoice(onlyAsk.id, picked, onlyAsk.multi)
        }
      }}
    >
      <div className="flex items-center gap-1.5 text-[12px] font-semibold text-warning">
        <AlertCircle size={13.5} className="shrink-0" aria-hidden="true" />
        <span>{zh ? '等待你拍板' : 'Needs your decision'}</span>
      </div>

      {commentText && (
        <p className="mt-1.5 select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[12.5px] leading-relaxed text-[var(--text)]">
          {commentText}
        </p>
      )}

      {asks.length > 0 && (
        <div className="mt-2.5 space-y-2.5">
          {asks.map((ask) => {
            const chosen = selectedByAsk[ask.id] ?? []
            const customActive = Boolean(customOpenByAsk[ask.id])
            return (
              <div key={ask.id} className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <p className="select-text text-[12.5px] font-medium text-[var(--text)]">
                    {ask.question}
                  </p>
                  {ask.multi && ask.options.length > 0 && (
                    <span className="text-[10.5px] text-warning">
                      {zh ? '· 可多选' : '· Multi'}
                    </span>
                  )}
                </div>

                {ask.options.length === 0 ? (
                  <Input
                    value={customByAsk[ask.id] ?? ''}
                    onChange={(val) => setCustomByAsk((prev) => ({ ...prev, [ask.id]: val }))}
                    placeholder={zh ? '输入你的答复…' : 'Type your answer…'}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && canSubmit) {
                        e.preventDefault()
                        void handleSubmit()
                      }
                    }}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {ask.options.map((opt, optIdx) => {
                        const active = chosen.includes(opt) && (!customActive || Boolean(ask.multi))
                        const isRecommended = ask.recommended === opt
                        return (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={active}
                            disabled={submitting}
                            onClick={() => {
                              if (!ask.multi) {
                                setCustomOpenByAsk((prev) => ({ ...prev, [ask.id]: false }))
                              }
                              toggleChoice(ask.id, opt, ask.multi)
                            }}
                            className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-[12px] transition-colors duration-[var(--kv-dur-fast)] ${
                              active
                                ? 'border-warning bg-[var(--theme-surface)] font-medium text-foreground'
                                : 'border-transparent bg-[var(--theme-surface)]/85 text-[var(--text)] hover:bg-[var(--theme-surface)]'
                            }`}
                          >
                            {active ? (
                              <Check
                                size={11.5}
                                strokeWidth={2.5}
                                className="shrink-0 text-warning"
                              />
                            ) : optIdx < 9 ? (
                              <span
                                aria-hidden="true"
                                className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]"
                              >
                                {optIdx + 1}
                              </span>
                            ) : null}
                            <span className="min-w-0 break-words">{opt}</span>
                            {isRecommended && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-medium text-warning">
                                <Star size={9.5} className="fill-current" aria-hidden="true" />
                                <span>{zh ? '推荐' : 'Rec'}</span>
                              </span>
                            )}
                          </button>
                        )
                      })}
                      <button
                        type="button"
                        aria-pressed={customActive}
                        disabled={submitting}
                        onClick={() => {
                          setCustomOpenByAsk((prev) => {
                            const nextOpen = !prev[ask.id]
                            if (nextOpen && !ask.multi) {
                              setSelectedByAsk((sel) => ({ ...sel, [ask.id]: [] }))
                            }
                            return { ...prev, [ask.id]: nextOpen }
                          })
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] transition-colors duration-[var(--kv-dur-fast)] ${
                          customActive
                            ? 'border-warning bg-[var(--theme-surface)] font-medium text-foreground'
                            : 'border-dashed border-warning-border bg-[var(--theme-surface)]/45 text-[var(--text-muted)] hover:border-warning/60 hover:bg-[var(--theme-surface)]/80 hover:text-[var(--text)]'
                        }`}
                      >
                        {zh ? '其他…' : 'Other…'}
                      </button>
                    </div>
                    <SmoothCollapse open={customActive}>
                      <div className="pt-1">
                        <Input
                          value={customByAsk[ask.id] ?? ''}
                          onChange={(val) => setCustomByAsk((prev) => ({ ...prev, [ask.id]: val }))}
                          placeholder={zh ? '填写自定义选项…' : 'Custom answer…'}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing && canSubmit) {
                              e.preventDefault()
                              void handleSubmit()
                            }
                          }}
                        />
                      </div>
                    </SmoothCollapse>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-3 space-y-2">
        <Input
          value={note}
          onChange={setNote}
          placeholder={zh ? '补充说明或直接输入指令…' : 'Add a note or custom instruction…'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && canSubmit) {
              e.preventDefault()
              void handleSubmit()
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={submitting}
            onClick={() => onCancelItem(item)}
          >
            <XCircle size={12} />
            <span>{zh ? '取消事项' : 'Cancel'}</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={submitting || !canSubmit}
            onClick={() => void handleSubmit()}
          >
            <CheckCircle2 size={13} />
            <span>
              {submitting
                ? zh
                  ? '正在唤醒…'
                  : 'Waking…'
                : zh
                  ? '提交拍板并唤醒'
                  : 'Answer & Wake Bot'}
            </span>
          </Button>
        </div>
      </div>
    </div>
  )
}

export function BotItemsPanel({
  botId,
  active,
  lang,
  onOpenConversation,
  onOpenSettings,
}: {
  botId: string
  active: boolean
  lang: Lang
  onOpenConversation?: (id: string) => void
  onOpenSettings?: () => void
}) {
  const zh = lang === 'zh'
  const env = useSyncExternalStore(subscribeEnvironmentView, environmentView, environmentView)
  const canOpenLocalPath = env.primaryLocal && !isRemoteWebSession()
  const { bots } = useBotsSnapshot()
  const bot = useMemo(() => findBotById(bots, botId), [bots, botId])
  const scheduledState = useScheduledTasks()

  const [items, setItems] = useState<BotItem[]>([])
  const [loading, setLoading] = useState(false)
  const [includeClosed, setIncludeClosed] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDoneMeans, setNewDoneMeans] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [savingNew, setSavingNew] = useState(false)

  // 分组折叠与单组展开更多状态
  const [collapsedGroups, setCollapsedGroups] = useState<Record<ItemGroupId, boolean>>({
    needs_you: false,
    working: false,
    waiting: false,
    planned: false,
    closed: true,
  })
  const [expandedGroupLimits, setExpandedGroupLimits] = useState<Partial<Record<ItemGroupId, boolean>>>({})

  // 点击事项钻入整栏详情子视图
  const [openItemNumber, setOpenItemNumber] = useState<number | null>(null)
  const [detailCache, setDetailCache] = useState<Record<number, BotItemDetail>>({})
  const [commentDraft, setCommentDraft] = useState('')
  const [sendingComment, setSendingComment] = useState(false)
  const [editingNumber, setEditingNumber] = useState<number | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDoneMeans, setEditDoneMeans] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editCloseNote, setEditCloseNote] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // 请求序号与挂载守卫
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const itemsRequestSeq = useRef(0)
  const auxRequestSeq = useRef(0)
  const detailRequestSeq = useRef(0)

  // 切换 Bot 时统一复位按 Bot 作用域的状态
  useEffect(() => {
    itemsRequestSeq.current += 1
    auxRequestSeq.current += 1
    detailRequestSeq.current += 1
    setItems([])
    setLoading(false)
    setIncludeClosed(false)
    setSearchOpen(false)
    setSearchQuery('')
    setCollapsedGroups({
      needs_you: false,
      working: false,
      waiting: false,
      planned: false,
      closed: true,
    })
    setExpandedGroupLimits({})
    setOpenItemNumber(null)
    setDetailCache({})
    setCommentDraft('')
    setEditingNumber(null)
    setEditTitle('')
    setEditDoneMeans('')
    setEditDescription('')
    setEditCloseNote('')
    setSavingEdit(false)
    setCreating(false)
    setNewTitle('')
    setNewDoneMeans('')
    setNewDescription('')
    setBotTopicIds([])
  }, [botId])

  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)

  const [automationsOpen, setAutomationsOpen] = useState(false)
  const [automationsShowAll, setAutomationsShowAll] = useState(false)
  const [botTopicIds, setBotTopicIds] = useState<string[]>([])
  const [allAutomations, setAllAutomations] = useState<AutomationMeta[]>([])

  const loadBotAuxData = useCallback(async () => {
    if (!botId) return
    const seq = ++auxRequestSeq.current
    try {
      const [conversations, autoList] = await Promise.all([
        chatApi.getBotConversations(botId),
        api.automationList ? api.automationList().catch(() => []) : Promise.resolve([]),
      ])
      if (!mountedRef.current || seq !== auxRequestSeq.current) return
      setBotTopicIds(conversations.map(c => c.id))
      setAllAutomations(Array.isArray(autoList) ? autoList : [])
    } catch {
      // Ignore silent background refresh errors
    }
  }, [botId])

  useEffect(() => {
    if (!active || !botId) return
    void loadBotAuxData()
  }, [active, botId, loadBotAuxData])

  useTauriEvent(
    api.onChatConversationsChanged,
    () => {
      if (active && botId) void loadBotAuxData()
    },
    [active, botId, loadBotAuxData],
  )
  useTauriEvent(
    api.onAutomationChanged,
    () => {
      if (active && botId) void loadBotAuxData()
    },
    [active, botId, loadBotAuxData],
  )
  useTauriEvent(
    api.onAutomationRun,
    (ev) => {
      if (active && botId && (ev.kind === 'run_started' || ev.kind === 'run_finished')) {
        void loadBotAuxData()
      }
    },
    [active, botId, loadBotAuxData],
  )

  useLayoutEffect(() => {
    if (!menuOpen || !moreBtnRef.current) return
    const rect = moreBtnRef.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(rect.right - 184, window.innerWidth - 196))
    const top = Math.min(rect.bottom + 6, window.innerHeight - 240)
    setMenuPos({ left, top })
  }, [menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!moreBtnRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setMenuOpen(false)
      }
    }
    const disposeEscape = pushEscapeHandler(() => {
      setMenuOpen(false)
      return true
    })
    document.addEventListener('pointerdown', onDown)
    return () => {
      disposeEscape()
      document.removeEventListener('pointerdown', onDown)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!searchOpen) return
    const input = searchWrapRef.current?.querySelector('input')
    input?.focus()
  }, [searchOpen])

  useEffect(() => {
    if (openItemNumber === null || editingNumber !== null) return
    return pushEscapeHandler(() => {
      setOpenItemNumber(null)
      return true
    })
  }, [editingNumber, openItemNumber])

  const loadDetail = useCallback(
    async (itemNumber: number) => {
      if (!botId) return
      const seq = ++detailRequestSeq.current
      try {
        const detail = await api.botsGetItemDetail(botId, itemNumber)
        if (!mountedRef.current || seq !== detailRequestSeq.current) return
        setDetailCache((prev) => ({ ...prev, [itemNumber]: detail }))
      } catch (err) {
        if (!mountedRef.current || seq !== detailRequestSeq.current) return
        notifyError(botErrorMessage(err))
      }
    },
    [botId],
  )

  const loadItems = useCallback(async () => {
    if (!botId) return
    const seq = ++itemsRequestSeq.current
    setLoading(true)
    try {
      const list = await api.botsListItems(botId, includeClosed)
      if (!mountedRef.current || seq !== itemsRequestSeq.current) return
      setItems(list)
      if (active && bot?.unseenItemActivity) {
        const maxLoaded = list.reduce((mx, it) => Math.max(mx, it.lastEventId || 0), 0)
        markBotActivitySeen(botId, Math.max(bot.itemsLastEventId || 0, maxLoaded))
      }
    } catch (err) {
      if (!mountedRef.current || seq !== itemsRequestSeq.current) return
      notifyError(botErrorMessage(err))
    } finally {
      if (mountedRef.current && seq === itemsRequestSeq.current) setLoading(false)
    }
  }, [active, bot?.itemsLastEventId, bot?.unseenItemActivity, botId, includeClosed])

  useEffect(() => {
    if (!active || !botId) return
    void loadItems()
    if (openItemNumber !== null) {
      void loadDetail(openItemNumber)
    }
  }, [
    active,
    botId,
    includeClosed,
    bot?.itemsLastEventId,
    bot?.needsYouCount,
    bot?.workingCount,
    bot?.waitingCount,
    openItemNumber,
    loadDetail,
    loadItems,
  ])

  const handleOpenItem = useCallback(
    (itemNumber: number) => {
      setOpenItemNumber(itemNumber)
      setCommentDraft('')
      setEditingNumber(null)
      void loadDetail(itemNumber)
    },
    [loadDetail],
  )

  const handleCloseDetail = useCallback(() => {
    setOpenItemNumber(null)
    setEditingNumber(null)
    setCommentDraft('')
  }, [])

  const handleToggleGroup = (group: ItemGroupId) => {
    if (group === 'closed') {
      const willOpen = collapsedGroups.closed
      setCollapsedGroups((prev) => ({ ...prev, closed: !prev.closed }))
      if (willOpen && !includeClosed) {
        setIncludeClosed(true)
      }
      return
    }
    setCollapsedGroups((prev) => ({ ...prev, [group]: !prev[group] }))
  }

  const handleStartEdit = (item: BotItem) => {
    setEditingNumber(item.number)
    setEditTitle(item.title)
    setEditDoneMeans(item.doneMeans || '')
    setEditDescription(item.description || '')
    setEditCloseNote(item.closeNote || '')
  }

  const handleCancelEdit = () => {
    setEditingNumber(null)
  }

  const handleSaveEdit = async (item: BotItem) => {
    const title = editTitle.trim()
    if (!title || savingEdit) return
    const isClosed = item.status === 'done' || item.status === 'canceled'
    setSavingEdit(true)
    try {
      await api.botsSaveItem(botId, {
        number: item.number,
        title,
        doneMeans: editDoneMeans.trim(),
        description: editDescription.trim(),
        ...(isClosed ? { closeNote: editCloseNote.trim() } : {}),
        expectedVersion: item.version,
      })
      setEditingNumber(null)
      await Promise.all([loadItems(), loadDetail(item.number), refreshBotsSnapshot()])
    } catch (err) {
      const message = botErrorMessage(err)
      notifyError(message)
      if (message.startsWith('conflict:')) {
        await Promise.all([loadItems(), loadDetail(item.number)])
      }
    } finally {
      setSavingEdit(false)
    }
  }

  const handleCreateItem = async () => {
    const title = newTitle.trim()
    if (!title || savingNew) return
    setSavingNew(true)
    try {
      await api.botsSaveItem(botId, {
        title,
        doneMeans: newDoneMeans.trim(),
        description: newDescription.trim(),
        status: 'planned',
      })
      setNewTitle('')
      setNewDoneMeans('')
      setNewDescription('')
      setCreating(false)
      setCollapsedGroups((prev) => ({ ...prev, planned: false }))
      await Promise.all([loadItems(), refreshBotsSnapshot()])
    } catch (err) {
      notifyError(botErrorMessage(err))
    } finally {
      setSavingNew(false)
    }
  }

  const handleStatusChange = async (item: BotItem, nextStatus: BotItemStatus) => {
    if (nextStatus === item.status) return
    try {
      await api.botsSaveItem(botId, {
        number: item.number,
        status: nextStatus,
        expectedVersion: item.version,
      })
      await Promise.all([loadItems(), refreshBotsSnapshot()])
      if (openItemNumber === item.number) {
        void loadDetail(item.number)
      }
    } catch (err) {
      notifyError(botErrorMessage(err))
    }
  }

  const handleSendComment = async (item: BotItem) => {
    const body = commentDraft.trim()
    if (!body || sendingComment) return
    setSendingComment(true)
    try {
      await api.botsCommentItem(botId, item.number, body)
      setCommentDraft('')
      await Promise.all([loadItems(), loadDetail(item.number), refreshBotsSnapshot()])
    } catch (err) {
      notifyError(botErrorMessage(err))
    } finally {
      setSendingComment(false)
    }
  }

  const trimmedQuery = searchQuery.trim().toLowerCase()
  const isSearching = trimmedQuery.length > 0

  const filteredItems = useMemo(() => {
    if (!trimmedQuery) return items
    return items.filter((it) => (
      it.title.toLowerCase().includes(trimmedQuery)
      || it.description.toLowerCase().includes(trimmedQuery)
      || (it.waitSummary || '').toLowerCase().includes(trimmedQuery)
      || `#${it.number}` === trimmedQuery
      || String(it.number) === trimmedQuery
    ))
  }, [items, trimmedQuery])

  const groupedItems = useMemo(() => {
    const buckets: Record<ItemGroupId, BotItem[]> = {
      needs_you: [],
      working: [],
      waiting: [],
      planned: [],
      closed: [],
    }
    for (const item of filteredItems) {
      buckets[itemGroupOf(item.status)].push(item)
    }
    return buckets
  }, [filteredItems])

  const orderedVisibleItemNumbers = useMemo(() => {
    const out: number[] = []
    for (const g of GROUP_ORDER) {
      const list = groupedItems[g]
      if (list.length === 0) continue
      if (!isSearching && collapsedGroups[g]) continue
      for (const it of list) out.push(it.number)
    }
    return out
  }, [collapsedGroups, groupedItems, isSearching])

  const maxNumberChars = useMemo(() => {
    let max = 2
    for (const it of items) {
      max = Math.max(max, String(it.number).length + 1)
    }
    return max
  }, [items])

  const activeItemCount = useMemo(
    () => items.filter((i) => i.status !== 'done' && i.status !== 'canceled').length,
    [items],
  )

  const botScheduledTasks = useMemo(() => {
    if (!scheduledState.tasks) return []
    const ownedConvIds = new Set<string>(botTopicIds)
    if (bot?.homeConversationId) ownedConvIds.add(bot.homeConversationId)
    if (ownedConvIds.size === 0) return []
    return scheduledState.tasks.filter((t) => ownedConvIds.has(t.conversationId))
  }, [bot?.homeConversationId, botTopicIds, scheduledState.tasks])

  const botAutomations = useMemo(() => {
    if (!botId || allAutomations.length === 0) return []
    const linkedIds = new Set<string>()
    for (const it of items) {
      for (const link of it.links) {
        if (link.kind === 'automation') linkedIds.add(link.ref)
      }
    }
    return allAutomations.filter(
      (meta) => meta.botIds?.includes(botId) || linkedIds.has(meta.id),
    )
  }, [allAutomations, botId, items])

  const totalScheduledAndAuto = botScheduledTasks.length + botAutomations.length

  const subtitleText = useMemo(() => {
    if (!bot) return ''
    if (bot.paused) return zh ? '已暂停自动唤醒' : 'Paused'
    if (bot.needsYouCount > 0) {
      return zh ? `${bot.needsYouCount} 项等待你拍板` : `${bot.needsYouCount} waiting on you`
    }
    if (bot.workingCount > 0) {
      return zh ? `${bot.workingCount} 项正在推进` : `${bot.workingCount} working`
    }
    return bot.soulSummary || (zh ? '独立家目录与长期记忆已就绪' : 'Ready')
  }, [bot, zh])

  // ===== 钻入详情子视图（整栏专注阅读、拍板、编辑与动态记录） =====
  const openedItem = useMemo(() => {
    if (openItemNumber === null) return null
    return (
      items.find((i) => i.number === openItemNumber)
      ?? detailCache[openItemNumber]?.item
      ?? null
    )
  }, [detailCache, items, openItemNumber])

  if (openItemNumber !== null && openedItem) {
    const detail = detailCache[openedItem.number]
    const isClosed = openedItem.status === 'done' || openedItem.status === 'canceled'
    const isNeedsYou = openedItem.status === 'needs_you'
    const isEditing = editingNumber === openedItem.number
    const statusSelectOptions = OWNER_STATUS_OPTIONS.map((o) => ({
      value: o.value,
      label: zh ? o.labelZh : o.labelEn,
    }))
    const currentIdx = orderedVisibleItemNumbers.indexOf(openedItem.number)
    const prevNumber = currentIdx > 0 ? orderedVisibleItemNumbers[currentIdx - 1] : null
    const nextNumber =
      currentIdx >= 0 && currentIdx < orderedVisibleItemNumbers.length - 1
        ? orderedVisibleItemNumbers[currentIdx + 1]
        : null

    return (
      <div
        data-bot-item-detail
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* 顶部返回与上下条切换栏 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color-mix(in_srgb,var(--text)_7%,transparent)] px-2.5 py-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={handleCloseDetail}
          >
            <ArrowLeft size={13} />
            <span>{zh ? '主页' : 'Home'}</span>
          </Button>

          <div className="flex shrink-0 items-center gap-0.5">
            {orderedVisibleItemNumbers.length > 1 && currentIdx >= 0 && (
              <div className="mr-1 flex items-center gap-0.5">
                <span className="px-1 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  {currentIdx + 1}/{orderedVisibleItemNumbers.length}
                </span>
                <IconButton
                  size="xs"
                  variant="ghost"
                  disabled={prevNumber === null}
                  label={zh ? '上一条事项' : 'Previous item'}
                  onClick={() => prevNumber !== null && handleOpenItem(prevNumber)}
                >
                  <ChevronUp size={13} />
                </IconButton>
                <IconButton
                  size="xs"
                  variant="ghost"
                  disabled={nextNumber === null}
                  label={zh ? '下一条事项' : 'Next item'}
                  onClick={() => nextNumber !== null && handleOpenItem(nextNumber)}
                >
                  <ChevronDown size={13} />
                </IconButton>
              </div>
            )}
            {!isEditing && (
              <IconButton
                size="xs"
                variant="ghost"
                label={zh ? '编辑事项' : 'Edit item'}
                onClick={() => handleStartEdit(openedItem)}
              >
                <Pencil size={12.5} />
              </IconButton>
            )}
            {onOpenConversation && openedItem.conversationId && (
              <IconButton
                size="xs"
                variant="ghost"
                label={zh ? '定位对话' : 'Open Chat'}
                onClick={() => onOpenConversation(openedItem.conversationId)}
              >
                <MessageSquare size={12.5} />
              </IconButton>
            )}
          </div>
        </div>

        {/* 详情主滚动区 */}
        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
          <div className="space-y-3.5">
            {/* 标题与状态控制 */}
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                <ItemStatusGlyph status={openedItem.status} className="mt-1" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="font-mono tabular-nums">#{openedItem.number}</span>
                    {openedItem.updatedAt > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatEventTimestamp(openedItem.updatedAt)}</span>
                      </>
                    )}
                  </div>
                  <h3
                    className={`mt-0.5 select-text break-words text-[14px] font-semibold leading-snug ${
                      isClosed ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text)]'
                    }`}
                  >
                    {openedItem.title}
                  </h3>
                </div>
              </div>

              {!isNeedsYou && (
                <div className="flex flex-wrap items-center justify-between gap-2 pl-[22px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {zh ? '状态' : 'Status'}
                    </span>
                    <div className="w-[108px]">
                      <Select
                        ariaLabel={zh ? '切换事项状态' : 'Change item status'}
                        value={openedItem.status}
                        onChange={(val) => void handleStatusChange(openedItem, val as BotItemStatus)}
                        options={statusSelectOptions}
                      />
                    </div>
                  </div>
                  {!isClosed && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleStatusChange(openedItem, 'done')}
                    >
                      <Check size={12.5} className="text-success" />
                      <span>{zh ? '标记完成' : 'Mark done'}</span>
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* 待拍板决策区（整栏充裕空间展示） */}
            {isNeedsYou && (
              <NeedsYouDecisionSection
                key={`${openedItem.uid}-${openedItem.version}`}
                botId={botId}
                item={openedItem}
                zh={zh}
                onCancelItem={(target) => void handleStatusChange(target, 'canceled')}
                onConflict={() => {
                  void loadItems()
                  void loadDetail(openedItem.number)
                }}
                onResolved={(updated) => {
                  setItems((prev) =>
                    prev.map((curr) => (curr.uid === updated.uid ? updated : curr)),
                  )
                  setDetailCache((prev) => ({
                    ...prev,
                    [updated.number]: {
                      item: updated,
                      events: prev[updated.number]?.events ?? [],
                    },
                  }))
                  void loadItems()
                  void loadDetail(updated.number)
                }}
              />
            )}

            {/* 编辑表单或只读结构化字段 */}
            {isEditing ? (
              <div className="kv-bot-panel-card space-y-2.5 p-3">
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {zh ? '标题' : 'Title'}
                  </span>
                  <Input
                    value={editTitle}
                    onChange={setEditTitle}
                    placeholder={zh ? '事项标题' : 'Item title'}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && editTitle.trim()) {
                        e.preventDefault()
                        void handleSaveEdit(openedItem)
                      }
                    }}
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {zh ? '完成标准' : 'Done Means'}
                  </span>
                  <Input
                    value={editDoneMeans}
                    onChange={setEditDoneMeans}
                    placeholder={zh ? '验收标准（选填）' : 'Done means (optional)'}
                  />
                </div>
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {zh ? '详情说明' : 'Description'}
                  </span>
                  <TextArea
                    rows={4}
                    value={editDescription}
                    onChange={setEditDescription}
                    placeholder={zh ? '补充背景说明（选填）' : 'Description (optional)'}
                  />
                </div>
                {isClosed && (
                  <div className="space-y-1">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {zh ? '结项结论' : 'Close Note'}
                    </span>
                    <TextArea
                      rows={2}
                      value={editCloseNote}
                      onChange={setEditCloseNote}
                      placeholder={zh ? '结项结论或取消原因（选填）' : 'Close note (optional)'}
                    />
                  </div>
                )}
                <div className="flex justify-end gap-1.5 pt-0.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={savingEdit}
                    onClick={handleCancelEdit}
                  >
                    {zh ? '取消' : 'Cancel'}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!editTitle.trim() || savingEdit}
                    onClick={() => void handleSaveEdit(openedItem)}
                  >
                    {savingEdit ? (zh ? '保存中…' : 'Saving…') : (zh ? '保存' : 'Save')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-[12.5px]">
                {openedItem.waitSummary && openedItem.status === 'waiting' && (
                  <div className="flex items-start gap-2 rounded-lg bg-[color-mix(in_srgb,var(--pending,var(--accent))_8%,transparent)] px-2.5 py-2 text-[12px] text-pending">
                    <Clock size={13} className="mt-0.5 shrink-0" />
                    <span className="select-text break-words leading-snug">
                      {openedItem.waitSummary}
                    </span>
                  </div>
                )}

                {openedItem.doneMeans && (
                  <div>
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">
                      {zh ? '完成标准' : 'Done Means'}
                    </div>
                    <p className="mt-1 select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed text-[var(--text)]">
                      {normalizeDisplayNewlines(openedItem.doneMeans)}
                    </p>
                  </div>
                )}

                {openedItem.description && (
                  <div>
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">
                      {zh ? '详情说明' : 'Description'}
                    </div>
                    <p className="mt-1 select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed text-[var(--text)]">
                      {normalizeDisplayNewlines(openedItem.description)}
                    </p>
                  </div>
                )}

                {openedItem.closeNote && (
                  <div className="select-text break-words [overflow-wrap:anywhere] border-l-2 border-success/70 pl-2.5 text-[12px] text-[var(--text)]">
                    <span className="font-medium text-success">
                      {zh ? '结项结论：' : 'Close note: '}
                    </span>
                    {normalizeDisplayNewlines(openedItem.closeNote)}
                  </div>
                )}
              </div>
            )}

            {openedItem.links.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  {zh ? '关联委派与产物' : 'Links'}
                </div>
                <ItemLinksRow
                  links={openedItem.links}
                  homePath={bot?.homePath}
                  onOpenConversation={onOpenConversation}
                />
              </div>
            )}

            {detail && detail.events.length > 0 && (
              <div className="space-y-2 border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)] pt-3">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  {zh ? '动态记录' : 'Activity'}
                </div>
                <div className="kv-bot-timeline space-y-2 text-[12px]">
                  {detail.events.slice(0, 20).map((ev) => (
                    <div key={ev.id} className="relative flex items-start gap-2">
                      <EventTimelineNode ev={ev} />
                      <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2 pt-0.5">
                        <span className="select-text break-words leading-snug text-[var(--text)]">
                          {formatItemEvent(ev, zh)}
                        </span>
                        <span className="shrink-0 tabular-nums text-[10.5px] text-[var(--text-muted)]">
                          {formatEventTimestamp(ev.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 底部固定备注栏 */}
        {!isNeedsYou && !isEditing && (
          <div className="flex shrink-0 items-center gap-1.5 border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)] px-3 py-2">
            <div className="min-w-0 flex-1">
              <Input
                value={commentDraft}
                onChange={setCommentDraft}
                placeholder={zh ? '追加备注并唤醒跟进…' : 'Add comment…'}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter'
                    && !e.nativeEvent.isComposing
                    && commentDraft.trim()
                  ) {
                    e.preventDefault()
                    void handleSendComment(openedItem)
                  }
                }}
              />
            </div>
            <Button
              size="sm"
              disabled={!commentDraft.trim() || sendingComment}
              onClick={() => void handleSendComment(openedItem)}
            >
              <MessageSquarePlus size={13} />
              <span>{zh ? '记录' : 'Post'}</span>
            </Button>
          </div>
        )}
      </div>
    )
  }

  // ===== 主页扁平分组列表视图 =====
  const hasAnyVisibleItems = GROUP_ORDER.some((g) => groupedItems[g].length > 0)
  const automationRowsCount = botScheduledTasks.length + botAutomations.length
  const combinedAutomationEntries = [
    ...botScheduledTasks.map((task) => ({ kind: 'schedule' as const, task })),
    ...botAutomations.map((auto) => ({ kind: 'automation' as const, auto })),
  ]
  const shownAutomationEntries = automationsShowAll
    ? combinedAutomationEntries
    : combinedAutomationEntries.slice(0, AUTOMATIONS_INITIAL_VISIBLE)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* 扁平轻量头部：头像 + 名称状态 + 搜索 / 新建 / 设置 / 更多 */}
      {bot && (
        <div className="shrink-0 px-3 pb-1.5 pt-2.5">
          <div className="flex items-center gap-2.5 px-1">
            <div className="relative shrink-0">
              <BotAvatar
                avatar={bot.avatar}
                color={bot.color}
                size={34}
                paused={bot.paused}
                cutout={!bot.paused}
              />
              {!bot.paused && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ${
                    bot.needsYouCount > 0
                      ? 'bg-warning'
                      : bot.workingCount > 0
                        ? 'bg-info'
                        : 'bg-neutral-300 dark:bg-neutral-600'
                  }`}
                />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold leading-5 text-[var(--text)]">
                {bot.name}
              </div>
              <div className="truncate text-[11.5px] leading-4 text-[var(--text-muted)]">
                {subtitleText}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {(items.length > 0 || searchOpen) && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={zh ? '搜索事项' : 'Search items'}
                  aria-pressed={searchOpen}
                  onClick={() => {
                    setSearchOpen((prev) => {
                      if (prev) setSearchQuery('')
                      return !prev
                    })
                  }}
                >
                  <Search size={14} strokeWidth={1.8} />
                </IconButton>
              )}
              <IconButton
                size="sm"
                variant="ghost"
                label={zh ? '新建事项' : 'New Item'}
                aria-expanded={creating}
                onClick={() => setCreating((v) => !v)}
              >
                <Plus size={15} strokeWidth={1.85} />
              </IconButton>
              {onOpenSettings && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={zh ? 'Bot 设置' : 'Bot Settings'}
                  onClick={onOpenSettings}
                >
                  <Settings size={14.5} strokeWidth={1.75} />
                </IconButton>
              )}
              <IconButton
                ref={moreBtnRef}
                size="sm"
                variant="ghost"
                label={zh ? '更多操作' : 'More'}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <MoreHorizontal size={15} strokeWidth={1.75} />
              </IconButton>
            </div>
          </div>

          {/* 按需展开的搜索栏（常态不占纵向空间） */}
          {(searchOpen || isSearching) && (
            <div
              ref={searchWrapRef}
              className="mt-2 px-0.5"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setSearchQuery('')
                  setSearchOpen(false)
                }
              }}
            >
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                clearLabel={zh ? '清空搜索' : 'Clear search'}
                placeholder={zh ? '搜索事项标题、说明或 #编号…' : 'Filter items…'}
              />
            </div>
          )}
        </div>
      )}

      {menuOpen &&
        bot &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: 'fixed', left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
            className="kv-menu kv-bot-popover-in z-[240] min-w-[180px]"
          >
            <button
              type="button"
              role="menuitem"
              className="kv-menu-item"
              onClick={() => {
                setMenuOpen(false)
                setCreating(true)
              }}
            >
              <Plus strokeWidth={1.75} />
              {zh ? '新建事项' : 'New Item'}
            </button>
            <button
              type="button"
              role="menuitem"
              className="kv-menu-item"
              onClick={() => {
                setMenuOpen(false)
                handleToggleGroup('closed')
              }}
            >
              <CheckCircle2 strokeWidth={1.75} />
              {!collapsedGroups.closed && includeClosed
                ? zh
                  ? '收起已完结事项'
                  : 'Hide Closed Items'
                : zh
                  ? '查看已完结事项'
                  : 'Show Closed Items'}
            </button>
            <button
              type="button"
              role="menuitem"
              className="kv-menu-item"
              onClick={() => {
                setMenuOpen(false)
                void api
                  .botsUpdate(bot.id, { paused: !bot.paused })
                  .then(() => refreshBotsSnapshot())
                  .catch((err) => notifyError(botErrorMessage(err)))
              }}
            >
              {bot.paused ? <Play strokeWidth={1.75} /> : <Pause strokeWidth={1.75} />}
              {bot.paused ? (zh ? '恢复运行' : 'Resume Bot') : zh ? '暂停此 Bot' : 'Pause Bot'}
            </button>
            <div className="my-1 border-t border-[var(--theme-surface-border)]" />
            <button
              type="button"
              role="menuitem"
              className="kv-menu-item"
              onClick={() => {
                setMenuOpen(false)
                void copyToClipboard(bot.homePath)
              }}
            >
              <Copy strokeWidth={1.75} />
              {zh ? '复制家目录路径' : 'Copy Home Path'}
            </button>
            {canOpenLocalPath && (
              <button
                type="button"
                role="menuitem"
                className="kv-menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  void api
                    .openLocalFile(bot.homePath)
                    .catch((err) => notifyError(botErrorMessage(err)))
                }}
              >
                <FolderOpen strokeWidth={1.75} />
                {zh ? '打开家目录' : 'Open Home Folder'}
              </button>
            )}
          </div>,
          document.body,
        )}

      {loading && items.length > 0 && (
        <div className="kv-bot-progress shrink-0" aria-hidden="true" />
      )}

      {/* 扁平主滚动区 */}
      <div
        data-bot-items-scroller
        className="kv-bot-home-scroll custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 pt-1"
      >
        <div
          className="flex min-h-full flex-col gap-3"
          style={{ '--bot-item-num-ch': `${maxNumberChars}ch` } as CSSProperties}
        >
          {/* 新建事项表单卡 */}
          <SmoothCollapse open={creating} className="shrink-0 px-0.5">
            <div className="kv-bot-panel-card space-y-2 p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">
                {zh ? '新建交付事项' : 'Create Deliverable Item'}
              </p>
              <Input
                value={newTitle}
                onChange={setNewTitle}
                placeholder={zh ? '事项标题（例如：整理本周竞品动态）' : 'Item title'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && newTitle.trim()) {
                    e.preventDefault()
                    void handleCreateItem()
                  }
                }}
              />
              <Input
                value={newDoneMeans}
                onChange={setNewDoneMeans}
                placeholder={zh ? '验收标准（选填，例如：输出一页结论卡）' : 'Done means (optional)'}
              />
              <TextArea
                rows={2}
                value={newDescription}
                onChange={setNewDescription}
                placeholder={zh ? '补充背景说明（选填）' : 'Context / notes (optional)'}
              />
              <div className="flex justify-end gap-1.5 pt-0.5">
                <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                  {zh ? '取消' : 'Cancel'}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!newTitle.trim() || savingNew}
                  onClick={() => void handleCreateItem()}
                >
                  {zh ? '创建' : 'Create'}
                </Button>
              </div>
            </div>
          </SmoothCollapse>

          {/* 按状态分组的扁平事项列表 */}
          {hasAnyVisibleItems ? (
            <div className="flex shrink-0 flex-col gap-2.5">
              {GROUP_ORDER.map((groupId) => {
                const list = groupedItems[groupId]
                const isClosedGroup = groupId === 'closed'
                if (list.length === 0 && !isClosedGroup) return null
                // 未加载已完结且没有搜索时，保留一个轻量折叠入口（有活跃事项或已展开过时显示）
                if (isClosedGroup && list.length === 0 && (isSearching || (!includeClosed && activeItemCount === 0))) {
                  return null
                }

                const isOpen = isSearching || !collapsedGroups[groupId]
                const isNeedsGroup = groupId === 'needs_you'
                const showAllInGroup = isSearching || Boolean(expandedGroupLimits[groupId])
                const visibleList = showAllInGroup ? list : list.slice(0, GROUP_INITIAL_VISIBLE)
                const hiddenCount = list.length - visibleList.length

                return (
                  <section
                    key={groupId}
                    data-bot-item-group={groupId}
                    aria-label={groupTitle(groupId, zh)}
                    className="flex shrink-0 flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => handleToggleGroup(groupId)}
                        className={`kv-bot-group-toggle ${isNeedsGroup ? '!text-warning' : ''}`}
                      >
                        <ChevronRight
                          size={12.5}
                          strokeWidth={2.2}
                          className={`shrink-0 transition-transform duration-[var(--kv-dur-fast)] ${
                            isOpen ? 'rotate-90' : ''
                          }`}
                        />
                        <span>{groupTitle(groupId, zh)}</span>
                        {(list.length > 0 || (isClosedGroup && includeClosed)) && (
                          <span className="font-normal tabular-nums opacity-75">
                            {list.length}
                          </span>
                        )}
                      </button>
                    </div>

                    {isOpen && (
                      <div role="list" className="flex flex-col gap-0.5">
                        {isClosedGroup && list.length === 0 ? (
                          <p className="px-6 py-1.5 text-[11.5px] text-[var(--text-muted)]">
                            {loading
                              ? zh ? '正在加载已完结事项…' : 'Loading closed items…'
                              : zh ? '暂无已完结事项' : 'No closed items yet'}
                          </p>
                        ) : (
                          visibleList.map((item) => {
                            const isClosed = item.status === 'done' || item.status === 'canceled'
                            const isNeeds = item.status === 'needs_you'
                            const canQuickDone = !isClosed && !isNeeds
                            const canOpenChat = Boolean(onOpenConversation && item.conversationId)
                            const hasQuickActions = canQuickDone || canOpenChat
                            const subHint = isNeeds
                              ? needsYouPreviewLine(item)
                              : item.status === 'waiting' && item.waitSummary
                                ? item.waitSummary
                                : ''
                            const relAge = formatRelativeAge(item.lastActivityAt || item.updatedAt, zh)

                            return (
                              <div
                                key={item.uid}
                                role="listitem"
                                className={`kv-bot-item-row ${isNeeds ? 'kv-bot-item-row--needs' : ''}`}
                              >
                                <button
                                  type="button"
                                  data-bot-item-open
                                  onClick={() => handleOpenItem(item.number)}
                                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                                >
                                  <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                                    <ItemStatusGlyph status={item.status} />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className="flex min-w-0 items-baseline gap-1.5">
                                      <span className={`kv-bot-item-num ${isNeeds ? '!text-warning' : ''}`}>
                                        #{item.number}
                                      </span>
                                      <span
                                        className={`min-w-0 flex-1 truncate text-[13px] leading-5 ${
                                          isClosed
                                            ? 'text-[var(--text-muted)] line-through'
                                            : isNeeds
                                              ? 'font-medium text-[var(--text)]'
                                              : 'text-[var(--text)]'
                                        }`}
                                      >
                                        {item.title}
                                      </span>
                                    </span>
                                    {subHint && (
                                      <span
                                        className={`mt-0.5 flex items-center gap-1 truncate text-[11.5px] leading-4 ${
                                          isNeeds ? 'text-warning' : 'text-pending'
                                        }`}
                                      >
                                        {!isNeeds && <Clock size={10.5} className="shrink-0" />}
                                        <span className="min-w-0 flex-1 truncate">{subHint}</span>
                                      </span>
                                    )}
                                  </span>
                                </button>

                                <div className={`kv-bot-item-trailing${hasQuickActions ? ' has-actions' : ''}`}>
                                  <span className="kv-bot-item-meta">
                                    {relAge && <span className="kv-bot-item-time">{relAge}</span>}
                                    {isNeeds && (
                                      <ChevronRight size={13} className="shrink-0 text-warning" aria-hidden="true" />
                                    )}
                                  </span>
                                  {hasQuickActions && (
                                    <span className="kv-bot-item-actions">
                                      {canQuickDone && (
                                        <IconButton
                                          size="xs"
                                          variant="ghost"
                                          label={zh ? '标记为已完成' : 'Mark done'}
                                          onClick={() => void handleStatusChange(item, 'done')}
                                        >
                                          <Check size={12.5} className="text-success" />
                                        </IconButton>
                                      )}
                                      {canOpenChat && (
                                        <IconButton
                                          size="xs"
                                          variant="ghost"
                                          label={zh ? '定位对话' : 'Open Chat'}
                                          onClick={() => onOpenConversation?.(item.conversationId)}
                                        >
                                          <MessageSquare size={12} />
                                        </IconButton>
                                      )}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )
                          })
                        )}

                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedGroupLimits((prev) => ({ ...prev, [groupId]: true }))
                            }
                            className="self-start rounded-md px-7 py-1 text-[11.5px] text-[var(--text-muted)] transition-colors duration-[var(--kv-dur-fast)] hover:text-[var(--text)]"
                          >
                            {zh ? `展开其余 ${hiddenCount} 项` : `Show ${hiddenCount} more`}
                          </button>
                        )}
                        {!isSearching && showAllInGroup && list.length > GROUP_INITIAL_VISIBLE && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedGroupLimits((prev) => ({ ...prev, [groupId]: false }))
                            }
                            className="self-start rounded-md px-7 py-1 text-[11.5px] text-[var(--text-muted)] transition-colors duration-[var(--kv-dur-fast)] hover:text-[var(--text)]"
                          >
                            {zh ? '收起' : 'Show fewer'}
                          </button>
                        )}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          ) : !creating ? (
            <div className="my-auto flex shrink-0 flex-col items-center justify-center px-5 py-10 text-center">
              <ListTodo size={20} strokeWidth={1.65} className="mb-2 text-[var(--text-muted)]" />
              <p className="text-[13.5px] font-semibold text-[var(--text)]">
                {isSearching
                  ? zh
                    ? '未找到匹配的事项'
                    : 'No matching items'
                  : zh
                    ? '还没有事项'
                    : 'No items yet'}
              </p>
              <p className="mt-1.5 max-w-[244px] text-[12px] leading-relaxed text-[var(--text-muted)]">
                {isSearching
                  ? zh
                    ? '换个关键词或清空搜索条件试试。'
                    : 'Try another keyword or clear the search filter.'
                  : zh
                    ? `当 ${bot?.name || '数字员工'} 为你接手任务时，会在这里显示它正在做什么，以及需要你做什么`
                    : `When ${bot?.name || 'this bot'} picks up work, active tasks and decisions appear here.`}
              </p>
              {isSearching && (
                <div className="mt-2.5">
                  <Button size="sm" variant="ghost" onClick={() => setSearchQuery('')}>
                    {zh ? '清空搜索' : 'Clear search'}
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          {/* 底部扁平「定时与自动化」分区 */}
          {bot && !isSearching && (
            <div className="mt-auto shrink-0 border-t border-[color-mix(in_srgb,var(--text)_6%,transparent)] pt-2.5">
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  aria-expanded={automationsOpen}
                  onClick={() => setAutomationsOpen((v) => !v)}
                  className="kv-bot-group-toggle"
                >
                  <ChevronRight
                    size={12.5}
                    strokeWidth={2.2}
                    className={`shrink-0 transition-transform duration-[var(--kv-dur-fast)] ${
                      automationsOpen ? 'rotate-90' : ''
                    }`}
                  />
                  <span>{zh ? '定时与自动化' : 'Schedules & Automations'}</span>
                  {totalScheduledAndAuto > 0 && (
                    <span className="font-normal tabular-nums opacity-75">
                      {totalScheduledAndAuto}
                    </span>
                  )}
                </button>
                <IconButton
                  size="xs"
                  variant="ghost"
                  label={zh ? '管理定时任务' : 'Manage schedules'}
                  onClick={() => {
                    window.location.hash = '#chat/schedules'
                  }}
                >
                  <Plus size={12.5} />
                </IconButton>
              </div>

              <SmoothCollapse open={automationsOpen}>
                <div className="mt-1 flex flex-col gap-0.5 text-[12.5px]">
                  {shownAutomationEntries.map((entry) => {
                    if (entry.kind === 'schedule') {
                      const task = entry.task
                      const RowIcon = task.schedule.kind === 'webhook'
                        ? Link2
                        : task.schedule.kind === 'fileWatch'
                          ? FolderOpen
                          : Clock
                      const kindTag = task.schedule.kind === 'fileWatch'
                        ? (zh ? '文件变更' : 'File')
                        : task.schedule.kind === 'webhook'
                          ? 'Webhook'
                          : task.precheck
                            ? (zh ? '预检' : 'Gate')
                            : null
                      return (
                        <button
                          key={`sched-${task.id}`}
                          type="button"
                          onClick={() => {
                            window.location.hash = `#chat/schedules/${encodeURIComponent(task.id)}`
                          }}
                          className="kv-bot-flat-row"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <RowIcon size={13} className="shrink-0 text-[var(--text-muted)]" />
                            <span className="truncate text-[var(--text)]">{task.name}</span>
                          </span>
                          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                            {kindTag ? `${kindTag} · ` : ''}
                            {task.enabled ? (zh ? '已启用' : 'On') : zh ? '已关闭' : 'Off'}
                          </span>
                        </button>
                      )
                    }

                    const auto = entry.auto
                    return (
                      <button
                        key={`auto-${auto.id}`}
                        type="button"
                        onClick={() => {
                          window.location.hash = `#chat/automations/${encodeURIComponent(auto.id)}`
                        }}
                        className="kv-bot-flat-row"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Workflow size={13} className="shrink-0 text-[var(--text-muted)]" />
                          <span className="truncate text-[var(--text)]">{auto.name}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                          {auto.lastRunStatus === 'running'
                            ? (zh ? '运行中' : 'Running')
                            : auto.enabled
                              ? (zh ? '已启用' : 'On')
                              : (zh ? '草稿/未启用' : 'Off')}
                        </span>
                      </button>
                    )
                  })}

                  {!automationsShowAll && automationRowsCount > AUTOMATIONS_INITIAL_VISIBLE && (
                    <button
                      type="button"
                      onClick={() => setAutomationsShowAll(true)}
                      className="self-start rounded-md px-7 py-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      {zh
                        ? `展开其余 ${automationRowsCount - AUTOMATIONS_INITIAL_VISIBLE} 项`
                        : `Show ${automationRowsCount - AUTOMATIONS_INITIAL_VISIBLE} more`}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenSettings?.()}
                    className="kv-bot-flat-row"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Sparkles size={13} className="shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate text-[var(--text)]">
                        {zh ? '夜间记忆整理' : 'Tidy memory'}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                      {bot.tidyUp.enabled
                        ? bot.tidyUp.every === 'week'
                          ? zh
                            ? '每周'
                            : 'Weekly'
                          : zh
                            ? '每晚'
                            : 'Nightly'
                        : zh
                          ? '已关闭'
                          : 'Off'}
                    </span>
                  </button>
                </div>
              </SmoothCollapse>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
