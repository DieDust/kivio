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

/** Only unsupported runtimes omit the picker. Explain temporary restrictions in place. */
export function persistentRestriction(unfinishedGoal: boolean, plan: boolean, modelCount: number) {
  if (unfinishedGoal) return 'chatPersistentGoal' as const
  if (plan) return 'chatPersistentPlan' as const
  if (modelCount > 1) return 'chatPersistentMultiple' as const
}

export type PersistentPicker = {
  active: boolean
  running: boolean
  startedAt?: number | null
  selected: boolean
  restriction?: ReturnType<typeof persistentRestriction> | 'chatPersistentGoalDraft'
  toggle: () => void
  onSent: () => void
}

/** Only the next send is armed. The provider's thinking level stays untouched. */
export function useComposerMode(
  conversationId: string | null | undefined,
  target: DraftTarget | undefined,
  available: boolean,
  running: boolean,
  restriction?: ReturnType<typeof persistentRestriction>,
  startedAt?: number | null,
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
  const blocked = restriction ?? (command === 'goal' && !running ? 'chatPersistentGoalDraft' : undefined)
  const selected = available && !blocked && !command && !running && armed === key
  useEffect(() => {
    if (!selected) arm(null)
  }, [selected, key])
  const persistent = useMemo<PersistentPicker | undefined>(() => {
    if (!available) return undefined
    return {
      active: running || selected || (!blocked && command === 'persistent'),
      running,
      startedAt: running ? startedAt : undefined,
      selected,
      restriction: running ? undefined : blocked,
      onSent: () => arm(current => current === key ? null : current),
      toggle: () => {
        if (running || blocked) return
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
  }, [key, available, blocked, command, running, selected, startedAt])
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
