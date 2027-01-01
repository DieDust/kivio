import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageList } from './MessageList'
import { reset, setCoarse } from './streamingStore'

afterEach(() => act(() => {
  reset()
  setCoarse({ streamError: '' })
}))

it.each([
  ['Goal mode does not support Orchestrate in this version', 'unknown', '调用失败'],
  ['Failed to generate response', 'unknown', '调用失败'],
  ['context deadline exceeded', 'timeout', '超时 / 连接中断'],
  ['DEADLINE_EXCEEDED', 'timeout', '超时 / 连接中断'],
  ['request timed out', 'timeout', '超时 / 连接中断'],
  ['maximum context length exceeded', 'context_overflow', '上下文超长'],
  ['context_length_exceeded', 'context_overflow', '上下文超长'],
  ['Your input exceeds the context window of this model', 'context_overflow', '上下文超长'],
  ['上下文超出模型窗口', 'context_overflow', '上下文超长'],
  ['Context provider returned an invalid response', 'unknown', '调用失败'],
  ['unsupported parameter: context window size', 'unknown', '调用失败'],
  ['HTTP 429: context request hit tokens per minute', 'rate_limited', '限流 / 配额'],
  ['Rate limit exceeded', 'rate_limited', '限流 / 配额'],
  ['rate_limit_exceeded', 'rate_limited', '限流 / 配额'],
  ['rate-limited', 'rate_limited', '限流 / 配额'],
  ['HTTP 429: Too Many Requests', 'rate_limited', '限流 / 配额'],
  ['quota exceeded', 'rate_limited', '限流 / 配额'],
  ['请求被限流', 'rate_limited', '限流 / 配额'],
])('shows the correct error category for %s', (error, kind, label) => {
  act(() => setCoarse({ streamError: error }))
  render(<MessageList conversationId="error-category" messages={[]} />)
  expect(screen.getByRole('status')).toHaveAttribute('data-degraded-kind', kind)
  expect(screen.getByText(label)).toBeVisible()
  expect(screen.getByText(error)).toBeVisible()
})

const failedReply = {
  id: 'failed', role: 'assistant' as const, content: '', timestamp: 2,
  degraded: { kind: 'rate_limited', reason: '模型服务限流', detail: '429 Too Many Requests', text: 'raw 429', totalToolCalls: null },
}

it('shows a single current error even when the conversation also records a failure', () => {
  act(() => setCoarse({ streamError: 'HTTP 429: Too Many Requests' }))
  render(<MessageList conversationId="failed-once" messages={[failedReply]} />)
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getByText('HTTP 429: Too Many Requests')).toBeVisible()
})

it('shows the saved provider failure when the send also reports it', () => {
  const detail = 'Our servers are currently overloaded.'
  act(() => setCoarse({ streamError: detail }))
  const failed = { ...failedReply, stream_outcome: 'error', degraded: {
    kind: 'provider_unavailable', reason: '模型服务暂时不可用，请稍后重试。', detail, text: '',
  } }
  render(<MessageList conversationId="exhausted-retries" messages={[failed]} />)
  const card = screen.getByRole('status')
  expect(card).toHaveAttribute('data-degraded-kind', 'provider_unavailable')
  expect(card).toHaveTextContent(detail)
  expect(screen.getAllByText(detail)).toHaveLength(1)
})

it.each([
  { streaming: true, streamFrozen: false },
  { streaming: false, streamFrozen: true },
])('lets the failure card retry while the stream view is $streaming / $streamFrozen', (previewState) => {
  const detail = 'This model is currently experiencing high demand. Please try again later. (UNAVAILABLE)'
  act(() => setCoarse({ ...previewState, streamError: detail }))
  const retryFailed = vi.fn(async () => {})
  render(<MessageList conversationId="retry-unavailable" onRetryMessage={retryFailed} messages={[
    { id: 'question', role: 'user', content: '问题', timestamp: 1 },
  ]} />)
  expect(screen.getByRole('status')).toHaveTextContent(detail)
  const retry = screen.getByRole('button', { name: '重试' })
  expect(retry).toBeEnabled()
  fireEvent.click(retry)
  expect(retryFailed.mock.calls).toEqual([['question', 'question']])
})

