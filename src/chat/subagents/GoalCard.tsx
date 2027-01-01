import { useId, useRef, useState } from 'react'
import { Check, CheckCircle2, ChevronRight, Circle, CirclePause, CirclePlay, Copy, Pencil, RotateCcw, Target, Trash2 } from 'lucide-react'
import { useLang, useT, type I18n } from '../../components/i18n'
import { notifyError } from '../../components/appNoticeStore'
import { Button, IconButton } from '../../components/Button'
import { TextArea } from '../../settings/public/controls'
import { copyToClipboard } from '../../utils/clipboard'
import { formatTokens } from '../../utils/tokens'
import type { GoalCriterion, GoalState } from '../types'
import { goalCompletedAt } from './goalPresentation'

const statuses: Record<GoalState['status'], keyof I18n> = {
  active: 'chatGoalActive',
  verifying: 'chatGoalVerifying',
  waiting: 'chatGoalWaiting',
  paused: 'chatGoalPaused',
  blocked: 'chatGoalBlocked',
  completed: 'chatGoalCompleted',
  cancelled: 'chatGoalCancelled',
}

const reasons = new Map<string, keyof I18n>([
  ['Paused by user', 'chatGoalReasonUser'],
  ['Cancelled by user', 'chatGoalReasonCancelled'],
  ['Goal paused after three automatic runs with no observable progress', 'chatGoalReasonIdle'],
  ['Paused after application restart', 'chatGoalReasonRestart'],
  ['Paused because the execution context changed', 'chatGoalReasonRuntime'],
  ['Paused because the Agent mode changed', 'chatGoalReasonAgent'],
  ['Paused before switching history branch', 'chatGoalReasonBranch'],
])

const evidenceLabels = new Map<string, keyof I18n>([
  ['model_self_check', 'chatGoalEvidenceSelfCheck'], ['tool_result', 'chatGoalEvidenceToolResult'],
  ['source', 'chatGoalEvidenceSource'], ['artifact', 'chatGoalEvidenceArtifact'],
])

function GoalCopy({ label, text }: { label: string; text: string }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <IconButton size="xs" variant="ghost" label={copied ? t.chatMessageCopied : label}
      onBlur={() => setCopied(false)} onMouseLeave={() => setCopied(false)}
      onClick={async () => {
        if (await copyToClipboard(text)) setCopied(true)
        else notifyError(t.chatSidebarCopyFailed)
      }}>
      {copied ? <Check /> : <Copy />}
    </IconButton>
  )
}

function Criterion({ item, open, onToggle }: { item: GoalCriterion; open: boolean; onToggle: () => void }) {
  const t = useT()
  const detailsId = useId()
  const kind = item.evidence_kind ?? item.evidenceKind
  const reference = item.evidence_ref ?? item.evidenceRef
  const detail = [item.evidence, kind === 'artifact' || kind === 'source' ? reference : null]
    .filter(Boolean).join('\n')
  const contents = <>
    {item.verified
      ? <CheckCircle2 size={14} className="text-success" />
      : <Circle size={14} className="text-muted-foreground" />}
    <span className="min-w-0">{item.text}</span>
    <span className="chat-goal-evidence text-muted-foreground">{item.verified
      ? t[evidenceLabels.get(kind ?? '') ?? 'chatGoalEvidence'] : t.chatGoalPending}</span>
    {detail ? <ChevronRight size={14} className={`motion-safe:transition-transform ${open ? 'rotate-90' : ''}`} /> : null}
  </>
  return (
    <li className="chat-goal-item" data-expanded={open && !!detail}>
      {detail ? (
        <button type="button" className="chat-goal-check" aria-expanded={open} aria-controls={detailsId}
          onClick={onToggle}>{contents}</button>
      ) : <div className="chat-goal-check">{contents}</div>}
      {open && detail && (
        <div id={detailsId} className="chat-goal-proof text-muted-foreground">
          <span className="min-w-0 whitespace-pre-wrap">{detail}</span>
          <GoalCopy label={t.chatGoalCopyEvidence} text={detail} />
        </div>
      )}
    </li>
  )
}

