import type { ReactNode } from 'react'
import {
  Activity,
  Bot,
  CircleCheck,
  Code2,
  FolderGit2,
  Gauge,
  KeyRound,
  Laptop,
  Link2,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react'
import type { Lang } from '../../components/i18n'
import './scenes430.css'

type Props = { lang: Lang }

function Scene({ tone, children }: { tone: string; children: ReactNode }) {
  return (
    <div aria-hidden="true" className={`rh430 rh430-${tone}`}>
      <div className="rh430-frame">{children}</div>
    </div>
  )
}

export function CodeModeScene({ lang }: Props) {
  const zh = lang === 'zh'
  return (
    <Scene tone="codemode">
      <div className="rh430-paper rh430-code-card">
        <div className="rh430-head">
          <span className="rh430-row">
            <Code2 />
            <strong>{zh ? 'Code Mode 沙箱编排' : 'Code Mode Sandbox'}</strong>
          </span>
          <span className="rh430-pill rh430-indigo-pill">
            <Sparkles />
            {zh ? 'TS 剥离' : 'TS Strip'}
          </span>
        </div>

        <div className="rh430-sandbox">
          <div><span className="rh430-kw">const</span> hits = <span className="rh430-kw">await</span> <span className="rh430-fn">search_tools</span>(<span className="rh430-dim">&quot;issues&quot;</span>)</div>
          <div><span className="rh430-kw">const</span> open = <span className="rh430-kw">await</span> <span className="rh430-fn">mcp.github.list</span>()</div>
          <div className="rh430-dim">{zh ? '// 单轮组合调用，避免工具结果撑爆上下文' : '// Compose tools in one turn, keep context slim'}</div>
        </div>
      </div>

      <div className="rh430-paper rh430-mcp-card">
        <div className="rh430-row" style={{ fontSize: '0.86em', color: '#312e81' }}>
          <Zap />
          <strong>{zh ? '按需发现与 MCP 别名路由' : 'On-Demand Discovery & MCP Aliases'}</strong>
        </div>
        <div className="rh430-chip-row">
          <span className="rh430-chip">tool_search</span>
          <span className="rh430-chip">tool_call</span>
          <span className="rh430-chip">mcp.alias</span>
          <span className="rh430-chip">{zh ? 'Markdown 链接交付' : 'Link delivery'}</span>
        </div>
      </div>
    </Scene>
  )
}

export function BotsCollabScene({ lang }: Props) {
  const zh = lang === 'zh'
  return (
    <Scene tone="bots">
      <div className="rh430-paper rh430-room-card">
        <div className="rh430-head">
          <span className="rh430-row">
            <Bot />
            <strong>{zh ? 'Bot 群聊主控协作' : 'Bot Group Orchestration'}</strong>
          </span>
          <span className="rh430-pill rh430-teal-pill">
            <CircleCheck />
            {zh ? '可重试改派' : 'Retry & Reassign'}
          </span>
        </div>

        <div className="rh430-msg-stack">
          <div className="rh430-msg is-lead">
            <span className="rh430-avatar rh430-av-a">L</span>
            <div className="rh430-msg-body">
              <strong>{zh ? '主控 Bot · 路由派工' : 'Lead Bot · Routing'}</strong>
              <span>{zh ? '共享工作区已授权，分发给研发与审查席位' : 'Workspace shared, assigning dev & review seats'}</span>
            </div>
          </div>
          <div className="rh430-msg">
            <span className="rh430-avatar rh430-av-b">D</span>
            <div className="rh430-msg-body">
              <strong>{zh ? '席位回复内联展示' : 'Inline Seat Activity'}</strong>
              <span>{zh ? '完成定时触发核对并回写事项闭环' : 'Schedule verified and item board closed'}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="rh430-paper rh430-import-card">
        <div className="rh430-row" style={{ fontSize: '0.86em', color: '#065f46' }}>
          <FolderGit2 />
          <strong>{zh ? '四大生态一键导入 Bot' : 'One-Click Bot Import'}</strong>
        </div>
        <div className="rh430-import-chips">
          <span className="rh430-import-chip">Orca</span>
          <span className="rh430-import-chip">Hermes</span>
          <span className="rh430-import-chip">OpenBot</span>
          <span className="rh430-import-chip">OpenClaw</span>
        </div>
      </div>
    </Scene>
  )
}

export function KivioLinkScene({ lang }: Props) {
  const zh = lang === 'zh'
  return (
    <Scene tone="link">
      <div className="rh430-paper rh430-pair-card">
        <div className="rh430-head">
          <span className="rh430-row">
            <Link2 />
            <strong>{zh ? '自建 Kivio Link 配对' : 'Self-Hosted Kivio Link'}</strong>
          </span>
          <span className="rh430-pill rh430-blue-pill">
            <ShieldCheck />
            {zh ? '直连优先' : 'Direct First'}
          </span>
        </div>

        <div className="rh430-route">
          <span className="rh430-node"><Laptop />{zh ? '本机' : 'Desktop'}</span>
          <span className="rh430-dash" />
          <span className="rh430-node"><Server />{zh ? '自建节点' : 'Self-host'}</span>
        </div>

        <div className="rh430-code-badge">
          <span>{zh ? '配对码 · KV-842-91A' : 'Pair · KV-842-91A'}</span>
          <span>{zh ? '已连接' : 'Linked'}</span>
        </div>
      </div>

      <div className="rh430-paper rh430-handoff-card">
        <div className="rh430-row" style={{ fontSize: '0.86em', color: '#1e3a8a' }}>
          <KeyRound />
          <strong>{zh ? '局域网 DPoP 与安卓资料同步' : 'LAN DPoP & Mobile Profile Sync'}</strong>
        </div>
        <div className="rh430-dpop-line">
          <CircleCheck />
          <span>{zh ? 'HTTP 浏览器密钥兜底 · 资料分页读取' : 'HTTP key fallback · paginated profiles'}</span>
        </div>
      </div>
    </Scene>
  )
}

export function PreviewAndSearchScene({ lang }: Props) {
  const zh = lang === 'zh'
  return (
    <Scene tone="preview">
      <div className="rh430-paper rh430-source-card">
        <div className="rh430-head">
          <span className="rh430-row">
            <Search />
            <strong>{zh ? '统一来源预览与引用校正' : 'Unified Sources & Citations'}</strong>
          </span>
          <span className="rh430-pill rh430-amber-pill">
            {zh ? '零重复' : 'Deduplicated'}
          </span>
        </div>

        <div className="rh430-src-list">
          <div className="rh430-src-row">
            <span className="rh430-src-idx">1</span>
            <span>{zh ? '网页与文件共用一张来源卡片' : 'Web & file previews share one list'}</span>
          </div>
          <div className="rh430-src-row">
            <span className="rh430-src-idx">2</span>
            <span>{zh ? '文末重复引用自动合并并对齐角标' : 'Duplicate refs folded & re-indexed'}</span>
          </div>
          <div className="rh430-src-row">
            <span className="rh430-src-idx">3</span>
            <span>{zh ? '中英文设置秒搜并直达对应行' : 'Bilingual settings search to row'}</span>
          </div>
        </div>
      </div>

      <div className="rh430-paper rh430-speed-card">
        <div className="rh430-row" style={{ fontSize: '0.86em', color: '#9a3412' }}>
          <Activity />
          <strong>{zh ? '实时生成速度与悬停详情' : 'Live Speed & Hover Previews'}</strong>
        </div>
        <div className="rh430-meta-strip">
          <span>68.4 tok/s</span>
          <span>{zh ? '悬停看均速与分支' : 'Avg & branch on hover'}</span>
        </div>
      </div>
    </Scene>
  )
}

export function WorkbenchPolishScene({ lang }: Props) {
  const zh = lang === 'zh'
  const cells = Array.from({ length: 22 }, (_, i) => i)
  return (
    <Scene tone="polish">
      <div className="rh430-paper rh430-cli-card">
        <div className="rh430-head">
          <span className="rh430-row">
            <Terminal />
            <strong>{zh ? '本地 CLI 主从分栏管理' : 'CLI Master-Detail Manager'}</strong>
          </span>
          <span className="rh430-pill rh430-violet-pill">
            <Gauge />
            {zh ? '零偏移' : 'Low CLS'}
          </span>
        </div>

        <div className="rh430-split">
          <div className="rh430-split-nav">
            <div className="rh430-split-item is-active"><i className="rh430-dot-ok" />Claude</div>
            <div className="rh430-split-item"><i className="rh430-dot-ok" />Codex</div>
            <div className="rh430-split-item"><i className="rh430-dot-ok" />Gemini</div>
          </div>
          <div className="rh430-split-detail">
            <strong>{zh ? '独立滚动详情与版本状态' : 'Version & Account Card'}</strong>
            <span style={{ color: '#64748b' }}>
              {zh ? '一键全部更新 · 重新扫描 · 账号刷新' : 'Update all · rescan · account refresh'}
            </span>
          </div>
        </div>
      </div>

      <div className="rh430-paper rh430-meter-card">
        <div className="rh430-row" style={{ fontSize: '0.86em', color: '#3f2d9c' }}>
          <Sparkles />
          <strong>{zh ? '点阵上下文仪表与石墨暗色' : 'Dot-Matrix Meter & Graphite'}</strong>
        </div>
        <div className="rh430-dot-bar">
          {cells.map((i) => (
            <i key={i} className={i < 9 ? 'is-mid' : i < 15 ? 'is-lit' : undefined} />
          ))}
        </div>
        <div className="rh430-stat-row">
          <span className="rh430-stat-chip">{zh ? '抽屉平滑过渡' : 'Smooth drawers'}</span>
          <span className="rh430-stat-chip">{zh ? '侧栏拖拽归集' : 'Drag between sets'}</span>
          <span className="rh430-stat-chip">{zh ? '轻盈输入框' : 'Calm composer'}</span>
        </div>
      </div>
    </Scene>
  )
}