it('does not offer a whole-turn retry when another model answered successfully', () => {
  render(<MessageList conversationId="group-failure" onRetryMessage={async () => {}} messages={[
    { id: 'question', role: 'user', content: '问题', timestamp: 1, group_id: 'group' },
    { id: 'answer', role: 'assistant', content: '另一个模型的回答', timestamp: 2, group_id: 'group' },
    { ...failedReply, timestamp: 3, group_id: 'group' },
  ]} />)
  expect(screen.getByRole('status')).toHaveTextContent(failedReply.degraded.detail)
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
})

it('keeps the partial answer and removes its failure card on the next send', () => {
  const partial = { ...failedReply, content: '已经生成的回答', segments: [
    { id: 'partial', kind: 'text' as const, phase: 'partial_answer' as const, order: 0, text: '已经生成的回答' },
    { id: 'error-copy', kind: 'text' as const, phase: 'plain' as const, order: 1, text: failedReply.degraded.text },
  ] }
  const next = { id: 'u2', role: 'user' as const, content: '继续', timestamp: 3 }
  const { rerender } = render(<MessageList conversationId="partial-continue" messages={[partial]} />)
  expect(screen.getByRole('status')).toHaveTextContent(partial.degraded.reason)
  rerender(<MessageList conversationId="partial-continue" messages={[partial, next]} />)
  expect(screen.getByText(partial.content)).toBeVisible()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByText(failedReply.degraded.text)).toBeNull()
})

it('shows queued input immediately in the transcript and reconciles a delivered record once', () => {
  const pending = [{ id: 'q1', content: '就是 codex 占用什么的', attachments: [], steering: false }]
  const { container, rerender } = render(<MessageList conversationId="steering" messages={[]} pendingInjections={pending} />)
  const text = screen.getByText(pending[0].content)
  expect(text).toBeVisible()
  expect(text.closest('.chat-scroll-viewport')).not.toBeNull()
  expect(text.closest('.chat-user-bubble')).not.toBeNull()
  expect(container.querySelector('.animate-spin')).toBeNull()
  const delivered = [{
    id: 'assistant', role: 'assistant' as const, content: '收到', timestamp: 1,
    tool_calls: [{ id: 'steer-q1', name: 'user_steer', source: 'native' as const, status: 'completed' as const,
      structured_content: { type: 'user_steer', steer_id: 'q1', text: pending[0].content } }],
    segments: [
      { id: 's1', kind: 'tool' as const, phase: 'tool_loop' as const, order: 0, tool_call_id: 'steer-q1' },
      { id: 's2', kind: 'text' as const, phase: 'synthesis' as const, order: 1, text: '收到' },
    ],
  }]
  // The display event may arrive before the queue confirmation.
  rerender(<MessageList conversationId="steering" messages={delivered} pendingInjections={pending} />)
  expect(screen.getAllByText(pending[0].content)).toHaveLength(1)
  rerender(<MessageList conversationId="steering" messages={delivered} pendingInjections={[]} />)
  expect(screen.getAllByText(pending[0].content)).toHaveLength(1)
})

it('shows a visible retry button below an external CLI failure and hides it once the user sends a follow-up', () => {
  const retryFailed = vi.fn(async () => {})
  const question = { id: 'u1', role: 'user' as const, content: '第一。检查整个架构', timestamp: 1 }
  const cliError = {
    id: 'a1',
    role: 'assistant' as const,
    content: 'Antigravity CLI 连接或握手超时，本轮消息尚未发出。',
    timestamp: 2,
    stream_outcome: 'error',
  }
  const { rerender } = render(
    <MessageList conversationId="cli-retry" onRetryMessage={retryFailed} messages={[question, cliError]} />,
  )
  const retry = screen.getByRole('button', { name: '重试' })
  expect(retry).toBeVisible()
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(retry)
  expect(retryFailed.mock.calls).toEqual([['u1', 'a1']])

  rerender(
    <MessageList
      conversationId="cli-retry"
      onRetryMessage={retryFailed}
      messages={[question, cliError, { id: 'u2', role: 'user', content: '继续', timestamp: 3 }]}
    />,
  )
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
})

