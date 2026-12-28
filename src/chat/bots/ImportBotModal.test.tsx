import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ImportBotModal } from './ImportBotModal'
import type { BotImportDiscoverResult, BotImportExecuteResult } from '../../api/botContracts'
import { setBotsSnapshotLocal } from './botsStore'

const openDialogMock = vi.fn()
const discoverMock = vi.fn()
const executeMock = vi.fn()

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => openDialogMock(...args),
}))

vi.mock('./BotRuntimeFields', () => ({
  BotRuntimeFields: ({ label }: { label?: string }) => (
    <div data-testid="runtime-fields">{label}</div>
  ),
}))

vi.mock('../../api/tauri', () => ({
  isTauriRuntime: () => false,
  api: {
    botsImportDiscover: (...args: unknown[]) => discoverMock(...args),
    botsImportExecute: (...args: unknown[]) => executeMock(...args),
  },
}))

const sampleDiscover: BotImportDiscoverResult = {
  scannedSources: ['C:\\Users\\demo\\.orca\\bots', 'C:\\Users\\demo\\AppData\\Local\\hermes'],
  candidates: [
    {
      candidateId: 'orca:finance',
      source: 'orca',
      sourceLabel: 'Orca',
      sourcePath: 'C:\\Users\\demo\\.orca\\bots\\02',
      name: '02-财务人事',
      summary: '负责日常报销初审与算薪',
      suggestedAgentCli: 'antigravity',
      suggestedColor: null,
      hasSoul: true,
      soulMarkdown: '# 02-财务人事\n\n负责日常报销初审与算薪。\n',
      hasMemory: true,
      memoryFactCount: 3,
      memoryMarkdown: '# Memory\n\n- 2026-12-28 每月5号算薪。\n',
      memorySubdirPath: 'C:\\Users\\demo\\.orca\\bots\\02\\memory',
      memorySubdirFiles: 1,
      skills: [
        {
          id: 'tax-pack',
          name: 'tax-pack',
          description: 'Pack tax documents',
          sourcePath: 'C:\\Users\\demo\\.orca\\bots\\02\\skills\\tax-pack',
          bundled: false,
          fileCount: 2,
        },
      ],
      schedules: [
        {
          id: 'sched_1',
          name: '每晚审批核对',
          prompt: '核对今日审批与流水',
          schedule: { kind: 'daily', hour: 20, minute: 30 },
          scheduleDisplay: '每天 20:30',
          originalEnabled: true,
          precheckWarning: null,
        },
      ],
      warnings: ['检测到 1 个 Orca 本地 MCP 工具配置（upseller），不会自动启用。'],
    },
    {
      candidateId: 'hermes:default',
      source: 'hermes',
      sourceLabel: 'Hermes',
      sourcePath: 'C:\\Users\\demo\\AppData\\Local\\hermes',
      name: 'Hermes',
      summary: 'Direct answers',
      suggestedAgentCli: 'hermes',
      suggestedColor: null,
      hasSoul: true,
      soulMarkdown: '# Hermes\n\nDirect answers.\n',
      hasMemory: true,
      memoryFactCount: 2,
      memoryMarkdown: '# Memory\n\n- Fact A\n- Fact B\n',
      memorySubdirPath: null,
      memorySubdirFiles: 0,
      skills: [
        {
          id: 'custom-brief',
          name: 'custom-brief',
          description: 'Daily briefing',
          sourcePath: 'C:\\Users\\demo\\AppData\\Local\\hermes\\skills\\custom-brief',
          bundled: false,
          fileCount: 3,
        },
        {
          id: 'apple-notes',
          name: 'apple-notes',
          description: 'Built-in Apple Notes',
          sourcePath: 'C:\\Users\\demo\\AppData\\Local\\hermes\\skills\\apple\\apple-notes',
          bundled: true,
          fileCount: 1,
        },
      ],
      schedules: [],
      warnings: [],
    },
  ],
}

