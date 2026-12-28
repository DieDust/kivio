import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  FolderOpen,
  Loader2,
  RefreshCw,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import { api } from '../../api/tauri'
import type {
  BotAvatar as BotAvatarType,
  BotImportExecuteResult,
  BotImportSourceKind,
  BotRuntimeSelection,
  ImportableBotCandidate,
} from '../../api/botContracts'
import { Button, IconButton } from '../../components/Button'
import { notifyError } from '../../components/appNoticeStore'
import type { Lang } from '../../components/i18n'
import { TextArea } from '../../settings/public/controls'
import { BotAvatarEditor } from './BotAvatar'
import { BotRuntimeFields } from './BotRuntimeFields'
import { botErrorMessage, botUsingLook, suggestBotLook, useBotsSnapshot } from './botsStore'
import './bots.css'

const DEFAULT_RUNTIME_SELECTION: BotRuntimeSelection = {
  followDefault: true,
  agentRuntime: { kind: 'builtin' },
  providerId: null,
  model: null,
  thinkingLevel: null,
}

const SOURCE_ORDER: BotImportSourceKind[] = ['orca', 'hermes', 'openBot', 'openClaw', 'customFolder']

function sourceGroupTitle(source: BotImportSourceKind, zh: boolean): string {
  switch (source) {
    case 'orca':
      return 'Orca'
    case 'hermes':
      return 'Hermes'
    case 'openBot':
      return 'OpenBot'
    case 'openClaw':
      return 'OpenClaw'
    case 'customFolder':
      return zh ? '本地文件夹' : 'Local Folder'
  }
}

interface CandidateDraft {
  name: string
  chosenLook?: { avatar: BotAvatarType; color: string }
  runtime: BotRuntimeSelection
  includeSoul: boolean
  soulMarkdown: string
  includeMemory: boolean
  selectedSkills: Set<string>
  selectedSchedules: Set<string>
}

function suggestUniqueImportName(baseName: string, existingNames: Set<string>, zh: boolean): string {
  const trimmed = baseName.trim() || 'Imported Bot'
  if (!existingNames.has(trimmed.toLowerCase())) return trimmed
  const suffix = zh ? '导入' : 'Imported'
  const first = `${trimmed} (${suffix})`
  if (!existingNames.has(first.toLowerCase())) return first
  for (let i = 2; i <= 99; i++) {
    const next = `${trimmed} (${suffix} ${i})`
    if (!existingNames.has(next.toLowerCase())) return next
  }
  return `${trimmed} (${Date.now().toString(36).slice(-4)})`
}

function buildInitialDraft(
  candidate: ImportableBotCandidate,
  existingNames: Set<string>,
  zh: boolean,
): CandidateDraft {
  return {
    name: suggestUniqueImportName(candidate.name, existingNames, zh),
    chosenLook: undefined,
    runtime: DEFAULT_RUNTIME_SELECTION,
    includeSoul: candidate.hasSoul,
    soulMarkdown: candidate.soulMarkdown,
    includeMemory: candidate.hasMemory,
    selectedSkills: new Set(candidate.skills.filter((s) => !s.bundled).map((s) => s.id)),
    selectedSchedules: new Set(candidate.schedules.map((s) => s.id)),
  }
}

