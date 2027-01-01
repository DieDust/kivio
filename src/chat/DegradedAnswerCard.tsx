import { AlertTriangle, Ban, CirclePause, Gauge, MessageSquareOff, Play, PlugZap, Scissors } from 'lucide-react'
import { BackgroundWaitCard } from './BackgroundWaitCard'
import { Button } from '../components/Button'
import { resolvedDegradedKind } from './messageTimelineModel'
import { useT } from '../components/i18n'
import type { I18n } from '../components/i18n'
import type { DegradedAnswer } from './types'

/**
 * 降级兜底卡片。
 *
 * 此前后端把「失败原因 + 已完成工具摘要」拼成一段纯文本塞进 assistant 正文，
 * 结果它长得和模型的真实回答一模一样：能被复制、会进对话历史再发回模型。
 * 现在正文归正文、故障归卡片（数据来自 `ChatMessage.degraded`）。
 */

const KIND_META: Record<
  string,
  { Icon: typeof AlertTriangle; label: keyof I18n; tone: string }
> = {
  provider_unavailable: { Icon: PlugZap, label: 'chatDegradedProviderUnavailable', tone: 'amber' },
  progress_paused: { Icon: CirclePause, label: 'chatProgressPaused', tone: 'pause' },
  model_step_limit: { Icon: Gauge, label: 'chatDegradedStepLimit', tone: 'pause' },
  tool_loop: { Icon: CirclePause, label: 'chatDegradedToolLoop', tone: 'pause' },
  rate_limited: { Icon: Gauge, label: 'chatDegradedRateLimited', tone: 'amber' },
  context_overflow: { Icon: Scissors, label: 'chatDegradedContextOverflow', tone: 'amber' },
  timeout: { Icon: PlugZap, label: 'chatDegradedTimeout', tone: 'amber' },
  moderation: { Icon: Ban, label: 'chatDegradedModeration', tone: 'red' },
  empty_response: { Icon: MessageSquareOff, label: 'chatDegradedEmptyResponse', tone: 'amber' },
  output_truncated: { Icon: Scissors, label: 'chatDegradedOutputTruncated', tone: 'amber' },
  invalid_image: { Icon: AlertTriangle, label: 'chatDegradedInvalidImage', tone: 'red' },
  invalid_request: { Icon: AlertTriangle, label: 'chatDegradedInvalidRequest', tone: 'red' },
  unknown: { Icon: AlertTriangle, label: 'chatDegradedUnknown', tone: 'red' },
}

const TONE_CLASS: Record<string, { border: string; icon: string; label: string }> = {
  pause: {
    border: 'border-border bg-surface-soft',
    icon: 'text-muted-foreground',
    label: 'text-foreground',
  },
  amber: {
    border: 'border-amber-200/80 bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/25',
    icon: 'text-warning',
    label: 'text-amber-800 dark:text-amber-300',
  },
  red: {
    border: 'border-red-200/80 bg-red-50/60 dark:border-red-900/50 dark:bg-red-950/25',
    icon: 'text-danger',
    label: 'text-red-800 dark:text-red-300',
  },
}

export function DegradedAnswerCard({ conversationId, degraded, onContinue }: {
  conversationId?: string | null
  degraded: DegradedAnswer
  onContinue?: () => void
}) {
  const t = useT()
  // Old framework verdicts are no longer part of collaboration.
  if (degraded.kind === 'collaboration_incomplete') return null
  if (degraded.kind === 'background_wait') {
    return <BackgroundWaitCard conversationId={conversationId ?? null} detail={degraded.detail} onContinue={onContinue} />
  }
  const raw = degraded.detail?.trim() || degraded.reason.trim()
  const kind = resolvedDegradedKind(degraded)
  const localReason = kind === 'progress_paused' ? t.chatProgressPausedHint
    : kind === 'model_step_limit' ? t.chatDegradedStepLimitHint
      : kind === 'tool_loop' ? t.chatDegradedToolLoopHint
        : raw === 'Agent run timeout exceeded' ? t.chatDegradedRunTimeout : undefined
  const meta = KIND_META[kind] ?? KIND_META.unknown
  const tone = TONE_CLASS[meta.tone] ?? TONE_CLASS.red
  const { Icon } = meta
  const detail = localReason || raw === degraded.reason.trim() ? undefined : raw

  return (
    <div
      className={`my-2 w-full min-w-0 max-w-full rounded-xl border px-3.5 py-3 ${tone.border}`}
      role="status"
      data-degraded-kind={kind}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-2.5">
        <Icon size={15} strokeWidth={2} className={`mt-0.5 shrink-0 ${tone.icon}`} />
        <div className="min-w-0 flex-1 basis-52">
          <div className={`text-[13px] font-medium ${tone.label}`}>{t[meta.label]}</div>
          <p className="mt-1 min-w-0 [overflow-wrap:anywhere] text-[12px] leading-relaxed text-muted-foreground">
            {localReason ?? degraded.reason}
          </p>

          {detail && (
            <pre className="custom-scrollbar mt-2 max-h-40 min-w-0 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-neutral-900/[0.04] px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-neutral-600">
              {detail}
            </pre>
          )}
        </div>
        {onContinue && (
          <div className="ml-auto self-center">
            <Button size="sm" onClick={onContinue}>
              <Play size={13} aria-hidden="true" />
              {t.chatContinueRun}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
