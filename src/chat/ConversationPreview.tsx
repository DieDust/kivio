import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Box, Clock3, Folder, GitBranch, GitFork, Laptop, LoaderCircle, Monitor, PauseCircle, TriangleAlert } from 'lucide-react'
import { environmentView } from '../api/environmentView'
import { i18n, type Lang } from '../components/i18n'
import { PreviewRunContext, type useConversationPreview } from './useConversationPreview'
import type { DeviceDirectory } from './devices/DeviceWorkbenchData'
import { formatRelativeTime } from './sessionLibrary/format'
import { peekProjectBranch } from './dock/useGitBadge'
import './conversationPreview.css'

type Device = Pick<DeviceDirectory, 'label' | 'online' | 'route'>
type Wait = 'approval' | 'consent' | 'input' | 'delegation'
type Preview = {
  lang: Lang
  title: string
  updatedAt: number
  summary?: string
  device?: Device
  project?: string
  workdir?: string | null
  branch?: string
  fork?: string
  model?: string
  detail?: string
  running?: boolean
  preparing?: boolean
  waiting?: Wait
  failed?: boolean
  unread?: boolean
  // Never look up a foreign host's ID in the current editor.
  conversationId?: string
  backgroundDevice?: boolean
}

const terms = {
  zh: {
    local: '本地', remote: '远程', offline: '离线', failed: '回复失败', unread: '有新回复',
    reading: '正在读取文件', search: '正在搜索网页', editing: '正在编辑文件', command: '正在运行命令',
    running: '正在生成回复', thinking: '正在思考', tool: '正在使用工具', preparing: '正在准备', retry: '正在重试',
    approval: '等待批准', input: '等待回复', consent: '等待授权', delegation: '等待子任务',
    branch: '分支', fork: '对话分支', hour: '小时', minute: '分', second: '秒',
  },
  en: {
    local: 'Local', remote: 'Remote', offline: 'Offline', failed: 'Reply failed', unread: 'New reply',
    reading: 'Reading a file', search: 'Searching the web', editing: 'Editing a file', command: 'Running a command',
    running: 'Generating a reply', thinking: 'Thinking', tool: 'Using a tool', preparing: 'Preparing', retry: 'Retrying',
    approval: 'Waiting for approval', input: 'Waiting for a reply', consent: 'Waiting for consent', delegation: 'Waiting for subtasks',
    branch: 'Branch', fork: 'Conversation fork', hour: 'h ', minute: 'm ', second: 's',
  },
}

function duration(elapsed: number, lang: Lang) {
  const seconds = Math.max(0, Math.floor(elapsed / 1000))
  const t = terms[lang]
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + t.hour : '')
    + (seconds >= 60 ? Math.floor(seconds / 60) % 60 + t.minute : '') + seconds % 60 + t.second
}

export function ConversationPreview({ anchor, ...data }: Preview & {
  anchor: NonNullable<ReturnType<typeof useConversationPreview>['anchor']>
}) {
  const { node, id, close } = anchor
  const ref = useRef<HTMLDivElement>(null)
  const { title, lang, running, preparing, waiting, failed, unread, conversationId, device } = data
  const t = terms[lang]
  const read = useContext(PreviewRunContext)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => tick(Date.now()), running ? 1000 : 30000)
    return () => window.clearInterval(interval)
  }, [running])
  const live = running && conversationId && !data.backgroundDevice ? read?.(conversationId) : null
  const run = live?.streaming ? live : null
  const currentTool = run?.toolCalls.find(tool => tool.status === 'running')
  const tool = currentTool && !currentTool.sensitive
    ? currentTool.tool_name || currentTool.toolName || currentTool.name : ''
  const activity = tool && (
    ['read', 'read_file', 'view_file', 'read_text_file'].includes(tool) ? t.reading
      : ['web_search', 'kivio_web_search'].includes(tool) ? t.search
        : ['edit', 'edit_file', 'write_file', 'apply_patch'].includes(tool) ? t.editing
          : ['bash', 'shell', 'run_command'].includes(tool) ? t.command : [t.tool, tool].join(' · ')
  )
  const status = waiting ? t[waiting] : failed ? t.failed : preparing ? t.preparing
    : run?.retryStatus ? t.retry : currentTool ? activity || t.tool
      : run?.reasoningStreaming ? t.thinking : running ? t.running : unread ? t.unread : ''
  const elapsed = run?.startedAt ? duration(now - run.startedAt, lang) : ''
  const summary = !running && !preparing && data.summary?.trim() !== title.trim() ? data.summary?.trim() : null
  const StatusIcon = waiting ? PauseCircle : failed ? TriangleAlert : running || preparing ? LoaderCircle : Clock3
  const remote = device?.route ? device.route !== 'PrimaryLocal' : Boolean(device || data.backgroundDevice || !environmentView().primaryLocal)
  const DeviceIcon = remote ? Monitor : Laptop
  const origin = remote ? (device?.label || t.remote) : t.local
  const route = device?.route === 'Ssh' ? 'SSH' : device?.route === 'KivioLink' ? 'Kivio Link' : ''
  const branch = data.branch || (data.workdir && !data.backgroundDevice ? peekProjectBranch(data.workdir) : '')
  const ago = formatRelativeTime(data.updatedAt, i18n[lang], Math.floor(now / 1000))

  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    const place = () => {
      const row = node.closest('.kv-conv-row') ?? node
      const rect = row.getBoundingClientRect()
      const right = node.closest('.chat-sidebar-shell')?.getBoundingClientRect().right ?? rect.right
      const { width, height } = card.getBoundingClientRect()
      const fits = right + 14 + width <= window.innerWidth
      const x = fits ? right + 6 : Math.min(rect.left, window.innerWidth - width - 8)
      const y = fits ? rect.top - 6 : rect.bottom + height + 14 <= window.innerHeight
        ? rect.bottom + 6 : rect.top - height - 6
      card.style.left = Math.max(8, x) + 'px'
      card.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px'
    }
    place()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null
    observer?.observe(card)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', close, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      observer?.disconnect()
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', close, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [close, node])

  return createPortal(
    <div ref={ref} role="tooltip" id={id} className="kv-thread-preview">
      <div className="flex items-baseline gap-3">
        <strong className="min-w-0 flex-1 line-clamp-2 whitespace-pre-line text-[13px] font-semibold text-[var(--text)]">{title}</strong>
        {ago && <span className="shrink-0 text-[11px]">{ago}</span>}
      </div>
      {status && <div className="mt-1.5 flex items-center gap-1.5">
        <StatusIcon size={14} aria-hidden className={running && !waiting ? 'shrink-0 motion-safe:animate-spin' : 'shrink-0'} />
        <span className="truncate">{status}</span>
        {elapsed && <span className="shrink-0 tabular-nums">· {elapsed}</span>}
      </div>}
      {summary && <div className="mt-1 line-clamp-3">{summary}</div>}
      <div className="kv-thread-preview-details">
        {data.project && <div><Folder /><span>{data.project}</span></div>}
        <div><DeviceIcon /><span>{[origin, route, device?.online === false && t.offline].filter(Boolean).join(' · ')}</span></div>
        {data.model && <div><Box /><span>{data.model}</span></div>}
        {branch && <div><GitBranch /><span>{t.branch} · {branch}</span></div>}
        {data.fork && <div><GitFork /><span>{t.fork} · {data.fork}</span></div>}
        {data.detail && <div><Clock3 /><span>{data.detail}</span></div>}
      </div>
    </div>, document.body,
  )
}
