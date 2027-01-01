import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, type BackgroundTaskInfo } from '../api/tauri'
import { LangContext } from '../components/i18n'
import { BackgroundWaitCard } from './BackgroundWaitCard'

vi.mock('../api/tauri', () => ({ api: {
  chatListBackgroundTasks: vi.fn(),
  chatKillBackgroundCommand: vi.fn(),
} }))

const detail = JSON.stringify([{ jobId: 'live', quietSecs: 180, elapsedSecs: 215, reason: 'quiet' }])
const task: BackgroundTaskInfo = {
  id: 'live', title: 'cargo build --release', kind: 'bash', status: 'running',
  source: 'builtin', elapsedSecs: 215, startedAtMs: 1,
}

beforeEach(() => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.mocked(api.chatListBackgroundTasks).mockImplementation(async (id, log) => id === 'here'
    ? [{ ...task, id: 'other', title: 'unrelated' }, { ...task, logTail: log ? 'local log' : undefined }]
    : [{ ...task, source: 'external', title: 'foreign' }])
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

it('only loads the requested log on demand and clears it on a conversation switch', async () => {
  const resume = vi.fn()
  const { rerender } = render(<BackgroundWaitCard conversationId="here" detail={detail} onContinue={resume} />)
  await screen.findByText(task.title)
  expect(screen.queryByText('unrelated')).toBeNull()
  expect(screen.queryByText('local log')).toBeNull()
  expect(api.chatListBackgroundTasks).toHaveBeenCalledWith('here')
  fireEvent.click(screen.getByRole('button', { name: '查看日志' }))
  await screen.findByText('local log')
  expect(api.chatListBackgroundTasks).toHaveBeenCalledWith('here', 'live')
  fireEvent.click(screen.getByRole('button', { name: '继续等待' }))
  expect(resume).toHaveBeenCalledOnce()
  expect(api.chatKillBackgroundCommand).not.toHaveBeenCalled()
  rerender(<BackgroundWaitCard conversationId="elsewhere" detail={detail} />)
  await screen.findByText('暂时查不到此任务的状态')
  expect(screen.queryByText('local log')).toBeNull()
  expect(screen.queryByText('foreign')).toBeNull()
  expect(screen.queryByRole('button', { name: '停止此任务' })).toBeNull()
})

it('stops only the selected built-in job and keeps the resume action', async () => {
  const resume = vi.fn()
  render(<LangContext.Provider value="en">
    <BackgroundWaitCard conversationId="here" detail={detail} onContinue={resume} />
  </LangContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: 'Stop this task' }))
  await waitFor(() => expect(api.chatKillBackgroundCommand).toHaveBeenCalledWith('live'))
  expect(await screen.findByText('Stopped')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Stop this task' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Continue' })).toBeVisible()
  expect(resume).not.toHaveBeenCalled()
})

it('does not treat unknown or malformed historical details as live commands', () => {
  render(<BackgroundWaitCard conversationId="here" detail="old log" />)
  expect(screen.queryByText('old log')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