it('continues a legacy model-step pause over a generic terminal error without regeneration', () => {
  const question = { id: 'u', role: 'user' as const, content: 'original', timestamp: 1 }
  const failed = {
    ...failedReply, stream_outcome: 'error',
    degraded: { kind: 'unknown', reason: 'Agent model step limit exceeded', text: '' },
    tool_calls: [
      { id: 'a', source: 'native', name: 'user_steer', structured_content: { type: 'user_steer', steer_id: 'one', text: 'first correction' } },
      { id: 'b', source: 'native', name: 'user_follow_up', structured_content: { type: 'user_follow_up', follow_up_id: 'two', text: 'second addition' } },
    ].map(call => ({ ...call, source: 'native' as const, status: 'completed' as const })),
    segments: ['a', 'b'].map((id, order) => ({ id, kind: 'tool' as const, phase: 'tool_loop' as const, order, tool_call_id: id })),
  }
  const retry = vi.fn(async () => {})
  const regenerate = vi.fn(async () => {})
  act(() => setCoarse({ streamError: '回复生成失败，请稍后重试。' }))
  const { rerender } = render(<MessageList conversationId="retry-tail" messages={[question, failed]}
    onRetryMessage={retry} onRegenerateMessage={regenerate} />)
  expect(screen.getByRole('status')).toHaveAttribute('data-degraded-kind', 'model_step_limit')
  expect(screen.queryByText('回复生成失败，请稍后重试。')).toBeNull()
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '继续' }))
  expect(retry).toHaveBeenCalledWith('u', 'failed')
  expect(regenerate).not.toHaveBeenCalled()
  act(() => setCoarse({ streamError: '' }))
  rerender(<MessageList conversationId="retry-tail" messages={[question, failed,
    { id: 'ok', role: 'assistant', content: 'done', timestamp: 3 },
  ]} />)
  expect(screen.getByText('first correction')).toBeVisible()
  expect(screen.getByText('second addition')).toBeVisible()
  expect(screen.queryByRole('button', { name: '继续' })).toBeNull()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
})

it('does not echo the generic error twice when the host provides no details', () => {
  act(() => setCoarse({ streamError: '回复生成失败，请稍后重试。' }))
  render(<MessageList conversationId="no-detail" messages={[]} />)
  expect(screen.getByRole('status')).toHaveTextContent('没有收到具体错误信息')
  expect(screen.queryByText('回复生成失败，请稍后重试。')).toBeNull()
})

it.each(['background_wait', 'progress_paused', 'model_step_limit', 'tool_loop'])('offers Continue only for the current %s pause', kind => {
  const resume = vi.fn(async () => {})
  const regenerate = vi.fn(async () => {})
  const question = { id: 'u', role: 'user' as const, content: '检查', timestamp: 1 }
  const pause = {
    id: 'paused', role: 'assistant' as const, content: '已保存的部分结果', timestamp: 2,
    stream_outcome: 'completed', degraded: { kind, reason: 'pause', text: '' },
  }
  const view = (messages: (typeof question | typeof pause)[]) => (
    <MessageList conversationId="paused" messages={messages} onRetryMessage={resume} onRegenerateMessage={regenerate} />
  )
  const { rerender } = render(view([question, pause]))
  expect(screen.getByText(pause.content)).toBeVisible()
  expect(screen.getByRole('status')).toHaveAttribute('data-degraded-kind', kind)
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '继续' }))
  expect(resume).toHaveBeenCalledWith('u', 'paused')
  expect(regenerate).not.toHaveBeenCalled()
  rerender(view([question, pause, { ...question, id: 'new', content: '改用另一种方法', timestamp: 3 }]))
  expect(screen.queryByRole('button', { name: '继续' })).toBeNull()
})
