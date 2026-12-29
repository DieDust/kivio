import { Profiler } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageBubble } from './MessageBubble'
import { ChatMarkdown } from './ChatMarkdown'
import { MessageList } from './MessageList'
import { chatApi } from './api'
import {
  clearComposerPluginsLocal,
  composerPluginScopeKey,
  setComposerPluginsLocal,
} from './composer/composerPluginsStore'
import { ExternalSubagentRuntimeContext } from './subagents/externalSubagentMember'
import { createLongRunningChatFixture } from './performanceFixtures'
import { createStreamPreviewOwner } from './streamPreviewOwner'
import type { CitationView } from './citations'
import * as attachmentPreview from './attachmentPreview'
import { kivioMcpInvocation } from './centers/kivioMcpTool'
import { mcpActionReceipt } from './centers/mcpActionReceipts'
import type { ChatMessage, ToolCallRecord } from './types'

const markdownRender = vi.hoisted(() => vi.fn())
const reasoningRender = vi.hoisted(() => vi.fn())
vi.mock('./ReasoningBlock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ReasoningBlock')>()
  return { ...actual, ReasoningBlock: (props: React.ComponentProps<typeof actual.ReasoningBlock>) => {
    reasoningRender(props)
    return <actual.ReasoningBlock {...props} />
  } }
})
vi.mock('streamdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('streamdown')>()
  return {
    ...actual,
    Block: (props: React.ComponentProps<typeof actual.Block>) => {
      markdownRender(props.content)
      return <actual.Block {...props} />
    },
  }
})

function longRun(): ChatMessage {
  return {
    id: 'long-run', role: 'assistant', timestamp: 1, content: 'Current',
    segments: [
      ...Array.from({ length: 30 }, (_, index) => ({
        id: `text-${index}`, kind: 'text' as const, phase: 'tool_loop' as const,
        order: index, text: `Completed step ${index}.`,
      })),
      { id: 'active', kind: 'text', phase: 'tool_loop', order: 30, text: 'Current' },
    ],
  }
}

const source: ToolCallRecord = {
  id: 'search', name: 'web_search', status: 'completed',
  structured_content: { citations: [{ title: 'Original source', url: 'https://example.com/old' }] },
}