export function ImportBotModal({
  open,
  lang = 'zh',
  onClose,
  onImported,
}: {
  open: boolean
  lang?: Lang
  onClose: () => void
  onImported: (result: BotImportExecuteResult) => void
}) {
  const zh = lang === 'zh'
  const dialogRef = useRef<HTMLDialogElement>(null)
  const { bots: existingBots } = useBotsSnapshot()
  const existingBotNames = useMemo(
    () => new Set(existingBots.map((b) => b.name.trim().toLowerCase())),
    [existingBots],
  )
  const existingBotNamesRef = useRef(existingBotNames)
  existingBotNamesRef.current = existingBotNames

  const [loading, setLoading] = useState(false)
  const [candidates, setCandidates] = useState<ImportableBotCandidate[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, CandidateDraft>>({})
  const [soulExpanded, setSoulExpanded] = useState(false)
  const [memoryExpanded, setMemoryExpanded] = useState(false)
  const [showBundledSkills, setShowBundledSkills] = useState(false)
  const [importing, setImporting] = useState(false)
  const [nameError, setNameError] = useState(false)

  const mergeCandidates = useCallback((incoming: ImportableBotCandidate[], selectFirst = false) => {
    setCandidates((prev) => {
      const map = new Map<string, ImportableBotCandidate>()
      for (const item of prev) map.set(item.candidateId, item)
      for (const item of incoming) map.set(item.candidateId, item)
      return Array.from(map.values())
    })
    setDrafts((prev) => {
      const next = { ...prev }
      for (const item of incoming) {
        if (!next[item.candidateId]) {
          next[item.candidateId] = buildInitialDraft(item, existingBotNamesRef.current, zh)
        }
      }
      return next
    })
    if (selectFirst && incoming.length > 0) {
      setSelectedId(incoming[0].candidateId)
    }
  }, [zh])

  const runDiscover = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.botsImportDiscover()
      setCandidates(res.candidates)
      setDrafts(() => {
        const next: Record<string, CandidateDraft> = {}
        for (const item of res.candidates) {
          next[item.candidateId] = buildInitialDraft(item, existingBotNamesRef.current, zh)
        }
        return next
      })
      setSelectedId((prev) =>
        prev && res.candidates.some((c) => c.candidateId === prev)
          ? prev
          : res.candidates[0]?.candidateId ?? null,
      )
    } catch (err) {
      notifyError(botErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [zh])

  useEffect(() => {
    const node = dialogRef.current
    if (!node) return
    if (open) {
      if (!node.open) node.showModal()
      setSoulExpanded(false)
      setMemoryExpanded(false)
      setShowBundledSkills(false)
      setNameError(false)
      void runDiscover()
    } else if (node.open) {
      node.close()
    }
  }, [open, runDiscover])

  const handleClose = () => {
    if (importing) return
    onClose()
  }

  const handlePickFolder = async () => {
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: zh ? '选择 Bot 目录（Orca / Hermes / OpenClaw / 自定义）' : 'Select Bot folder',
      })
      if (!picked || typeof picked !== 'string') return
      setLoading(true)
      const res = await api.botsImportDiscover(picked)
      mergeCandidates(res.candidates, true)
      setSoulExpanded(false)
      setMemoryExpanded(false)
      setShowBundledSkills(false)
    } catch (err) {
      notifyError(botErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const groupedCandidates = useMemo(() => {
    const groups: Array<{ source: BotImportSourceKind; items: ImportableBotCandidate[] }> = []
    for (const source of SOURCE_ORDER) {
      const items = candidates.filter((c) => c.source === source)
      if (items.length > 0) {
        groups.push({ source, items })
      }
    }
    return groups
  }, [candidates])

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.candidateId === selectedId) ?? null,
    [candidates, selectedId],
  )

  const draft = selectedCandidate ? drafts[selectedCandidate.candidateId] : undefined

  const suggestedLook = useMemo(
    () =>
      suggestBotLook(
        existingBots,
        selectedCandidate?.suggestedColor
          ? { avatar: { kind: 'mascot', id: 'seahorse' }, color: selectedCandidate.suggestedColor }
          : undefined,
      ),
    [existingBots, selectedCandidate?.suggestedColor],
  )

  const activeLook = draft?.chosenLook ?? suggestedLook

  const updateDraft = (updater: (prev: CandidateDraft) => CandidateDraft) => {
    if (!selectedCandidate) return
    setDrafts((prev) => {
      const cur =
        prev[selectedCandidate.candidateId] ??
        buildInitialDraft(selectedCandidate, existingBotNamesRef.current, zh)
      return { ...prev, [selectedCandidate.candidateId]: updater(cur) }
    })
  }

  const nameConflict = Boolean(
    draft?.name.trim() && existingBotNames.has(draft.name.trim().toLowerCase()),
  )

  const handleImport = async () => {
    if (!selectedCandidate || !draft || importing) return
    const trimmedName = draft.name.trim()
    if (!trimmedName) {
      setNameError(true)
      return
    }
    const lookConflict = botUsingLook(existingBots, activeLook)
    if (lookConflict) {
      notifyError(
        zh
          ? `「${lookConflict.name}」正在使用这个头像，请换一个再导入。`
          : `${lookConflict.name} already uses this avatar. Pick another one.`,
      )
      return
    }

    setImporting(true)
    try {
      const result = await api.botsImportExecute({
        candidateId: selectedCandidate.candidateId,
        source: selectedCandidate.source,
        sourcePath: selectedCandidate.sourcePath,
        name: trimmedName,
        avatar: activeLook.avatar,
        color: activeLook.color,
        runtime: draft.runtime,
        includeSoul: draft.includeSoul,
        soulOverride: draft.includeSoul ? draft.soulMarkdown : null,
        includeMemory: draft.includeMemory,
        selectedSkillIds: Array.from(draft.selectedSkills),
        selectedScheduleIds: Array.from(draft.selectedSchedules),
      })
      onImported(result)
      onClose()
    } catch (err) {
      notifyError(botErrorMessage(err))
    } finally {
      setImporting(false)
    }
  }

  const customSkills = useMemo(
    () => selectedCandidate?.skills.filter((s) => !s.bundled) ?? [],
    [selectedCandidate],
  )
  const bundledSkills = useMemo(
    () => selectedCandidate?.skills.filter((s) => s.bundled) ?? [],
    [selectedCandidate],
  )

  return (
    <dialog
      ref={dialogRef}
      className="kv-modal p-0 overflow-hidden"
      style={{
        width: 'min(820px, calc(100vw - 32px))',
        maxWidth: '820px',
        height: 'min(640px, calc(100dvh - 48px))',
      }}
      aria-label={zh ? '导入 Bot' : 'Import Bot'}
      onCancel={(e) => {
        e.preventDefault()
        handleClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <div className="flex h-full min-h-0 flex-col">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-[var(--theme-surface-border)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[var(--text)]">
              {zh ? '导入 Bot' : 'Import Bot'}
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              {zh
                ? '只读扫描本机 Orca、Hermes、OpenBot、OpenClaw 或任意本地 Bot 目录，绝不修改原数据或读取密钥'
                : 'Read-only scan for Orca, Hermes, OpenBot, OpenClaw, or any local Bot folder. Never alters source data or reads secrets.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              size="sm"
              variant="ghost"
              label={zh ? '重新扫描' : 'Rescan'}
              disabled={loading || importing}
              onClick={() => void runDiscover()}
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            </IconButton>
            <IconButton size="sm" variant="ghost" label={zh ? '关闭' : 'Close'} onClick={handleClose}>
              <X size={15} />
            </IconButton>
          </div>
        </header>

        {/* Body: two-column split */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left rail: discovered candidates + folder picker */}
          <aside className="flex w-[248px] shrink-0 flex-col border-r border-[var(--theme-surface-border)] bg-[var(--theme-surface-soft)]/50">
            <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-2.5">
              {loading && candidates.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 py-10 text-[12px] text-[var(--text-muted)]">
                  <Loader2 size={16} className="animate-spin" />
                  <span>{zh ? '正在扫描本机 Bot…' : 'Scanning local Bots…'}</span>
                </div>
              ) : groupedCandidates.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 px-3 py-10 text-center">
                  <Sparkles size={18} className="text-[var(--text-faint)]" />
                  <p className="text-[12.5px] font-medium text-[var(--text)]">
                    {zh ? '未自动发现外部 Bot' : 'No local Bots detected'}
                  </p>
                  <p className="text-[11.5px] leading-4 text-[var(--text-muted)]">
                    {zh
                      ? '可以点击下方按钮，手动选择含 SOUL.md / MEMORY.md / bot.json 的文件夹导入。'
                      : 'Choose a local folder containing SOUL.md, MEMORY.md, or bot.json below.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {groupedCandidates.map((group) => (
                    <div key={group.source}>
                      <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-faint)]">
                        {sourceGroupTitle(group.source, zh)} ({group.items.length})
                      </div>
                      <div className="space-y-0.5">
                        {group.items.map((item) => {
                          const active = item.candidateId === selectedId
                          const customSkillCount = item.skills.filter((s) => !s.bundled).length
                          return (
                            <button
                              key={item.candidateId}
                              type="button"
                              onClick={() => {
                                setSelectedId(item.candidateId)
                                setNameError(false)
                                setSoulExpanded(false)
                                setMemoryExpanded(false)
                                setShowBundledSkills(false)
                              }}
                              className={`flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                                active
                                  ? 'bg-[var(--theme-surface-active)] text-[var(--text)]'
                                  : 'text-[var(--text-secondary)] hover:bg-[var(--theme-surface-hover)]'
                              }`}
                            >
                              <span className="truncate text-[12.5px] font-medium text-[var(--text)]">
                                {item.name}
                              </span>
                              <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                                {item.hasSoul && <span>SOUL</span>}
                                {item.hasMemory && (
                                  <span>
                                    {zh
                                      ? `${item.memoryFactCount + item.memorySubdirFiles} 记忆`
                                      : `${item.memoryFactCount + item.memorySubdirFiles} mem`}
                                  </span>
                                )}
                                {customSkillCount > 0 && (
                                  <span>
                                    {zh ? `${customSkillCount} 技能` : `${customSkillCount} skills`}
                                  </span>
                                )}
                                {item.schedules.length > 0 && (
                                  <span>
                                    {zh
                                      ? `${item.schedules.length} 定时`
                                      : `${item.schedules.length} cron`}
                                  </span>
                                )}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--theme-surface-border)] p-2.5">
              <Button
                size="sm"
                fullWidth
                disabled={loading || importing}
                onClick={() => void handlePickFolder()}
              >
                <FolderOpen size={13.5} />
                <span>{zh ? '从本地文件夹选择…' : 'Choose Folder…'}</span>
              </Button>
            </div>
          </aside>

          {/* Right pane: selected candidate preview & options */}
          <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {!selectedCandidate || !draft ? (
              <div className="flex flex-1 items-center justify-center p-6 text-[12.5px] text-[var(--text-muted)]">
                {zh ? '从左侧选择一个 Bot 查看导入明细' : 'Select a Bot from the left to preview import details'}
              </div>
            ) : (
              <div className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                {/* Identity header */}
                <div className="flex items-center gap-3.5">
                  <BotAvatarEditor
                    avatar={activeLook.avatar}
                    color={activeLook.color}
                    size={54}
                    disabled={importing}
                    onChange={(nextAvatar, nextColor) => {
                      updateDraft((cur) => ({
                        ...cur,
                        chosenLook: { avatar: nextAvatar, color: nextColor },
                      }))
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={64}
                        value={draft.name}
                        aria-label={zh ? '导入后的 Bot 名称' : 'Imported Bot name'}
                        aria-invalid={nameError || undefined}
                        placeholder={zh ? 'Bot 名称' : 'Bot name'}
                        onChange={(e) => {
                          const v = e.target.value
                          updateDraft((cur) => ({ ...cur, name: v }))
                          if (nameError && v.trim()) setNameError(false)
                        }}
                        className="kv-bot-name-bare-input min-w-0 flex-1"
                      />
                      <span className="shrink-0 rounded-md bg-[var(--theme-surface-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                        {selectedCandidate.sourceLabel}
                      </span>
                    </div>
                    {nameError ? (
                      <p role="alert" className="mt-1 text-[11.5px] font-medium text-[var(--danger)]">
                        {zh ? '请填写 Bot 名称' : 'Enter a Bot name'}
                      </p>
                    ) : nameConflict ? (
                      <p role="alert" className="mt-1 text-[11.5px] font-medium text-[var(--danger)]">
                        {zh ? '已有同名 Bot，请换一个名称' : 'A Bot with this name already exists'}
                      </p>
                    ) : (
                      <p
                        className="mt-1 truncate text-[11.5px] text-[var(--text-muted)]"
                        title={selectedCandidate.sourcePath}
                      >
                        {selectedCandidate.sourcePath}
                      </p>
                    )}
                  </div>
                </div>

                {/* Runtime selection */}
                <div className="space-y-1.5">
                  <BotRuntimeFields
                    compact
                    value={draft.runtime}
                    onChange={(next) => updateDraft((cur) => ({ ...cur, runtime: next }))}
                    label={
                      selectedCandidate.suggestedAgentCli
                        ? zh
                          ? `运行引擎（源 Bot 使用：${selectedCandidate.suggestedAgentCli}）`
                          : `Runtime (source used: ${selectedCandidate.suggestedAgentCli})`
                        : zh
                          ? '运行引擎'
                          : 'Runtime'
                    }
                  />
                </div>

                {/* Warnings banner (MCP / credentials / scripts) */}
                {selectedCandidate.warnings.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-[color-mix(in_srgb,var(--warning)_32%,transparent)] bg-[var(--warning-soft)] px-3 py-2.5 text-[12px] text-[var(--text)]">
                    <div className="flex items-center gap-1.5 font-medium text-[var(--warning)]">
                      <AlertTriangle size={13.5} />
                      <span>{zh ? '安全与人工确认提示' : 'Security & manual review notes'}</span>
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] leading-4 text-[var(--text-secondary)]">
                      {selectedCandidate.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* SOUL.md */}
                <div className="rounded-xl border border-[var(--theme-surface-border)] bg-[var(--theme-surface)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
                      <input
                        type="checkbox"
                        checked={draft.includeSoul}
                        disabled={!selectedCandidate.hasSoul || importing}
                        onChange={(e) =>
                          updateDraft((cur) => ({ ...cur, includeSoul: e.target.checked }))
                        }
                      />
                      <FileText size={14} className="text-[var(--text-faint)]" />
                      <span>{zh ? '灵魂与规则（SOUL.md）' : 'Persona & Rules (SOUL.md)'}</span>
                    </label>
                    {selectedCandidate.hasSoul && (
                      <button
                        type="button"
                        onClick={() => setSoulExpanded((v) => !v)}
                        className="flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
                      >
                        {soulExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>{soulExpanded ? (zh ? '收起' : 'Hide') : zh ? '预览 / 编辑' : 'Preview'}</span>
                      </button>
                    )}
                  </div>
                  {!selectedCandidate.hasSoul ? (
                    <p className="mt-1 pl-6 text-[11.5px] text-[var(--text-muted)]">
                      {zh ? '源目录无 SOUL.md，导入后将生成空白灵魂文档。' : 'No SOUL.md found; a blank file will be created.'}
                    </p>
                  ) : soulExpanded ? (
                    <div className="mt-2.5">
                      <TextArea
                        rows={7}
                        maxRows={14}
                        value={draft.soulMarkdown}
                        onChange={(v) => updateDraft((cur) => ({ ...cur, soulMarkdown: v }))}
                      />
                    </div>
                  ) : selectedCandidate.summary ? (
                    <p className="mt-1.5 line-clamp-2 pl-6 text-[11.5px] leading-4 text-[var(--text-muted)]">
                      {selectedCandidate.summary}
                    </p>
                  ) : null}
                </div>

                {/* MEMORY.md + memory/ */}
                <div className="rounded-xl border border-[var(--theme-surface-border)] bg-[var(--theme-surface)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
                      <input
                        type="checkbox"
                        checked={draft.includeMemory}
                        disabled={!selectedCandidate.hasMemory || importing}
                        onChange={(e) =>
                          updateDraft((cur) => ({ ...cur, includeMemory: e.target.checked }))
                        }
                      />
                      <Brain size={14} className="text-[var(--text-faint)]" />
                      <span>{zh ? '长期记忆（MEMORY.md）' : 'Long-term Memory (MEMORY.md)'}</span>
                      {selectedCandidate.hasMemory && (
                        <span className="text-[11.5px] font-normal text-[var(--text-muted)]">
                          {zh
                            ? `${selectedCandidate.memoryFactCount} 条${selectedCandidate.memorySubdirFiles > 0 ? ` · ${selectedCandidate.memorySubdirFiles} 个日志文件` : ''}`
                            : `${selectedCandidate.memoryFactCount} facts${selectedCandidate.memorySubdirFiles > 0 ? ` · ${selectedCandidate.memorySubdirFiles} files` : ''}`}
                        </span>
                      )}
                    </label>
                    {selectedCandidate.memoryMarkdown.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMemoryExpanded((v) => !v)}
                        className="flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
                      >
                        {memoryExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>{memoryExpanded ? (zh ? '收起' : 'Hide') : zh ? '预览' : 'Preview'}</span>
                      </button>
                    )}
                  </div>
                  {!selectedCandidate.hasMemory ? (
                    <p className="mt-1 pl-6 text-[11.5px] text-[var(--text-muted)]">
                      {zh ? '未检测到已有记忆条目。' : 'No existing memory entries found.'}
                    </p>
                  ) : memoryExpanded ? (
                    <pre className="custom-scrollbar mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--theme-surface-soft)] p-2.5 text-[11.5px] leading-4 text-[var(--text-secondary)]">
                      {selectedCandidate.memoryMarkdown}
                    </pre>
                  ) : null}
                </div>

                {/* Exclusive Skills */}
                {selectedCandidate.skills.length > 0 && (
                  <div className="rounded-xl border border-[var(--theme-surface-border)] bg-[var(--theme-surface)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
                        <Wrench size={14} className="text-[var(--text-faint)]" />
                        <span>{zh ? '专属技能（skills/）' : 'Exclusive Skills (skills/)'}</span>
                        <span className="text-[11.5px] font-normal text-[var(--text-muted)]">
                          {zh
                            ? `已选 ${draft.selectedSkills.size} / ${selectedCandidate.skills.length}`
                            : `${draft.selectedSkills.size} / ${selectedCandidate.skills.length} selected`}
                        </span>
                      </div>
                    </div>

                    {customSkills.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {customSkills.map((skill) => {
                          const checked = draft.selectedSkills.has(skill.id)
                          return (
                            <label
                              key={skill.id}
                              className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--theme-surface-soft)]"
                            >
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                checked={checked}
                                disabled={importing}
                                onChange={(e) => {
                                  const on = e.target.checked
                                  updateDraft((cur) => {
                                    const next = new Set(cur.selectedSkills)
                                    if (on) next.add(skill.id)
                                    else next.delete(skill.id)
                                    return { ...cur, selectedSkills: next }
                                  })
                                }}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)]">
                                  <span className="truncate">{skill.name}</span>
                                  <span className="shrink-0 text-[11px] font-normal text-[var(--text-faint)]">
                                    {zh ? `${skill.fileCount} 文件` : `${skill.fileCount} files`}
                                  </span>
                                </span>
                                {skill.description && (
                                  <span className="block truncate text-[11px] text-[var(--text-muted)]">
                                    {skill.description}
                                  </span>
                                )}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    )}

                    {bundledSkills.length > 0 && (
                      <div className="mt-2 border-t border-[var(--theme-surface-border)] pt-2">
                        <button
                          type="button"
                          onClick={() => setShowBundledSkills((v) => !v)}
                          className="flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
                        >
                          {showBundledSkills ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span>
                            {zh
                              ? `官方内置技能（${bundledSkills.length} 个，默认不导入）`
                              : `Bundled skills (${bundledSkills.length}, skipped by default)`}
                          </span>
                        </button>
                        {showBundledSkills && (
                          <div className="mt-1.5 grid grid-cols-2 gap-1">
                            {bundledSkills.map((skill) => {
                              const checked = draft.selectedSkills.has(skill.id)
                              return (
                                <label
                                  key={skill.id}
                                  className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--theme-surface-soft)]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={importing}
                                    onChange={(e) => {
                                      const on = e.target.checked
                                      updateDraft((cur) => {
                                        const next = new Set(cur.selectedSkills)
                                        if (on) next.add(skill.id)
                                        else next.delete(skill.id)
                                        return { ...cur, selectedSkills: next }
                                      })
                                    }}
                                  />
                                  <span className="truncate">{skill.name}</span>
                                </label>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Scheduled tasks */}
                {selectedCandidate.schedules.length > 0 && (
                  <div className="rounded-xl border border-[var(--theme-surface-border)] bg-[var(--theme-surface)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--text)]">
                        <Clock size={14} className="text-[var(--text-faint)]" />
                        <span>{zh ? '定时任务' : 'Scheduled Tasks'}</span>
                      </div>
                      <span className="rounded-md bg-[var(--theme-surface-soft)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                        {zh ? '导入后默认暂停，核对后再开启' : 'Imported paused to prevent duplicates'}
                      </span>
                    </div>
                    <div className="mt-2 space-y-1.5">
                      {selectedCandidate.schedules.map((sched) => {
                        const checked = draft.selectedSchedules.has(sched.id)
                        return (
                          <label
                            key={sched.id}
                            className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--theme-surface-soft)]"
                          >
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={checked}
                              disabled={importing}
                              onChange={(e) => {
                                const on = e.target.checked
                                updateDraft((cur) => {
                                  const next = new Set(cur.selectedSchedules)
                                  if (on) next.add(sched.id)
                                  else next.delete(sched.id)
                                  return { ...cur, selectedSchedules: next }
                                })
                              }}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2 text-[12px] font-medium text-[var(--text)]">
                                <span className="truncate">{sched.name}</span>
                                <span className="shrink-0 font-mono text-[11px] font-normal text-[var(--text-muted)]">
                                  {sched.scheduleDisplay}
                                </span>
                              </span>
                              <span className="line-clamp-2 block text-[11px] leading-4 text-[var(--text-muted)]">
                                {sched.prompt}
                              </span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Footer */}
            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--theme-surface-border)] px-5 py-3">
              <Button size="sm" variant="ghost" disabled={importing} onClick={handleClose}>
                {zh ? '取消' : 'Cancel'}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!selectedCandidate || !draft || nameConflict || importing}
                onClick={() => void handleImport()}
              >
                {importing && <Loader2 size={13.5} className="animate-spin" />}
                <span>{importing ? (zh ? '正在导入…' : 'Importing…') : zh ? '确认导入 Bot' : 'Import Bot'}</span>
              </Button>
            </footer>
          </section>
        </div>
      </div>
    </dialog>
  )
}
