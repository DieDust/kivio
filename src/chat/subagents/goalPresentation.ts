import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { draftKey, getComposerDraft, subscribeComposerDraft, updateComposerDraft, type DraftTarget } from '../composerDraft'
import { findComposerCommands } from '../composer/slashCommands'
import type { ChatMessage, GoalState } from '../types'

const goalCommands = [{ slash: '/goal' }]

export function isPersistentDraft(text: string): boolean {
  return /^\s*\/persistent(?:\s|$)/i.test(text)
}

export function hasPersistentRequest(messages: readonly ChatMessage[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i]
    if (item.role === 'user') return isPersistentDraft(item.content)
  }
  return false
}

export type PersistentPicker = {
  active: boolean
  running: boolean
  selected: boolean
  toggle: () => void
  onSent: () => void
}

/** Only the next send is armed. The provider's thinking level stays untouched. */
export function useComposerMode(
  conversationId: string | null | undefined,
  target: DraftTarget | undefined,
  available: boolean,
  running: boolean,
) {
  const key = draftKey(conversationId, undefined, target)
  const snapshot = useCallback(() => {
    const input = getComposerDraft(key)?.input ?? ''
    if (isPersistentDraft(input)) return 'persistent'
    if (findComposerCommands(input, goalCommands).length) return 'goal'
    return null
  }, [key])
  const command = useSyncExternalStore(subscribeComposerDraft, snapshot)
  const [armed, arm] = useState<string | null>(null)
  const enabled = available && command !== 'goal'
  const selected = enabled && !command && !running && armed === key
  useEffect(() => {
    if (!selected) arm(null)
  }, [selected, key])
  const persistent = useMemo<PersistentPicker | undefined>(() => {
    if (!enabled) return undefined
    return {
      active: running || selected || command === 'persistent',
      running,
      selected,
      onSent: () => arm(current => current === key ? null : current),
      toggle: () => {
        if (running) return
        if (command !== 'persistent') {
          arm(selected ? null : key)
          return
        }
        // A manually typed command and the picker share the same off switch.
        updateComposerDraft(key, draft => {
          const prefix = draft.input.match(/^\s*\/persistent(?:\s+|$)/i)?.[0]
          if (!prefix) return draft
          return {
            ...draft,
            input: draft.input.slice(prefix.length),
            attachments: draft.attachments.map(item => item.offset == null
              ? item : { ...item, offset: Math.max(0, item.offset - prefix.length) }),
          }
        })
      },
    }
  }, [key, enabled, command, running, selected])
  return { goalDraft: !!command, persistent }
}

export function goalCompletedAt(goal: GoalState): number | undefined {
  if (goal.status !== 'completed') return undefined
  // Older saved goals predate the dedicated completion timestamp.
  return goal.completed_at ?? goal.completedAt ?? goal.updated_at ?? goal.updatedAt
}

/** Keep the completion receipt until the next user turn, without deleting Goal history. */
export function composerGoal(
  goal: GoalState | null | undefined,
  messages: readonly Pick<ChatMessage, 'id' | 'role' | 'timestamp'>[],
): GoalState | undefined {
  if (!goal) return undefined
  if (goal.status !== 'completed' && goal.status !== 'cancelled') return goal
  const completionMessageId = goal.completed_message_id ?? goal.completedMessageId
  const completionIndex = completionMessageId
    ? messages.findIndex((message) => message.id === completionMessageId)
    : -1
  if (completionIndex >= 0) {
    return messages.slice(completionIndex + 1).some((message) => message.role === 'user')
      ? undefined : goal
  }
  const finishedAt = goalCompletedAt(goal) ?? goal.updated_at ?? goal.updatedAt
  return finishedAt != null && messages.some((message) => message.role === 'user' && message.timestamp > finishedAt)
    ? undefined : goal
}