describe('live message Markdown render boundary', () => {
  beforeEach(() => markdownRender.mockClear())

  it('keeps settled reasoning out of unrelated text and tool updates while retaining live state changes', () => {
    const tool: ToolCallRecord = { id: 'read', name: 'read', status: 'running', result_preview: 'before' }
    const message: ChatMessage = { ...longRun(), tool_calls: [tool], segments: [
      { id: 'thought', kind: 'reasoning', order: 29, phase: 'tool_loop', text: 'Completed thought' },
      ...longRun().segments!,
    ] }
    const { rerender } = render(<MessageBubble message={message} messageStreaming reasoningDurationMs={2000} />)
    fireEvent.click(screen.getByRole('button', { name: /Thought/ }))
    reasoningRender.mockClear()
    const next = { ...message, segments: message.segments!.map(segment => segment.id === 'active'
      ? { ...segment, text: 'Current next' } : segment) }
    rerender(<MessageBubble message={next} messageStreaming reasoningDurationMs={2000} />)
    expect(screen.getByText('Current next')).toBeVisible()
    expect(reasoningRender).not.toHaveBeenCalled()
    rerender(<MessageBubble message={{ ...next, tool_calls: [{ ...tool, result_preview: 'after' }] }} messageStreaming reasoningDurationMs={2000} />)
    expect(reasoningRender).not.toHaveBeenCalled()
    rerender(<MessageBubble message={next} messageStreaming reasoningDurationMs={3000} />)
    expect(reasoningRender).toHaveBeenCalledTimes(1)
    expect(reasoningRender.mock.calls[0][0].durationMs).toBe(3000)
  })

  it('keeps the inspected thought visible as new segments arrive and folds Work on completion', () => {
    const thought = { id: 'thought', kind: 'reasoning' as const, order: 0, phase: 'tool_loop' as const, text: 'First line\nLatest thought' }
    const message: ChatMessage = { id: 'thinking', role: 'assistant', timestamp: 1, content: '', segments: [thought] }
    const { rerender } = render(<MessageBubble message={message} messageStreaming reasoningStreaming />)
    expect(screen.getByText('Thinking…')).toBeVisible()
    fireEvent.click(screen.getByTitle('展开完整思考'))
    const fullThought = screen.getByTestId('reasoning-text')
    const next: ChatMessage = { ...message, segments: [thought,
      { id: 'note', kind: 'text', phase: 'tool_loop', order: 1, text: 'Starting work' },
      { id: 'tool', kind: 'tool', phase: 'tool_loop', order: 2, tool_call_id: 'read' },
    ] }
    rerender(<MessageBubble message={next} messageStreaming reasoningStreaming />)
    expect(screen.queryByText('Thinking…')).toBeNull()
    expect(screen.getByText('Thought')).toBeVisible()
    expect(screen.getByTestId('reasoning-text')).toBe(fullThought)
    expect(fullThought).toBeVisible()
    rerender(<MessageBubble message={next} />)
    expect(screen.getByRole('button', { name: /^Worked/ })).toHaveAttribute('aria-expanded', 'false')
    expect(fullThought).not.toBeInTheDocument()
  })

  it('replaces missing tool records and updates the same tool ID without closing its details', () => {
    const message: ChatMessage = { id: 'tools', role: 'assistant', timestamp: 1, content: '', segments: [
      { id: 'tool', kind: 'tool', phase: 'tool_loop', order: 0, tool_call_id: 'call' },
    ] }
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    expect(screen.getByText('工具记录缺失 · call')).toBeVisible()
    const tool: ToolCallRecord = { id: 'call', name: 'fixture_check', status: 'running', result_preview: 'First output' }
    rerender(<MessageBubble message={{ ...message, tool_calls: [tool] }} messageStreaming />)
    expect(screen.queryByText('工具记录缺失 · call')).toBeNull()
    fireEvent.click(screen.getByText('fixture_check'))
    expect(screen.getByText('First output')).toBeVisible()
    rerender(<MessageBubble message={{ ...message, tool_calls: [{ ...tool, status: 'completed', result_preview: 'Updated output' }] }} messageStreaming />)
    expect(screen.getByText('Updated output')).toBeVisible()
    expect(screen.queryByText('First output')).toBeNull()
  })

  it('only renders the changed text segment when the active message grows', () => {
    const message = longRun()
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    markdownRender.mockClear()
    rerender(<MessageBubble message={{
      ...message, content: 'Current next',
      segments: message.segments!.map(segment => segment.id === 'active'
        ? { ...segment, text: 'Current next' } : segment),
    }} messageStreaming />)
    expect(screen.getByText('Current next')).toBeVisible()
    expect(markdownRender.mock.calls.map(([text]) => text)).toEqual(['Current next'])
  })

  it.each([false, true])('skips old Markdown when ordinary tool output changes (with citations=%s)', (withCitations) => {
    const tool: ToolCallRecord = { id: 'read', name: 'read', status: 'running', result_preview: 'before' }
    const message = { ...longRun(), tool_calls: [...(withCitations ? [source] : []), tool] }
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    markdownRender.mockClear()
    rerender(<MessageBubble message={{ ...message, tool_calls: [
      ...(withCitations ? [{ ...source }] : []), { ...tool, result_preview: 'after', status: 'completed' },
    ] }} messageStreaming />)
    expect(markdownRender).not.toHaveBeenCalled()
    expect(screen.getByText('Completed step 20.')).toBeVisible()
  })

  it('folds repeated source titles only after completion without rewriting the stored message', () => {
    const content = '结论[2]。\n\n参考：[1] 项目主页、[2] 分支文档、[3] 社区讨论。'
    const message: ChatMessage = {
      id: 'footer', role: 'assistant', timestamp: 1, content,
      tool_calls: [{ ...source, structured_content: {
        citations: [1, 2, 3].map(n => ({ title: 'Page ' + n, url: 'https://example.org/' + n })),
      } }],
    }
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    expect(screen.getByText(/参考：/)).toBeVisible()
    rerender(<MessageBubble message={message} />)
    expect(screen.queryByText(/参考：/)).toBeNull()
    expect(screen.getByText(/结论/)).toBeVisible()
    expect(screen.getByRole('button', { name: '来源 1' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '3 个来源' }))
    const list = screen.getByRole('list', { name: '引用来源' })
    expect(list).toHaveTextContent('1Page 2')
    expect(list).toHaveTextContent('2Page 1')
    expect(list).toHaveTextContent('3Page 3')
    expect(message.content).toBe(content)
  })

  it('keeps every numbered row in reading order while previewing only distinct origins and files', () => {
    const content = 'Check ' + Array.from({ length: 15 }, (_, i) => '[' + (i + 1) + ']').join(' ') + ' and `config.json`.'
    const message: ChatMessage = {
      id: 'long-sources', role: 'assistant', timestamp: 1, content,
      tool_calls: [{ ...source, structured_content: {
        citations: Array.from({ length: 15 }, (_, i) => ({
          title: 'Doc ' + (i + 1), url: 'https://site' + (i % 4) + '.example.org/' + i,
        })),
      } }],
    }
    const { container } = render(<MessageBubble message={message} />)
    const toggle = screen.getByRole('button', { name: '16 个来源' })
    expect(toggle.querySelectorAll('.kv-source-mark')).toHaveLength(3)
    expect(toggle.querySelector('[data-kind="file"]')).toBeInTheDocument()
    expect(container.querySelector('.kv-sources-list')).toBeNull()
    fireEvent.click(toggle)
    const list = screen.getByRole('list', { name: '引用来源' })
    const lines = within(list).getAllByRole('listitem')
    expect(lines).toHaveLength(16)
    expect(lines.map(row => row.querySelector('.kv-source-number')?.textContent))
      .toEqual(Array.from({ length: 16 }, (_, i) => String(i + 1)))
    expect(lines[15]).toHaveTextContent('config.json')
    expect(lines[15]).toHaveTextContent('正文提及')
    expect(list.querySelector('img, [title]')).toBeNull()
    const file = within(lines[15]).getByRole('button')
    act(() => file.focus())
    expect(screen.getByRole('dialog')).toHaveTextContent('config.json')
    act(() => file.blur())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows one source list after streaming and on reopen, even without a reference heading', () => {
    const content = '回答。\n\n[1] [Guide](https://example.org/guide) [2] [Pricing](https://example.org/pricing) [3] [README](https://example.org/readme)'
    const message: ChatMessage = {
      id: 'links', role: 'assistant', timestamp: 1, content,
      tool_calls: [{ ...source, structured_content: {
        citations: [1, 2, 3].map(n => ({ title: 'Unrelated ' + n, url: 'https://example.com/' + n })),
      } }],
    }
    const { rerender, unmount } = render(<MessageBubble message={message} messageStreaming />)
    expect(screen.queryByRole('button', { name: /个来源/ })).toBeNull()
    rerender(<MessageBubble message={message} />)
    expect(screen.queryByText('Pricing')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '3 个来源' }))
    const list = screen.getByRole('list', { name: '引用来源' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(list).toHaveTextContent('Guide')
    expect(list).toHaveTextContent('Pricing')
    expect(list).toHaveTextContent('README')
    expect(list).not.toHaveTextContent('Unrelated')
    unmount()
    render(<MessageBubble message={{ ...message }} />)
    expect(screen.getByRole('button', { name: '3 个来源' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Pricing')).toBeNull()
    expect(message.content).toBe(content)
  })

  it('uses the singular source label for a linked page and groups the final links in one place', () => {
    const content = '说明。\n\n## 参考来源\n- [Kivio](https://example.org/guide)'
    const message: ChatMessage = { id: 'single-source', role: 'assistant', timestamp: 1, content }
    render(<MessageBubble message={message} />)
    expect(screen.queryByText('参考来源')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '1 个来源' }))
    expect(screen.getByRole('list', { name: '引用来源' })).toHaveTextContent('Kivio')
  })

  it('lists only cited passages once after completion, aligning sparse inline markers with contiguous source numbers', () => {
    const text = 'See [2], [2] and [4]. `[1]` [3](https://example.org) [99]'
    const message: ChatMessage = {
      id: 'sources', role: 'assistant', timestamp: 1, content: text,
      tool_calls: [{ ...source, structured_content: {
        citations: [1, 2, 3, 4].map(n => ({ title: 'Page ' + n, url: 'https://example.org/' + n })),
      } }],
    }
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    expect(screen.queryByRole('button', { name: /个来源/ })).toBeNull()
    rerender(<MessageBubble message={message} />)
    const toggle = screen.getByRole('button', { name: '3 个来源' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    const list = screen.getByRole('list', { name: '引用来源' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(list).toHaveTextContent('example.org')
    expect(list).not.toHaveTextContent('Page 3')
    expect(Array.from(list.querySelectorAll('.kv-source-number'), el => el.textContent)).toEqual(['1', '2', '3'])
    expect(list).toHaveTextContent('1Page 2')
    expect(list).toHaveTextContent('2Page 4')
    expect(list).toHaveTextContent('3example.org')
    expect(screen.getAllByRole('button', { name: '来源 1' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: '来源 2' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '来源 4' })).toBeNull()
    fireEvent.click(toggle)
    expect(list).not.toBeInTheDocument()
  })

  it('refreshes old text when a citation arrives and when its source is replaced', () => {
    const message: ChatMessage = { id: 'cited', role: 'assistant', timestamp: 1, content: 'See [1].' }
    const { rerender } = render(<MessageBubble message={message} messageStreaming />)
    expect(screen.queryByRole('button', { name: '来源 1' })).toBeNull()
    markdownRender.mockClear()
    rerender(<MessageBubble message={{ ...message, tool_calls: [source] }} messageStreaming />)
    expect(markdownRender).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '来源 1' }))
    expect(within(screen.getByRole('dialog')).getByText('Original source')).toBeVisible()
    markdownRender.mockClear()
    rerender(<MessageBubble message={{ ...message, tool_calls: [{ ...source,
      structured_content: { citations: [{ title: 'Replacement source', url: 'https://example.com/new' }] },
    }] }} messageStreaming />)
    if (!screen.queryByRole('dialog')) fireEvent.click(screen.getByRole('button', { name: '来源 1' }))
    expect(within(screen.getByRole('dialog')).getByText('Replacement source')).toBeVisible()
    expect(within(screen.getByRole('dialog')).queryByText('Original source')).toBeNull()
    rerender(<MessageBubble message={message} messageStreaming />)
    expect(screen.queryByRole('button', { name: '来源 1' })).toBeNull()
  })

  it('skips equivalent artifact lists but refreshes a replacement with the same ID', async () => {
    const artifact = { id: 'chart', name: 'chart.png', mime_type: 'image/png', data_url: 'data:image/png;base64,AAAA' }
    const { rerender } = render(<ChatMarkdown content="![chart](chart.png)" artifacts={[artifact]} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('img')).toHaveAttribute('src', artifact.data_url)
    markdownRender.mockClear()
    rerender(<ChatMarkdown content="![chart](chart.png)" artifacts={[artifact]} />)
    expect(markdownRender).not.toHaveBeenCalled()
    const replacement = { ...artifact, data_url: 'data:image/png;base64,BBBB' }
    rerender(<ChatMarkdown content="![chart](chart.png)" artifacts={[replacement]} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('img')).toHaveAttribute('src', replacement.data_url)
  })

  it('updates late citation candidates inside a cached block without changing literal or code references', () => {
    const content = 'See [1], unknown [002], and `[1]`.'
    const { container, rerender } = render(<ChatMarkdown content={content} />)
    const paragraph = container.querySelector('p')
    const citations = new Map<number, CitationView>([[1, { n: 1, docName: 'Document', score: 1, text: 'First excerpt' }]])
    rerender(<ChatMarkdown content={content} citations={citations} />)
    expect(container.querySelector('p')).toBe(paragraph)
    expect(screen.getAllByRole('button', { name: '来源 1' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '来源 1' }))
    expect(screen.getByText('First excerpt')).toBeVisible()
    rerender(<ChatMarkdown content={content} citations={new Map([[1, { n: 1, docName: 'Document', score: 1, text: 'Revised excerpt' }]])} />)
    expect(screen.getByText('Revised excerpt')).toBeVisible()
    expect(screen.queryByText('First excerpt')).toBeNull()
    rerender(<ChatMarkdown content={content} />)
    expect(screen.queryByRole('button', { name: '来源 1' })).toBeNull()
    expect(container.querySelector('p')).toBe(paragraph)
    expect(container).toHaveTextContent('See [1], unknown [002], and [1].')
  })

  it('does not retain old pixels when a replacement file cannot be loaded', async () => {
    const loader = vi.spyOn(attachmentPreview, 'loadArtifactDataUrl').mockResolvedValue(null)
    try {
      const original = { id: 'chart', name: 'chart.png', mime_type: 'image/png', data_url: 'data:image/png;base64,AAAA' }
      const { rerender } = render(<ChatMarkdown content="![chart](chart.png)" artifacts={[original]} />)
      expect(screen.getByRole('img')).toHaveAttribute('src', original.data_url)
      const replacement = { id: 'chart', name: 'chart.png', mime_type: 'image/png', path: '/new/chart.png' }
      rerender(<ChatMarkdown content="![chart](chart.png)" artifacts={[replacement]} />)
      await act(async () => { await Promise.resolve() })
      expect(loader).toHaveBeenCalled()
      expect(screen.queryByRole('img')).toBeNull()
    } finally {
      loader.mockRestore()
    }
  })

  it('updates outline registration when its owner or callback changes', () => {
    const onChange = vi.fn()
    const nextOnChange = vi.fn()
    const outline = { ownerMessageId: 'first', sourceId: 'first-source', onChange }
    const { container, rerender } = render(<ChatMarkdown content="# Heading" outlineSource={outline} />)
    markdownRender.mockClear()
    rerender(<ChatMarkdown content="# Heading" outlineSource={{ ...outline }} />)
    expect(markdownRender).not.toHaveBeenCalled()
    rerender(<ChatMarkdown content="# Heading" outlineSource={{
      ownerMessageId: 'next', sourceId: 'next-source', onChange: nextOnChange,
    }} />)
    expect(container.querySelector('[data-chat-outline-source-id="next-source"]')).not.toBeNull()
    expect(nextOnChange).toHaveBeenCalledWith(expect.objectContaining({ ownerMessageId: 'next', sourceId: 'next-source' }))
  })

  it('preserves the render boundary through the real stream and tool event owner', async () => {
    const owner = createStreamPreviewOwner()
    const fixture = createLongRunningChatFixture(20)
    try {
      act(() => {
        owner.activate('F5')
        owner.begin('F5')
        for (const turn of fixture.turns) {
          owner.receive(turn.text)
          owner.projectDisplay({ kind: 'tool', payload: turn.tool })
        }
        owner.receive(fixture.active)
      })
      render(<MessageList conversationId="F5" messages={[]} />)
      await screen.findByText('Current output')
      markdownRender.mockClear()
      act(() => { owner.receive(fixture.append) })
      await screen.findByText('Current output next token')
      expect(markdownRender.mock.calls.map(([text]) => text)).toEqual(['Current output next token'])
      markdownRender.mockClear()
      act(() => {
        owner.projectDisplay({ kind: 'tool', payload: { ...fixture.turns[0].tool, status: 'running', resultPreview: 'more output' } })
      })
      // Publish the pending tool update before checking absence of work.
      act(() => { owner.activate('F5') })
      expect(markdownRender).not.toHaveBeenCalled()
      act(() => { owner.freeze('F5') })
      expect(screen.getByText('Current output next token')).toBeVisible()
    } finally {
      act(() => { owner.dispose() })
    }
  })

  it('windows earlier interleaved answer-phase segments into offscreen blocks during long live runs', () => {
    const stepCount = 30
    const toolCalls: ToolCallRecord[] = Array.from({ length: stepCount }, (_, i) => ({
      id: `call-${i}`,
      name: 'write_file',
      source: 'external_cli',
      status: i === stepCount - 1 ? 'running' : 'completed',
      arguments: JSON.stringify({ path: `/tmp/file-${i}.js`, content: 'x'.repeat(256) }),
    }))
    const segments = Array.from({ length: stepCount }, (_, i) => ([
      {
        id: `narration-${i}`,
        kind: 'text' as const,
        phase: 'answer' as const,
        order: i * 2,
        text: `Narration step ${i}`,
      },
      {
        id: `seg-tool-${i}`,
        kind: 'tool' as const,
        phase: 'tool_loop' as const,
        order: i * 2 + 1,
        tool_call_id: `call-${i}`,
      },
    ])).flat()
    const message: ChatMessage = {
      id: 'interleaved-live',
      role: 'assistant',
      timestamp: 1,
      content: 'Trailing live summary',
      tool_calls: toolCalls,
      segments: [
        ...segments,
        { id: 'trailing-answer', kind: 'text', phase: 'answer', order: stepCount * 2, text: 'Trailing live summary' },
      ],
    }
    const { container } = render(<MessageBubble message={message} messageStreaming />)
    expect(container.querySelectorAll('[data-chat-work-block]').length).toBeGreaterThan(0)
    expect(screen.getByText('Trailing live summary')).toBeVisible()
  })

  it('renders completed earlier text segments through the settled fast path while the trailing segment streams', () => {
    markdownRender.mockClear()
    const message: ChatMessage = {
      id: 'settled-earlier-segments',
      role: 'assistant',
      timestamp: 1,
      content: 'Streaming tail **in progress**',
      tool_calls: [{ id: 'tool-1', name: 'read', status: 'completed' }],
      segments: [
        { id: 'done-plain', kind: 'text', phase: 'answer', order: 0, text: 'Completed plain step zero.' },
        { id: 'done-table', kind: 'text', phase: 'answer', order: 1, text: '| Stage | State |\n| --- | --- |\n| Prep | ok |' },
        { id: 'tool-seg', kind: 'tool', phase: 'tool_loop', order: 2, tool_call_id: 'tool-1' },
        { id: 'live-tail', kind: 'text', phase: 'answer', order: 3, text: 'Streaming tail **in progress**' },
      ],
    }
    render(<MessageBubble message={message} messageStreaming />)
    expect(screen.getByText('Completed plain step zero.')).toBeVisible()
    expect(screen.getByRole('table')).toBeVisible()
    // Earlier plain paragraph and plain table both bypass Streamdown Block via settled fast paths;
    // only the live trailing segment runs the streaming Block pipeline.
    expect(markdownRender.mock.calls.map(([text]) => text)).toEqual(['Streaming tail **in progress**'])
  })

  it('avoids parsing JSON arguments for non-Kivio tools while keeping Kivio and tool:// invocations intact', () => {
    const parseSpy = vi.spyOn(JSON, 'parse')
    try {
      const ordinaryWrite: ToolCallRecord = {
        id: 'write-1',
        name: 'Write',
        source: 'external_cli',
        status: 'completed',
        arguments: '{"path":"_aside_foot.js","content":"const x = 1"}',
      }
      expect(kivioMcpInvocation(ordinaryWrite)).toBeNull()
      expect(mcpActionReceipt(ordinaryWrite)).toBeNull()
      expect(parseSpy).not.toHaveBeenCalled()

      const nativeOnDemand: ToolCallRecord = {
        id: 'native-schedule',
        name: 'write',
        source: 'native',
        status: 'running',
        arguments: JSON.stringify({
          path: 'tool://schedule',
          content: JSON.stringify({ action: 'create', name: 'Morning sync' }),
        }),
      }
      expect(kivioMcpInvocation(nativeOnDemand)).toEqual({
        name: 'schedule',
        args: { action: 'create', name: 'Morning sync' },
      })
      const parseCountAfterFirst = parseSpy.mock.calls.length
      expect(kivioMcpInvocation(nativeOnDemand)?.name).toBe('schedule')
      expect(parseSpy.mock.calls.length).toBe(parseCountAfterFirst)
    } finally {
      parseSpy.mockRestore()
    }
  })
})

describe('UserMessageText mention fast-path and scope isolation', () => {
  afterEach(() => {
    clearComposerPluginsLocal()
    vi.restoreAllMocks()
  })

  it('skips mention store subscriptions for plain-text user messages while still formatting /command tokens', () => {
    const onRender = vi.fn()
    const plainMessage: ChatMessage = {
      id: 'user-plain',
      role: 'user',
      timestamp: 1,
      content: 'Run /review on this module please',
    }
    render(
      <Profiler id="plain-user-bubble" onRender={onRender}>
        <MessageBubble message={plainMessage} conversationId="conv-plain" />
      </Profiler>,
    )
    expect(screen.getByTitle('/review')).toHaveAttribute('data-entity-kind', 'command')
    const commitsAfterMount = onRender.mock.calls.length

    act(() => {
      setComposerPluginsLocal([
        { id: 'p-1', name: 'Linear', kind: 'plugin', status: 'connected', settingsTarget: 'plugins' },
      ], 'builtin')
    })

    // Plain user bubbles without '@' do not subscribe to plugin/bot/conversation stores.
    expect(onRender.mock.calls.length).toBe(commitsAfterMount)
  })

  it('resolves @plugin mentions from explicit scopeKey without mutating activeScopeKey or triggering IPC refresh', () => {
    const listPluginsSpy = vi.spyOn(chatApi, 'listComposerPlugins').mockResolvedValue([])
    const claudeScope = composerPluginScopeKey(true, 'claude', 'conv-claude')
    setComposerPluginsLocal([
      { id: 'claude-plugin', name: 'ClaudeMcp', kind: 'mcp', status: 'connected', settingsTarget: 'cli' },
    ], claudeScope)
    // Switch global activeScopeKey away to builtin with a different plugin set.
    setComposerPluginsLocal([
      { id: 'builtin-plugin', name: 'BuiltinTool', kind: 'plugin', status: 'connected', settingsTarget: 'plugins' },
    ], 'builtin')

    const claudeMessage: ChatMessage = {
      id: 'user-claude-mention',
      role: 'user',
      timestamp: 1,
      content: 'Use @ClaudeMcp to check issues',
    }
    const builtinMessage: ChatMessage = {
      id: 'user-builtin-mention',
      role: 'user',
      timestamp: 1,
      content: 'Use @BuiltinTool to check issues',
    }

    render(
      <>
        <ExternalSubagentRuntimeContext.Provider value="claude">
          <MessageBubble message={claudeMessage} conversationId="conv-claude" />
        </ExternalSubagentRuntimeContext.Provider>
        <MessageBubble message={builtinMessage} conversationId="conv-builtin" />
      </>,
    )

    expect(document.querySelector('[data-plugin-mention="claude-plugin"]')).toBeInTheDocument()
    expect(document.querySelector('[data-plugin-mention="builtin-plugin"]')).toBeInTheDocument()
    expect(listPluginsSpy).not.toHaveBeenCalled()
  })

  it('defers CitationList until markdownStreaming settles on the freeze frame', () => {
    const message: ChatMessage = {
      id: 'freeze-frame-citations',
      role: 'assistant',
      timestamp: 1,
      content: 'See [Guide](https://example.org/guide).',
    }
    const { container, rerender } = render(
      <MessageBubble message={message} messageStreaming={false} markdownStreaming />,
    )
    expect(container.querySelector('.kv-sources')).toBeNull()

    rerender(<MessageBubble message={message} messageStreaming={false} markdownStreaming={false} />)
    expect(container.querySelector('.kv-sources')).toBeInTheDocument()
  })
})
