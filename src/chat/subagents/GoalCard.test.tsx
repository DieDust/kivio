import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LangContext } from '../../components/i18n'
import * as clipboard from '../../utils/clipboard'
import type { GoalState } from '../types'
import { GoalCard } from './GoalCard'
import { AgentTodoIndicator } from './AgentTodoIndicator'

describe('GoalCard', () => {
  it('localizes all states and offers controls even after the agent marked the goal complete', async () => {
    const props = { onEdit: vi.fn(), onClear: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const goal = { id: 'g', version: 3, status: 'completed' as const, objective: 'Check layout', criteria: [
      { id: 'c1', text: 'Check contrast', verified: true, evidence: 'Text is readable', evidence_kind: 'model_self_check' },
    ] }
    const { rerender } = render(<GoalCard {...props} goal={goal} />)
    expect(screen.getByText('已完成的目标')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    expect(screen.getAllByText(goal.objective)).toHaveLength(1)
    fireEvent.click(screen.getByText('Check contrast'))
    expect(screen.getByText('Text is readable')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新检查目标' }))
    expect(props.onEdit).toHaveBeenCalledWith(goal.objective)
    const clear = screen.getByRole('button', { name: '清除目标'})
    await waitFor(() => expect(clear).toBeEnabled())
    fireEvent.click(clear)
    expect(props.onClear).toHaveBeenCalledOnce()
    await waitFor(() => expect(clear).toBeEnabled())
    for (const [status, label] of Object.entries({
      active: '进行中的目标', verifying: '验证中的目标', paused: '已暂停的目标', waiting: '等待中的目标', blocked: '受阻的目标', cancelled: '已取消的目标',
    })) {
      rerender(<GoalCard {...props} goal={{ ...goal, status: status as GoalState['status'] }} />)
      expect(screen.getByText(label)).toBeVisible()
    }
  })

  it('keeps the blocker visible above prior progress and localizes system reasons', () => {
    const props = { onEdit: vi.fn(), onClear: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const goal = { id: 'g', version: 1, objective: 'Check layout', criteria: [], status: 'paused' as const,
      progress_summary: 'Prior progress', statusReason: 'Goal paused after three automatic runs with no observable progress' }
    const { rerender } = render(<GoalCard goal={goal} {...props} />)
    expect(screen.getByText(/连续三次/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    fireEvent.click(screen.getByText('进展'))
    expect(screen.getByText('Prior progress')).toBeVisible()
    rerender(<LangContext.Provider value="en"><GoalCard {...props} goal={{ ...goal, status: 'blocked', statusReason: 'Needs a key' }} /></LangContext.Provider>)
    expect(screen.getByText('Blocked goal')).toBeVisible()
    expect(screen.getByText('Needs a key')).toBeVisible()
  })

  it('separates each disclosure and clears an unfinished goal only after confirmation', async () => {
    const props = { onEdit: vi.fn(), onClear: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const goal = { id: 'go', version: 7, objective: 'Review', status: 'active' as const, criteria: [
      { id: 'a', text: 'Layout', verified: true, evidence: 'Checked widths' },
      { id: 'b', text: 'Contrast', verified: true, evidence: 'Checked colors' },
    ] }
    render(<GoalCard {...props} goal={goal} />)
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    fireEvent.click(screen.getByText('Layout'))
    expect(screen.getByText('Layout').closest('li')).toContainElement(screen.getByText('Checked widths'))
    fireEvent.click(screen.getByText('Contrast'))
    expect(screen.getByText('Contrast').closest('li')).toContainElement(screen.getByText('Checked colors'))
    expect(screen.queryByText('Checked widths')).not.toBeInTheDocument()
    expect(screen.getByText('Checked colors')).toBeVisible()
    fireEvent.keyDown(screen.getByText('Contrast'), { key: 'Escape' })
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    fireEvent.pointerDown(document.body)
    expect(screen.getByRole('region')).toBeVisible()
    expect(screen.getByRole('button', { name: '折叠目标详情' })).toHaveAttribute('aria-controls', screen.getByRole('region').id)
    const clear = () => fireEvent.click(screen.getByRole('button', { name: '清除目标' }))
    clear()
    expect(props.onClear).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(props.onClear).not.toHaveBeenCalled()
    clear()
    clear()
    await waitFor(() => expect(screen.queryByRole('group', { name: '清除目标' })).not.toBeInTheDocument())
    expect(props.onClear).toHaveBeenCalledWith('go', 7)
  })

  it('copies only the selected evidence and drops stale selections on a revision change', async () => {
    const copy = vi.spyOn(clipboard, 'copyToClipboard').mockResolvedValue(true)
    const props = { onEdit: vi.fn(), onClear: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const goal = { id: 'goal', version: 2, objective: 'Read the guide', status: 'active' as const, criteria: [
      { id: 'c1', text: 'Read docs', verified: true, evidence: 'Guide', evidenceKind: 'source', evidenceRef: 'https://example.org' },
    ] }
    try {
      const { rerender } = render(<GoalCard {...props} goal={goal} />)
      fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
      fireEvent.click(screen.getByText('Read docs'))
      fireEvent.click(screen.getByRole('button', { name: '复制证据' }))
      expect(await screen.findByRole('button', { name: '已复制' })).toBeVisible()
      expect(copy).toHaveBeenCalledWith('Guide\nhttps://example.org')
      rerender(<GoalCard {...props} goal={{ ...goal, version: 3 }} />)
      expect(screen.queryByRole('button', { name: '复制证据' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '清除目标' }))
      rerender(<GoalCard {...props} goal={{ ...goal, version: 4 }} />)
      expect(screen.queryByRole('group', { name: '清除目标' })).not.toBeInTheDocument()
      expect(props.onClear).not.toHaveBeenCalled()
    } finally {
      copy.mockRestore()
    }
  })

  it('shows a completion timestamp and abbreviated tokens with exact usage on hover', () => {
    const finished = new Date('2026-09-08T01:23:00+08:00')
    const { container } = render(<GoalCard
      goal={{ id: 'done', version: 1, objective: '检查商品', status: 'completed', criteria: [],
        total_tokens: 6485801, completed_at: finished.getTime() / 1000, updated_at: finished.getTime() / 1000 + 600 }}
      onEdit={vi.fn()} onPause={vi.fn()} onResume={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    expect(screen.getByText('6.5m tokens')).toHaveAttribute('title', `${(6485801).toLocaleString()} tokens`)
    expect(container.querySelector('time')).toHaveAttribute('datetime', finished.toISOString())
    expect(container.querySelector('time')).toHaveTextContent('完成于')
  })

  it('keeps Todo independent in collapsed and expanded goals, and dismisses the innermost panel first', () => {
    const props = { onEdit: vi.fn(), onClear: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const todo = <AgentTodoIndicator placement="goal" todoState={{
      items: [{ id: 'first', status: 'in_progress', content: 'Verify installer' }],
    }} />
    render(<GoalCard {...props} todo={todo}
      goal={{ id: 'g', version: 1, objective: 'Release', status: 'active', criteria: [] }} />)
    const button = screen.getByRole('button', { name: 'Agent 待办' })
    const heading = screen.getByRole('button', { name: '展开目标详情' })
    fireEvent.click(button)
    expect(screen.getByText('Verify installer')).toBeVisible()
    expect(heading).toHaveAttribute('aria-expanded', 'false')
    fireEvent.pointerDown(heading)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(heading)
    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region').querySelector('.chat-goal-meta')).toBeNull()
    expect(screen.queryByText('终止目标')).toBeNull()
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(heading).toHaveAttribute('aria-expanded', 'false')
  })

  it('defaults to collapsed and routes controls without requiring expansion', async () => {
    const pause = vi.fn()
    const { rerender } = render(
      <GoalCard
        goal={{
          id: 'g1', version: 1, objective: 'Ship Goal mode', status: 'active',
          criteria: [
            { id: 'c1', text: 'implemented', verified: true },
            { id: 'c2', text: 'tested', verified: false },
          ],
          total_tokens: 321,
        }}
        onEdit={vi.fn()}
        onPause={pause}
        onResume={vi.fn()}
      />,
    )
    expect(screen.getByText('已验证 1/2 项')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: '目标验收清单' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '展开目标详情' })).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    expect(screen.getByRole('list', { name: '目标验收清单' })).toBeInTheDocument()
    expect(screen.getByText('implemented')).toBeInTheDocument()
    expect(screen.getByText('tested')).toBeInTheDocument()
    expect(screen.getByText('321 tokens')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('暂停目标'))
    expect(pause).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.getByLabelText('暂停目标')).toBeEnabled())

    const resume = vi.fn()
    rerender(
      <GoalCard
        goal={{ id: 'g1', version: 2, objective: 'Ship Goal mode', status: 'paused', criteria: [] }}
        onEdit={vi.fn()}
        onPause={pause}
        onResume={resume}
      />,
    )
    fireEvent.click(screen.getByLabelText('继续目标'))
    expect(resume).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.getByLabelText('继续目标')).toBeEnabled())
    expect(screen.queryByRole('button', { name: '终止目标' })).not.toBeInTheDocument()
    expect(screen.getByRole('region').querySelector('.chat-goal-meta')).toBeNull()
  })

  it('edits multiline text inline and keeps the draft visible on a save error', async () => {
    const onEdit = vi.fn().mockRejectedValueOnce(new Error('保存失败')).mockResolvedValueOnce(undefined)
    render(<GoalCard goal={{ id: 'g', version: 1, objective: '原目标', status: 'paused', criteria: [] }}
      onEdit={onEdit} onPause={vi.fn()} onResume={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑目标' }))
    const editor = screen.getByRole('textbox', { name: '目标内容' })
    expect(editor).toHaveValue('原目标')
    expect(screen.getByRole('button', { name: '保存目标' })).toBeDisabled()
    fireEvent.change(editor, { target: { value: '新目标\n第二个要求' } })
    fireEvent.click(screen.getByRole('button', { name: '保存目标' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败')
    expect(editor).toHaveValue('新目标\n第二个要求')
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument())
    expect(onEdit).toHaveBeenLastCalledWith('新目标\n第二个要求')
  })

  it('cancel discards the editor draft and a different goal starts collapsed', () => {
    const props = { onEdit: vi.fn(), onPause: vi.fn(), onResume: vi.fn() }
    const goal = { id: 'g', version: 1, objective: '原目标', status: 'paused' as const, criteria: [] }
    const { rerender } = render(<GoalCard {...props} goal={goal} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑目标' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '未保存' } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(props.onEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '展开目标详情' }))
    rerender(<GoalCard {...props} goal={{ ...goal, id: 'other' }} />)
    expect(screen.getByRole('button', { name: '展开目标详情' })).toHaveAttribute('aria-expanded', 'false')
  })
})
