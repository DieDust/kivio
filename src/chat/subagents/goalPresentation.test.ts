// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { getComposerDraft, setComposerDraft } from '../composerDraft'
import { describe, expect, it } from 'vitest'
import type { GoalState } from '../types'
import { createChatExecutionOwner } from '../chatExecutionOwner'
import { composerGoal, goalCompletedAt, hasPersistentRequest, persistentRestriction, useComposerMode } from './goalPresentation'

const goal: GoalState = {
  id: 'g', version: 1, objective: '检查商品', status: 'completed', criteria: [],
  completed_at: 100, completed_message_id: 'result', updated_at: 110,
}
const messages = [
  { id: 'request', role: 'user' as const, timestamp: 90 },
  { id: 'result', role: 'assistant' as const, timestamp: 95 },
]

describe('useComposerMode', () => {
  it('disarms the picker on navigation, incompatible modes and explicit goals', () => {
    const a = { id: 'persistent-first', available: true }
    const { result, rerender } = renderHook(
      ({ id, available }) => useComposerMode(id, undefined, available, false), { initialProps: a })
    act(() => result.current.persistent!.toggle())
    expect(result.current.persistent?.selected).toBe(true)
    rerender({ ...a, id: 'persistent-second' })
    expect(result.current.persistent?.selected).toBe(false)
    rerender(a)
    expect(result.current.persistent?.selected).toBe(false)
    act(() => result.current.persistent!.toggle())
    rerender({ ...a, available: false })
    expect(result.current.persistent).toBeUndefined()
    rerender(a)
    expect(result.current.persistent?.selected).toBe(false)
    act(() => setComposerDraft(a.id, { input: '/goal check', quotes: [], attachments: [] }))
    expect(result.current.persistent).toMatchObject({ active: false, restriction: 'chatPersistentGoalDraft' })
    expect(result.current.goalDraft).toBe(true)
  })

  it('follows an uncommitted request across chats and restores normal effort after settlement', () => {
    const owner = createChatExecutionOwner()
    const a = 'persistent-running'
    const b = 'persistent-idle'
    const stored = [{ id: 'old', role: 'user' as const, content: 'previous turn', timestamp: 1 }]
    const { result, rerender } = renderHook((id: string) => useComposerMode(
      id, undefined, true, owner.snapshot(id).inFlight && hasPersistentRequest(owner.overlayMessages(id, stored)),
      undefined, owner.snapshot(id).startedAt,
    ), { initialProps: a })
    act(() => result.current.persistent!.toggle())
    act(() => {
      owner.begin({ conversationId: a, kind: 'send', startedAt: 100,
        optimistic: { content: '/persistent check', attachments: [] } })
      result.current.persistent!.onSent()
    })
    expect(result.current.persistent).toMatchObject({ active: true, running: true, selected: false })
    rerender(b)
    expect(result.current.persistent?.active).toBe(false)
    rerender(a)
    expect(result.current.persistent?.running).toBe(true)
    expect(result.current.persistent?.startedAt).toBe(100)
    owner.observe({ kind: 'drop', conversationId: a })
    rerender(a)
    expect(result.current.persistent).toMatchObject({ active: false, running: false, selected: false })
    stored[0].content = '/persistent old'
    owner.begin({ conversationId: a, kind: 'send', startedAt: 200,
      optimistic: { content: 'ordinary turn', attachments: [] } })
    rerender(a)
    expect(result.current.persistent?.active).toBe(false)
    owner.observe({ kind: 'drop', conversationId: a })
  })

  it('keeps a restricted picker visible and never arms a send behind an unfinished goal', () => {
    const { result, rerender } = renderHook((unfinished: boolean) => useComposerMode(
      'persistent-restrict', undefined, true, false, persistentRestriction(unfinished, false, 1),
    ), { initialProps: false })
    act(() => result.current.persistent!.toggle())
    rerender(true)
    expect(result.current.persistent).toMatchObject({ active: false, selected: false, restriction: 'chatPersistentGoal' })
    act(() => result.current.persistent!.toggle())
    rerender(false)
    expect(result.current.persistent?.selected).toBe(false)
    expect(result.current.persistent?.restriction).toBeUndefined()
    expect(persistentRestriction(false, true, 1)).toBe('chatPersistentPlan')
    expect(persistentRestriction(false, false, 2)).toBe('chatPersistentMultiple')
  })

  it('mirrors a typed command and removes only the prefix, preserving image positions and quotes', () => {
    const id = 'persistent-explicit'
    const prefix = '  /Persistent  '
    setComposerDraft(id, { input: prefix + 'verify', quotes: ['quoted'],
      attachments: [{ id: 'file', type: 'image', path: 'picture.png', name: 'picture.png', offset: prefix.length + 2 }] })
    const { result } = renderHook(() => useComposerMode(id, undefined, true, false))
    expect(result.current.persistent).toMatchObject({ active: true, selected: false })
    act(() => result.current.persistent!.toggle())
    expect(result.current.persistent?.active).toBe(false)
    expect(getComposerDraft(id)).toMatchObject({ input: 'verify', quotes: ['quoted'], attachments: [{ offset: 2 }] })
  })
})

describe('composerGoal', () => {
  it('keeps the completed receipt until a new user turn, including a same-second send', () => {
    expect(composerGoal(goal, messages)).toBe(goal)
    expect(composerGoal(goal, [...messages, { id: 'next', role: 'user', timestamp: 100 }])).toBeUndefined()
    expect(goal.status).toBe('completed')
  })

  it('does not hide the receipt for assistant summaries or system progress', () => {
    expect(composerGoal(goal, [...messages, { id: 'summary', role: 'assistant', timestamp: 120 }])).toBe(goal)
  })

  it.each(['active', 'verifying', 'waiting', 'paused', 'blocked'] as const)('keeps %s goals during follow-up input', (status) => {
    const current = { ...goal, status }
    expect(composerGoal(current, [...messages, { id: 'next', role: 'user', timestamp: 200 }])).toBe(current)
  })

  it('handles protocol casing and persisted state identically after reopening a window', () => {
    const eventGoal = { ...goal, completed_at: undefined, completed_message_id: undefined,
      completedAt: 100, completedMessageId: 'result' }
    const history = [...messages, { id: 'next', role: 'user' as const, timestamp: 100 }]
    expect(composerGoal(eventGoal, history)).toBeUndefined()
    expect(composerGoal(JSON.parse(JSON.stringify(goal)), history)).toBeUndefined()
  })

  it('supports old completed goals and cancelled goals using their saved end time', () => {
    for (const status of ['completed', 'cancelled'] as const) {
      const legacy = { ...goal, status, completed_at: undefined, completed_message_id: undefined }
      expect(composerGoal(legacy, messages)).toBe(legacy)
      expect(composerGoal(legacy, [...messages, { id: 'next', role: 'user', timestamp: 120 }])).toBeUndefined()
    }
    expect(composerGoal(undefined, messages)).toBeUndefined()
  })

  it('uses completion time independently of later progress updates', () => {
    expect(goalCompletedAt(goal)).toBe(100)
    expect(goalCompletedAt({ ...goal, completed_at: undefined })).toBe(110)
    expect(goalCompletedAt({ ...goal, status: 'active' })).toBeUndefined()
  })
})
