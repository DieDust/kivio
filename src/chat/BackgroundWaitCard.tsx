import { useState, useSyncExternalStore } from 'react'
import { ChevronDown, CirclePause, Play, RefreshCw, Square, Terminal } from 'lucide-react'
import { api, type BackgroundTaskInfo } from '../api/tauri'
import { environmentReadScope, subscribeReadScope } from '../api/environmentView'
import { Button, IconButton } from '../components/Button'
import { notifyError } from '../components/appNoticeStore'
import { useT } from '../components/i18n'
import { formatTaskElapsed } from './subagents/backgroundTasks'
import { stopBackgroundTask, useBackgroundTasks } from './subagents/useBackgroundTasks'

type Observation = { jobId: string; quietSecs: number; elapsedSecs: number; reason: string }

function observations(detail?: string | null): Observation[] {
  try {
    const parsed: unknown = JSON.parse(detail ?? '[]')
    if (Array.isArray(parsed)) return parsed.filter(item =>
      item && typeof item.jobId === 'string' && item.jobId.length > 0
      && Number.isSafeInteger(item.quietSecs) && item.quietSecs >= 0
      && Number.isSafeInteger(item.elapsedSecs) && item.elapsedSecs >= 0
      && typeof item.reason === 'string',
    )
  } catch { /* Older hosts may have sent an unstructured detail. */ }
  return []
}

function JobRow({ info, task, conversationId }: {
  info: Observation
  task?: BackgroundTaskInfo
  conversationId: string | null
}) {
  const t = useT()
  const [stopping, setStopping] = useState(false)
  const [log, setLog] = useState<string | null>()
  const [reading, setReading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const running = task?.status === 'running'
  const hint = info.reason === 'input' ? t.chatWaitInput
    : info.reason === 'repeated' ? t.chatWaitRepeated
      : info.reason === 'active' ? t.chatWaitActive
        : info.reason === 'quiet' ? t.chatWaitQuiet : t.chatWaitUnknown
  const status = !task ? t.chatWaitMissing : task.status === 'completed' ? t.chatWaitCompleted
    : task.status === 'failed' ? t.chatWaitFailed : task.status === 'stopped' ? t.chatWaitStopped : hint
  const stop = async () => {
    if (!conversationId || !task || !running || stopping) return
    setStopping(true)
    try { await stopBackgroundTask(conversationId, task) }
    catch (error) { notifyError(error instanceof Error ? error.message : String(error)) }
    finally { setStopping(false) }
  }
  const read = async () => {
    if (!conversationId || !task || reading) return
    setReading(true)
    setUnavailable(false)
    setLog(null)
    try {
      const jobs = await api.chatListBackgroundTasks(conversationId, task.id)
      const tail = jobs.find(job => job.source === 'builtin' && job.id === task.id)?.logTail
      if (typeof tail === 'string') setLog(tail)
      else setUnavailable(true)
    } catch { setUnavailable(true) }
    finally { setReading(false) }
  }
  const expanded = log !== undefined
  return (
    <div className="min-w-0 space-y-2 border-t border-border pt-3 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        <Terminal size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <code className="custom-scrollbar max-h-20 min-w-0 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{task?.title || status}</code>
      </div>
      {task && <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground">
        <span>{status}</span>
        {running && <span className="tabular-nums">{t.chatWaitTime
          .replace('{elapsed}', formatTaskElapsed(info.elapsedSecs))
          .replace('{quiet}', formatTaskElapsed(info.quietSecs))}</span>}
      </div>}
      {task && <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="sm" aria-expanded={expanded} disabled={reading}
          onClick={() => expanded ? setLog(undefined) : void read()}>
          <ChevronDown size={13} className={expanded ? 'rotate-180' : ''} aria-hidden="true" />
          {expanded ? t.chatWaitHideLogs : t.chatWaitLogs}
        </Button>
        {expanded && <IconButton size="xs" disabled={reading} label={t.chatWaitRefreshLogs} onClick={() => void read()}>
          <RefreshCw size={13} aria-hidden="true" />
        </IconButton>}
        {running && <Button variant="ghost" size="sm" disabled={stopping} onClick={() => void stop()}>
          <Square size={12} aria-hidden="true" />
          {t.chatWaitStop}
        </Button>}
      </div>}
      {expanded && <pre aria-live="off" className="custom-scrollbar max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-surface px-3 py-2 font-mono leading-relaxed [overflow-wrap:anywhere]">
        {reading ? t.chatWaitLoading : unavailable ? t.chatWaitLogUnavailable : log?.trimEnd() || t.chatWaitEmptyLog}
      </pre>}
    </div>
  )
}

export function BackgroundWaitCard({ conversationId, detail, onContinue }: {
  conversationId: string | null
  detail?: string | null
  onContinue?: () => void
}) {
  const t = useT()
  const scope = useSyncExternalStore(subscribeReadScope, environmentReadScope, environmentReadScope)
  const observed = observations(detail)
  const tasks = useBackgroundTasks(conversationId, observed.length > 0)
  const jobs = observed.map(info => ({
    info, task: tasks.find(task => task.source === 'builtin' && task.id === info.jobId),
  }))
  const running = jobs.some(({ task }) => task?.status === 'running')
  const finished = jobs.length > 0 && jobs.every(({ task }) => task && task.status !== 'running')
  return (
    <section className="my-2 w-full min-w-0 max-w-xl space-y-3 rounded-xl border border-border bg-surface-soft px-4 py-3 text-foreground"
      role="status" data-degraded-kind="background_wait" aria-label={t.chatWaitReview}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            <CirclePause size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            {finished ? t.chatWaitFinished : t.chatWaitReview}
          </div>
          {running && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.chatWaitPaused}</p>}
        </div>
        {onContinue && <Button size="sm" onClick={onContinue}>
          <Play size={13} aria-hidden="true" />
          {running ? t.chatWaitContinue : t.chatContinueRun}
        </Button>}
      </div>
      {jobs.map(({ info, task }) => <JobRow key={[scope, conversationId, info.jobId].join('/')}
        conversationId={conversationId} info={info} task={task} />)}
    </section>
  )
}
