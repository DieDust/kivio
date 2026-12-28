import { memo, useMemo, useState } from 'react'
import { useLang, useT } from '../components/i18n'
import { Check, Copy, NotebookPen, RotateCcw } from 'lucide-react'
import { IconButton } from '../components/Button'
import { copyToClipboard } from '../utils/clipboard'
import { estimateTokens, formatTokensK } from '../utils/tokens'
import type { ForkConversationOptions } from './api'
import { TokenSpeed } from './TokenSpeed'
import { ForkMessageButton } from './ForkMessageButton'
import { formatAssistantMessageTime } from './messageFormat'
import { ReplyWithModelButton } from './ReplyWithModelButton'
import { SendToGroupButton } from './bots/group/SendToGroupButton'
import type { MessageUsage, ModelRef } from './types'

interface AssistantMessageMetaProps {
  readOnly?: boolean
  conversationId?: string | null
  content: string
  reasoning?: string
  timestamp: number
  durationMs?: number
  estimatedDuration?: boolean
  runEntry?: string | null
  streamOutcome?: string | null
  usage?: MessageUsage | null
  onRegenerate?: () => void
  onReplyWithModel?: (providerId: string, model: string) => void
  replyOccupiedModels?: ModelRef[]
  onFork?: (options?: ForkConversationOptions) => void
  onSaveToNote?: () => Promise<boolean> | boolean
}

/** Provider 报告的真实 token 数（输入+输出聚合的 total，或输出 token）；没有则 null。 */
function realUsageTokens(usage?: MessageUsage | null): { total: number; label: string } | null {
  if (!usage) return null
  const output = usage.output_tokens ?? usage.outputTokens
  const input = usage.input_tokens ?? usage.inputTokens
  const total = usage.total_tokens ?? usage.totalTokens
  if (output != null && input != null) {
    return {
      total: input + output,
      label: `↑${formatTokensK(input)} ↓${formatTokensK(output)}`,
    }
  }
  if (total != null) return { total, label: `${formatTokensK(total)} tokens` }
  if (output != null) return { total: output, label: `↓${formatTokensK(output)}` }
  return null
}

export const AssistantMessageMeta = memo(function AssistantMessageMeta({
  readOnly = false,
  conversationId,
  content,
  reasoning,
  timestamp,
  durationMs,
  estimatedDuration,
  runEntry,
  streamOutcome,
  usage,
  onRegenerate,
  onReplyWithModel,
  replyOccupiedModels = [],
  onFork,
  onSaveToNote,
}: AssistantMessageMetaProps) {
  const t = useT()
  const lang = useLang()
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  // 优先显示 provider 报告的真实用量；provider 不报时回落到 chars 估算（带 ~ 前缀）。
  const { tokenLabel, output, estimated } = useMemo(() => {
    const realUsage = realUsageTokens(usage)
    const reported = usage?.output_tokens ?? usage?.outputTokens
    const tokens = reported ?? (estimateTokens(content) + (reasoning ? estimateTokens(reasoning) : 0))
    return {
      tokenLabel: realUsage?.label ?? `~${formatTokensK(tokens)} tokens`,
      output: tokens,
      estimated: reported == null,
    }
  }, [content, reasoning, usage])
  const speed = durationMs && durationMs > 0 ? output * 1000 / durationMs : 0

  const handleCopy = async () => {
    const ok = await copyToClipboard(content)
    if (!ok) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  const handleSaveToNote = async () => {
    if (!onSaveToNote) return
    const ok = await Promise.resolve(onSaveToNote())
    if (!ok) return
    setSaved(true)
    window.setTimeout(() => setSaved(false), 2000)
  }

  const runEntryLabel = runEntry === 'regenerate' ? t.chatMsgRegenerated : null
  const streamOutcomeLabel =
    streamOutcome === 'error'
        ? t.chatMsgStreamError
        : streamOutcome === 'interrupted'
          ? t.chatMsgStreamInterrupted
          : null

  return (
    // 统计常驻，操作按钮的悬停显隐由祖先 MessageBubble 维护的 `data-msg-hovered` DOM 属性 + CSS
    // （index.css 的 `[data-msg-hovered] .msg-hover-reveal`）驱动，不走 React state
    // ——滚动时消息从光标下滑过会连环触发 enter/leave，走 state 会整棵气泡重渲。
    // focus-within 兜住键盘导航（Tab 到按钮时行必须可见）。字号 11px、按钮 xs。
    // [will-change:opacity] 把本行提升为独立合成层：WKWebView 对非合成层的 opacity
    // 变化存在重绘失效（探针实测 computed opacity 已到 0、屏幕上旧画面滞留）；合成层
    // 的 opacity 由合成器每帧应用，不走重绘路径。**别删**——删了显隐在 macOS 上会
    // 间歇性卡在可见。
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums text-neutral-500">
      {timestamp > 0 && <span className="shrink-0">{formatAssistantMessageTime(timestamp)}</span>}
      <TokenSpeed rate={speed} lang={lang} estimated={estimated || estimatedDuration} />
      <span className="whitespace-nowrap text-neutral-400">{tokenLabel}</span>
      {runEntryLabel && <span className="shrink-0">{runEntryLabel}</span>}
      {streamOutcomeLabel && <span className="shrink-0">{streamOutcomeLabel}</span>}
      <div
        className="msg-hover-reveal flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-neutral-400 opacity-0 transition-opacity duration-[var(--kv-dur-fast)] ease-[var(--kv-ease-out)] [will-change:opacity] focus-within:opacity-100 dark:text-neutral-500"
      >
        <div className="flex items-center gap-0.5">
          <IconButton
            size="xs"
            onClick={() => void handleCopy()}
            label={copied ? t.chatMessageCopied : t.chatMessageCopy}
          >
            {copied ? <Check size={13} strokeWidth={2} className="chat-motion-pop" /> : <Copy size={13} strokeWidth={2} />}
          </IconButton>
          {!readOnly && <><IconButton
            size="xs"
            onClick={() => void handleSaveToNote()}
            disabled={!onSaveToNote}
            label={saved ? t.chatMsgSavedToNote : t.chatMsgSaveToNote}
          >
            {saved ? <Check size={13} strokeWidth={2} className="chat-motion-pop" /> : <NotebookPen size={13} strokeWidth={2} />}
          </IconButton>
          <IconButton
            size="xs"
            onClick={onRegenerate}
            disabled={!onRegenerate}
            label={t.chatMsgRegenerate}
          >
            <RotateCcw size={13} strokeWidth={2} />
          </IconButton>
          {onReplyWithModel && (
            <ReplyWithModelButton
              occupied={replyOccupiedModels}
              onSelect={onReplyWithModel}
            />
          )}
          <ForkMessageButton onFork={onFork} />
          <SendToGroupButton conversationId={conversationId} content={content} /></>}
        </div>
      </div>
    </div>
  )
})