describe('ImportBotModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setBotsSnapshotLocal({ bots: [], groupRooms: [] })
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
  })

  it('auto-discovers bots grouped by source, skips bundled skills by default, and executes import', async () => {
    discoverMock.mockResolvedValueOnce(sampleDiscover)
    const fakeResult = {
      bot: {
        id: 'bot_imported',
        name: 'Hermes',
      },
      homeConversation: { id: 'conv_home_1', title: 'Hermes' },
      importedSkills: 1,
      importedMemoryFiles: 0,
      importedSchedules: 0,
      warnings: [],
    } as unknown as BotImportExecuteResult
    executeMock.mockResolvedValueOnce(fakeResult)

    const onImported = vi.fn()
    const onClose = vi.fn()
    render(<ImportBotModal open lang="zh" onClose={onClose} onImported={onImported} />)

    expect(await screen.findByText('Orca (1)')).toBeInTheDocument()
    expect(screen.getByText('Hermes (1)')).toBeInTheDocument()
    expect(screen.getByText(/upseller/)).toBeInTheDocument()
    expect(screen.getByText('导入后默认暂停，核对后再开启')).toBeInTheDocument()

    // Switch to Hermes candidate: bundled skill `apple-notes` is hidden & unchecked by default.
    fireEvent.click(screen.getByRole('button', { name: /Hermes/ }))
    expect(screen.getByText('custom-brief')).toBeInTheDocument()
    expect(screen.queryByText('apple-notes')).toBeNull()
    expect(screen.getByText(/官方内置技能（1 个，默认不导入）/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '确认导入 Bot' }))

    await waitFor(() => expect(executeMock).toHaveBeenCalledTimes(1))
    expect(executeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateId: 'hermes:default',
        source: 'hermes',
        name: 'Hermes',
        includeSoul: true,
        includeMemory: true,
        selectedSkillIds: ['custom-brief'],
        selectedScheduleIds: [],
      }),
    )
    expect(onImported).toHaveBeenCalledWith(fakeResult)
    expect(onClose).toHaveBeenCalled()
  })

  it('auto-disambiguates duplicate names against existing Kivio bots and supports folder picker', async () => {
    setBotsSnapshotLocal({
      bots: [
        {
          id: 'bot_existing',
          slug: 'existing',
          name: '02-财务人事',
          avatar: { kind: 'mascot', id: 'seahorse' },
          color: '#1d6bf0',
        } as never,
      ],
      groupRooms: [],
    })
    discoverMock.mockResolvedValueOnce(sampleDiscover)
    openDialogMock.mockResolvedValueOnce('C:\\custom\\my-bot')
    discoverMock.mockResolvedValueOnce({
      scannedSources: ['C:\\custom\\my-bot'],
      candidates: [
        {
          candidateId: 'folder:custom1',
          source: 'customFolder',
          sourceLabel: '本地文件夹',
          sourcePath: 'C:\\custom\\my-bot',
          name: 'My Custom Bot',
          summary: 'Custom role',
          suggestedAgentCli: null,
          suggestedColor: null,
          hasSoul: true,
          soulMarkdown: '# My Custom Bot',
          hasMemory: false,
          memoryFactCount: 0,
          memoryMarkdown: '',
          memorySubdirPath: null,
          memorySubdirFiles: 0,
          skills: [],
          schedules: [],
          warnings: [],
        },
      ],
    })

    render(<ImportBotModal open lang="zh" onClose={() => undefined} onImported={() => undefined} />)

    const nameInput = (await screen.findByLabelText('导入后的 Bot 名称')) as HTMLInputElement
    expect(nameInput.value).toBe('02-财务人事 (导入)')

    fireEvent.click(screen.getByRole('button', { name: '从本地文件夹选择…' }))
    await waitFor(() => expect(discoverMock).toHaveBeenCalledWith('C:\\custom\\my-bot'))
    await waitFor(() => {
      expect((screen.getByLabelText('导入后的 Bot 名称') as HTMLInputElement).value).toBe(
        'My Custom Bot',
      )
    })
  })
})
