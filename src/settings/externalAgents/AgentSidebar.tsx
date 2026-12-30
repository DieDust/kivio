import { ArrowUpCircle } from 'lucide-react'
import type { DetectedExternalAgent } from '../../api/externalCliSettings'
import { AgentIcon } from '../../components/AgentIcon'
import { i18n, type Lang } from '../../components/i18n'
import { getCliInstallJob } from '../cliInstallJobs'
import { cliInstallWaitLabel, deriveCliMaintenance, getCliInstallInfo } from './cliMaintenance'
import { formatCliVersion } from './cliVersions'

export type AgentRow = {
  agent: DetectedExternalAgent
  disabled: boolean
  /** 它现在走哪个供应商 / 登没登录。只对已安装且启用的 CLI 有意义。 */
  summary: string
  /** 需要用户处理（例如未登录）。 */
  attention: boolean
}

function rowTone(row: AgentRow, running: boolean): 'ok' | 'warn' | 'off' {
  if (running) return 'ok'
  if (!row.agent.available || row.disabled) return 'off'
  if (row.attention) return 'warn'
  return 'ok'
}

/**
 * 统一主从卡片的左侧 CLI 列表：无行内开关、无外框套框，
 * 宽屏纵向独立滚动，窄屏自动折成顶部横向滚动条。
 */
export function AgentSidebar({
  lang,
  rows,
  selectedId,
  onSelect,
  scanning,
  scanFailed,
}: {
  lang: Lang
  rows: AgentRow[]
  selectedId: string | null
  onSelect: (id: string) => void
  scanning: boolean
  scanFailed: boolean
}) {
  const t = i18n[lang]
  const installedRows = rows.filter((row) => row.agent.available)
  const uninstalledRows = rows.filter((row) => !row.agent.available)

  const renderRow = (row: AgentRow) => {
    const { agent, disabled, summary, attention } = row
    const maintenance = deriveCliMaintenance(agent, getCliInstallInfo(agent.id))
    const version = agent.available ? formatCliVersion(maintenance.localVersion) : null
    const job = getCliInstallJob(agent.id)
    const waitLabel = cliInstallWaitLabel(job, agent.name, t)
    const statusLabel = waitLabel ?? (job.running ? t.externalAgentsInstalling : null)
    const selected = agent.id === selectedId
    const off = disabled || !agent.available
    const tone = rowTone(row, job.running)
    return (
      <button
        key={agent.id}
        type="button"
        className={`kv-cli-shell-row${selected ? ' active' : ''}${off ? ' is-off' : ''}`}
        onClick={() => onSelect(agent.id)}
        aria-current={selected ? 'true' : undefined}
        data-tauri-drag-region="false"
      >
        <span className="kv-cli-shell-icon" aria-hidden="true">
          <AgentIcon id={agent.id} size={20} />
        </span>
        <span className="kv-cli-shell-text">
          <span className="kv-cli-shell-title">
            <span className="kv-cli-shell-name">{agent.name}</span>
            {version && (
              <span className="kv-cli-shell-version" title={maintenance.localVersion ?? undefined}>
                {version}
              </span>
            )}
            {job.running ? (
              <span
                className="kv-cli-updating-dot"
                aria-label={statusLabel ?? t.externalAgentsInstalling}
              />
            ) : (
              !off &&
              maintenance.state === 'outdated' && (
                <span
                  className="kv-cli-nav-update"
                  title={t.externalAgentsUpdateAvailable.replace(
                    '{version}',
                    maintenance.latestVersion ?? '',
                  )}
                >
                  <ArrowUpCircle size={13} aria-hidden="true" />
                </span>
              )
            )}
          </span>
          <span className="kv-cli-shell-subline">
            <span className={`kv-cli-dot is-${tone}`} aria-hidden="true" />
            <span className={`kv-cli-nav-sub${!statusLabel && attention ? ' warn' : ''}`}>
              {statusLabel ?? summary}
            </span>
          </span>
        </span>
      </button>
    )
  }

  return (
    <nav className="kv-cli-shell-nav custom-scrollbar" aria-label={t.tabExternalAgents}>
      <div className="kv-cli-shell-list">
        {installedRows.map(renderRow)}
        {uninstalledRows.length > 0 && (
          <>
            {installedRows.length > 0 && (
              <div className="kv-cli-shell-group">{t.externalAgentsNotInstalled}</div>
            )}
            {uninstalledRows.map(renderRow)}
          </>
        )}
        {rows.length === 0 && (
          <p className="kv-cli-nav-empty">
            {scanning
              ? t.externalAgentsRescanning
              : scanFailed
                ? t.externalAgentsDetectFailed
                : t.externalAgentsEmpty}
          </p>
        )}
      </div>
    </nav>
  )
}