export function GoalCard({ goal, onEdit, onPause, onResume, onCancel, onClear }: {
  goal: GoalState
  onEdit: (objective: string) => void | Promise<void>
  onPause: () => void | Promise<void>
  onResume: () => void | Promise<void>
  onCancel: () => void | Promise<void>
  onClear?: (id: string, version: number) => void | Promise<void>
}) {
  const t = useT()
  const lang = useLang()
  const detailsId = useId()
  const key = `${goal.id}:${goal.version}`
  const toggle = useRef<HTMLButtonElement>(null)
  const [proof, setProof] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ key: string; text: string } | null>(null)
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null)
  const draft = editing?.key === key ? editing.text : null
  const confirming = confirmKey === key
  const expanded = expandedId === goal.id && draft === null && !confirming
  const close = () => { setExpandedId(null); setProof(null) }
  const verified = goal.criteria.filter(item => item.verified).length
  const total = goal.criteria.length
  const running = goal.status === 'active' || goal.status === 'verifying'
  const terminal = goal.status === 'completed' || goal.status === 'cancelled'
  const statusLabel = statuses[goal.status]
  const usage = goal.total_tokens ?? goal.totalTokens
  const completedAt = goalCompletedAt(goal)
  const date = completedAt == null ? null : new Date(completedAt * 1000)
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'
  const summary = goal.progress_summary ?? goal.progressSummary
  const reason = goal.status_reason ?? goal.statusReason
  const reasonKey = reason ? reasons.get(reason) : undefined
  const context = reasonKey ? t[reasonKey] : reason
  const progress = t.chatGoalVerified.replace('{done}', String(verified)).replace('{total}', String(total))
  const act = async (action: () => void | Promise<void>) => {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      await action()
      setConfirmKey(null)
      setEditing(null)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setFailure({ key, text: message.startsWith('The Goal changed') ? t.chatGoalStale : message })
    } finally { setBusy(false) }
  }
  const canSave = !!draft?.trim() && draft.trim() !== goal.objective && !busy
  const save = () => { if (draft && canSave) void act(() => onEdit(draft.trim())) }
  const clear = () => { if (onClear) void act(() => onClear(goal.id, goal.version)) }
  return (
    <div className="chat-goal min-w-0 flex-1 text-xs text-foreground" data-chat-goal-card
      onKeyDown={event => {
        if (expanded && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
          toggle.current?.focus()
        }
      }}>
      <div className="chat-goal-heading">
        <button ref={toggle} type="button" className="chat-goal-toggle" disabled={draft !== null || confirming}
          onClick={() => expanded ? close() : setExpandedId(goal.id)}
          aria-label={expanded ? t.chatGoalCollapse : t.chatGoalExpand} aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}>
          <span className="chat-goal-line">
            <Target size={15} className="shrink-0 text-muted-foreground" />
            <span className="shrink-0 font-medium">{t[statusLabel]}</span>
            {expanded ? (total > 0 && <span className="text-muted-foreground">
              <span className="chat-goal-progress">{progress}</span>
              <span className="chat-goal-count" title={progress}>{verified}/{total}</span>
            </span>) : (
              <>
                <span className="min-w-0 flex-1 truncate text-muted-foreground" title={goal.objective}>
                  {(!running && !terminal && context) || goal.objective}
                </span>
                {!!total && <span className="shrink-0 tabular-nums text-muted-foreground" title={progress}>
                  <span className="sr-only">{progress}</span>
                  <span aria-hidden="true">{verified}/{total}</span>
                </span>}
              </>
            )}
          </span>
          <ChevronRight size={14} className={`col-start-3 justify-self-center text-muted-foreground motion-safe:transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </button>
        {draft === null && !confirming && <div className="chat-goal-actions">
          <IconButton size="xs" variant="ghost" disabled={busy} label={t.chatGoalEdit}
            onClick={() => { close(); setEditing({ key, text: goal.objective }); setFailure(null) }}><Pencil /></IconButton>
          {terminal ? (
            <IconButton size="xs" variant="ghost" disabled={busy} label={t.chatGoalReopen}
              title={t.chatGoalReviewHint} onClick={() => void act(() => onEdit(goal.objective))}><RotateCcw /></IconButton>
          ) : running ? (
            <IconButton size="xs" variant="ghost" disabled={busy} label={t.chatGoalPause} onClick={() => void act(onPause)}><CirclePause /></IconButton>
          ) : (
            <IconButton size="xs" variant="ghost" disabled={busy} label={t.chatGoalResume} onClick={() => void act(onResume)}><CirclePlay /></IconButton>
          )}
          {onClear && <IconButton size="xs" variant="ghost" disabled={busy} label={t.chatGoalClear}
            onClick={() => { close(); if (terminal) clear(); else setConfirmKey(key) }}><Trash2 /></IconButton>}
        </div>}
      </div>
      {failure?.key === key && <div role="alert" className="px-2 py-1 text-danger">{failure.text}</div>}
      {confirming && <div role="group" aria-label={t.chatGoalClear} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <span className="min-w-0 flex-1">{t.chatGoalClearPrompt}</span>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmKey(null)}>{t.chatGoalCancelEdit}</Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={clear}>{t.chatGoalClear}</Button>
      </div>}
      {draft !== null && <div className="space-y-2 px-2 py-1.5" role="group" aria-label={t.chatGoalEdit}>
        <label htmlFor={`${detailsId}-editor`} className="block font-medium">{t.chatGoalContent}</label>
        {!terminal && <div className="text-muted-foreground">{t.chatGoalEditHint}</div>}
        <TextArea id={`${detailsId}-editor`} autoFocus value={draft} maxLength={4000}
          disabled={busy} rows={3} onChange={text => setEditing({ key, text })}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape' && !busy) { event.preventDefault(); setEditing(null); setFailure(null) }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save() }
          }} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-muted-foreground">{goal.status === 'paused' ? t.chatGoalSaveKeepsPaused : t.chatGoalSaveContinues} · {t.chatGoalSaveShortcut}</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(null); setFailure(null) }}>{t.chatGoalCancelEdit}</Button>
          <Button size="sm" variant="primary" disabled={!canSave} onClick={save}>{busy ? t.chatGoalSaving : t.chatGoalSave}</Button>
        </div>
      </div>}
      {expanded && (
        <div id={detailsId} role="region" aria-label={t.chatGoalTitle} className="chat-goal-body custom-scrollbar">
          <div className="chat-goal-objective flex items-start gap-2">
            <span className="min-w-0 flex-1 whitespace-pre-wrap text-[13px] font-medium">{goal.objective}</span>
            <GoalCopy label={t.chatGoalCopy} text={goal.objective} />
          </div>
          {context && context !== summary && <div className="mt-1 whitespace-pre-wrap px-2 text-muted-foreground">{context}</div>}
          {!!total && <ul className="chat-goal-list" aria-label={t.chatGoalChecklist}>
            {goal.criteria.map(item => {
              const id = key + ':' + item.id
              return <Criterion key={id} item={item} open={proof === id}
                onToggle={() => setProof(proof === id ? null : id)} />
            })}
          </ul>}
          <div className="chat-goal-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            {summary && <details className="chat-goal-summary">
              <summary className="cursor-pointer">{terminal ? t.chatGoalOutcome : t.chatGoalSummary}</summary>
              <div className="mt-1 whitespace-pre-wrap">{summary}</div>
            </details>}
            {usage != null && <span title={`${usage.toLocaleString(locale)} tokens`} className="tabular-nums">{formatTokens(usage)} tokens</span>}
            {date && Number.isFinite(date.getTime()) && <time dateTime={date.toISOString()} title={date.toLocaleString(locale)}>
              {t.chatGoalCompletedAt} {date.toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
            </time>}
            {!terminal && <div className="ml-auto"><Button size="sm" variant="ghost" disabled={busy}
              onClick={() => void act(onCancel)}>{t.chatGoalStop}</Button></div>}
          </div>
        </div>
      )}
    </div>
  )
}
