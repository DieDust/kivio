import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AssistantMessageMeta } from './AssistantMessageMeta'
import { TokenSpeed } from './TokenSpeed'

describe('AssistantMessageMeta', () => {
  it('reveals the time, output-only average, tokens and actions together on hover or focus', () => {
    const view = render(<AssistantMessageMeta content="answer" timestamp={1700000000000} durationMs={4000}
      usage={{ input_tokens: 500, output_tokens: 50, total_tokens: 550 }} />)
    const speed = screen.getByText('平均 12.5 tokens/sec')
    const reveal = speed.closest('.msg-hover-reveal')
    expect(reveal).toHaveClass('opacity-0', 'focus-within:opacity-100')
    expect(reveal).toContainElement(screen.getByText('↑500 ↓50'))
    expect(reveal).toContainElement(screen.getAllByRole('button')[0])
    expect(reveal).toBe(view.container.firstElementChild)
    view.rerender(<AssistantMessageMeta content="answer" timestamp={0} durationMs={5000}
      usage={{ outputTokens: 1 }} />)
    expect(screen.getByText('平均 0.2 tokens/sec')).toBeVisible()
    view.rerender(<AssistantMessageMeta content="回答" reasoning="思考" timestamp={0} durationMs={2000}
      usage={{ totalTokens: 3000 }} />)
    expect(screen.getByText('平均 ~2.0 tokens/sec')).toBeVisible()
    for (const durationMs of [0, -100, NaN, Infinity, undefined]) {
      view.rerender(<AssistantMessageMeta content="回答" timestamp={0} durationMs={durationMs} />)
      expect(screen.queryByText(/tokens\/s/)).toBeNull()
    }
    view.rerender(<AssistantMessageMeta content="回答" timestamp={0} durationMs={2000} usage={{ outputTokens: 0 }} />)
    expect(screen.queryByText(/tokens\/s/)).toBeNull()
  })

  it('does not expose a delete action in the message footer', () => {
    render(
      <AssistantMessageMeta
        content="answer"
        timestamp={Date.now()}
        onRegenerate={vi.fn()}
        onFork={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: '删除' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新生成' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '换模型回答' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '建分支' })).toBeInTheDocument()
  })

  it('exposes reply-with-model when a handler is provided', () => {
    render(
      <AssistantMessageMeta
        content="answer"
        timestamp={Date.now()}
        onRegenerate={vi.fn()}
        onReplyWithModel={vi.fn()}
        onFork={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '换模型回答' })).toBeInTheDocument()
  })

  it('omits the approximate tilde when TokenSpeed displays <0.1 tokens/sec', () => {
    const view = render(<TokenSpeed rate={0.04} lang="en" live />)
    expect(screen.getByText('<0.1 tokens/sec')).toBeVisible()
    expect(screen.queryByText(/~<0\.1/)).toBeNull()
    view.rerender(<TokenSpeed rate={0.04} lang="zh" estimated />)
    expect(screen.getByText('平均 <0.1 tokens/sec')).toBeVisible()
    expect(screen.queryByText(/~<0\.1/)).toBeNull()
  })
})
