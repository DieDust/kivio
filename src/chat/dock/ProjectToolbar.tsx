import { useState } from 'react'
import { FlaskConical, Folders, Play, Settings2, Wrench } from 'lucide-react'
import { Button, IconButton } from '../../components/Button'
import { Select } from '../../settings/public/controls'
import { ProjectDevelopmentDialog } from '../ProjectDevelopmentDialog'
import { actionKinds, projectActionLabels, type ProjectDevelopment } from '../projectDevelopment'
import { useDockCapabilities } from './useDockCapabilities'
import { repositoryLabel, type ProjectRepositories } from './useProjectRepositories'
import { useGitBadge } from './useGitBadge'

const icons = { setup: Wrench, start: Play, verify: FlaskConical }

export function ProjectDevelopmentButton({ projectId, root, zh }: {
  projectId: string
  root: string
  zh: boolean
}) {
  const [editing, setEditing] = useState(false)
  const { state } = useGitBadge(editing ? root : '')
  const rootRights = useDockCapabilities(editing ? root : '')
  return <span className="inline-flex shrink-0">
    <IconButton size="sm" variant="ghost" label={zh ? '项目开发设置' : 'Project development'} onClick={() => setEditing(true)}>
      <Settings2 size={14} />
    </IconButton>
    {editing && <ProjectDevelopmentDialog projectId={projectId} workdir={root}
      canWorktree={rootRights.gitWrite && state?.status === 'ready'} onClose={() => setEditing(false)} />}
  </span>
}

export function ProjectToolbar({ projectId, files, root, repositories, prefs, onRun, pending, zh }: {
  files?: boolean
  projectId: string
  root: string
  repositories?: ProjectRepositories
  prefs: ProjectDevelopment | null
  onRun: (name: string, command: string) => void
  pending: boolean
  zh: boolean
}) {
  const path = repositories?.selected ?? root
  const rights = useDockCapabilities(path)
  const labels = projectActionLabels(zh)
  const unavailable = rights.loading ? (zh ? '正在检查权限' : 'Checking access')
    : zh ? '当前连接没有终端权限' : 'Terminal access unavailable on this connection'
  return <>
    <div className="@container flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border)] px-2 py-1">
      {repositories && repositories.repositories.length > 1 && <div className="min-w-0 flex-1"><Select
        ariaLabel={zh ? '选择仓库' : 'Repository'}
        value={path} size="sm" onChange={repositories.select} title={path}
        triggerIcon={<Folders size={14} />} triggerLabel={repositoryLabel(root, path)}
        options={repositories.repositories.map(value => ({ value, label: repositoryLabel(root, value), title: value }))}
      /></div>}
      {prefs && actionKinds.map(kind => {
        const command = prefs.actions[kind]
        if (!command) return null
        const Icon = icons[kind]
        return <Button key={kind} size="sm" variant="ghost" disabled={pending || !rights.terminal}
          title={rights.terminal ? path + '\n' + command : unavailable} onClick={() => onRun(labels[kind], command)}>
          <Icon className="hidden @[350px]:block" size={13} />{labels[kind]}
        </Button>
      })}
      <div className="ml-auto">
        <ProjectDevelopmentButton projectId={projectId} root={root} zh={zh} />
      </div>
      {files && root !== path && <span className="w-full px-1 text-[11px] text-[var(--text-muted)]">
        {zh ? '文件树显示整个项目，开发操作使用所选仓库。' : 'Files cover the entire project. Actions use the selected repository.'}
      </span>}
    </div>
  </>
}
