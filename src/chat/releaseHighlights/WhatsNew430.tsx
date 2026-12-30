import type { ReleaseHighlightEntry } from './catalog'
import {
  BotsCollabScene,
  CodeModeScene,
  KivioLinkScene,
  PreviewAndSearchScene,
  WorkbenchPolishScene,
} from './Scenes430'

export const whatsNew430: ReleaseHighlightEntry = {
  id: 'release-4.3.0-agent-workbench',
  version: '4.3.',
  slides: [
    {
      eyebrow: { zh: 'v4.3.0 · Code Mode 与按需工具', en: 'v4.3.0 · Code Mode & On-Demand Tools' },
      title: { zh: 'Code Mode 沙箱与按需工具', en: 'Code Mode sandbox & on-demand tools' },
      paragraphs: [
        {
          zh: '内置沙箱支持 TS 类型剥离、MCP 别名与按需工具发现，长任务上下文更干净。',
          en: 'Run multi-step tool scripts in the Code Mode sandbox with TS stripping, MCP aliases, and on-demand discovery.',
        },
      ],
      features: [
        {
          title: { zh: 'TS 类型剥离与沙箱执行', en: 'TS stripping & sandboxed runs' },
          desc: {
            zh: '脚本内组合多步工具调用，不刷屏主对话。',
            en: 'Compose multi-step calls without flooding the main chat.',
          },
        },
        {
          title: { zh: '按需发现与 MCP 别名', en: 'On-demand discovery & aliases' },
          desc: {
            zh: '外部 MCP 工具按需挂载，减少 Schema 占用。',
            en: 'Mount tools only when needed to cut schema overhead.',
          },
        },
        {
          title: { zh: 'Markdown 链接交付产物', en: 'Link-based artifact delivery' },
          desc: {
            zh: '下线冗余交付工具，回复中直接预览和打开。',
            en: 'Retired redundant helpers for direct clickable Markdown links.',
          },
        },
      ],
      visual: { kind: 'custom', render: (lang) => <CodeModeScene lang={lang} /> },
      secondaryLabel: { zh: '跳过', en: 'Skip' },
    },
    {
      eyebrow: { zh: 'Bot 群聊协作与多端导入', en: 'Bot Groups & Imports' },
      title: { zh: '群聊主控派工与 Bot 导入', en: 'Group Bot orchestration & imports' },
      paragraphs: [
        {
          zh: '群聊升级主控路由、席位内联展示与工作区授权，支持四大生态一键导入。',
          en: 'Lead-Bot routing, inline seat replies, shared workspaces, and imports from four Bot ecosystems.',
        },
      ],
      features: [
        {
          title: { zh: '四生态一键导入 Bot', en: 'Import from four ecosystems' },
          desc: {
            zh: '从新建菜单导入 Orca、Hermes、OpenBot、OpenClaw。',
            en: 'Import Orca, Hermes, OpenBot, and OpenClaw Bots in one click.',
          },
        },
        {
          title: { zh: '共享工作区与重试改派', en: 'Shared workspaces & reassignment' },
          desc: {
            zh: '统一授权目录边界，失败任务可直接重试或改派。',
            en: 'Grant shared workspace access once and retry or reassign tasks.',
          },
        },
        {
          title: { zh: '跨设备多 Bot 协作', en: 'Cross-device Bot workflows' },
          desc: {
            zh: '结合定时自动化与直连优先路由，协同收尾任务。',
            en: 'Pair scheduled automations with direct-first Peer routing.',
          },
        },
      ],
      visual: { kind: 'custom', render: (lang) => <BotsCollabScene lang={lang} /> },
    },
    {
      eyebrow: { zh: '跨设备连接与自建服务', en: 'Remote Access & Kivio Link' },
      title: { zh: '自建 Kivio Link 配对直连', en: 'Self-hosted Kivio Link & pairing' },
      paragraphs: [
        {
          zh: 'kivio-link 独立仓库并支持配对码连接，局域网 HTTP 浏览器也可安全登录。',
          en: 'kivio-link moves to its own repo with pairing codes and LAN HTTP browser DPoP fallback.',
        },
      ],
      features: [
        {
          title: { zh: '自建服务配对码接入', en: 'Self-hosted pairing codes' },
          desc: {
            zh: '填写服务地址与配对码即连，Peer 节点直连优先。',
            en: 'Connect to your own broker with a code and direct-first routing.',
          },
        },
        {
          title: { zh: '局域网 HTTP 登录兜底', en: 'LAN HTTP DPoP fallback' },
          desc: {
            zh: '内网纯 HTTP 支持 ES256 DPoP，移动端访问更稳。',
            en: 'Supports ES256 DPoP over plain LAN HTTP for mobile browsers.',
          },
        },
        {
          title: { zh: '安卓分页与接力弹窗修复', en: 'Android paging & handoff polish' },
          desc: {
            zh: '按协议分页读取资料，修复接力弹窗边框裁切。',
            en: 'Paginates profiles and keeps handoff dialog borders intact.',
          },
        },
      ],
      visual: { kind: 'custom', render: (lang) => <KivioLinkScene lang={lang} /> },
    },
    {
      eyebrow: { zh: '统一预览 · 引用校正 · 秒搜', en: 'Previews · Citations · Search' },
      title: { zh: '统一来源预览与引用校正', en: 'Unified previews & clean citations' },
      paragraphs: [
        {
          zh: '合并网页与文件来源列表，折叠重复引用并校正角标，设置页支持中英文秒搜。',
          en: 'Unified source lists, folded citations, live token speed, and bilingual row-level settings search.',
        },
      ],
      features: [
        {
          title: { zh: '统一来源卡片与去重', en: 'Unified sources & folded refs' },
          desc: {
            zh: '网页与文件共用预览，文末重复来源自动合并。',
            en: 'One preview card for web and files with synced inline markers.',
          },
        },
        {
          title: { zh: '悬停预览与实时速度', en: 'Hover previews & live speed' },
          desc: {
            zh: '悬停看进度、设备、分支与图标，实时显示 tok/s。',
            en: 'See progress, devices, branches, icons, and live tok/s on hover.',
          },
        },
        {
          title: { zh: '中英文设置行级定位', en: 'Bilingual row-level search' },
          desc: {
            zh: '关键词直达目标行，统一输入栏提示与文件预览。',
            en: 'Jump to any setting row with unified composer tooltips.',
          },
        },
      ],
      visual: { kind: 'custom', render: (lang) => <PreviewAndSearchScene lang={lang} /> },
    },
    {
      eyebrow: { zh: '本地 CLI · 动效 · 视觉打磨', en: 'CLI Manager · Motion · Polish' },
      title: { zh: '主从式 CLI 管理与体验打磨', en: 'Master-detail CLI & calmer UI' },
      paragraphs: [
        {
          zh: 'CLI 设置改为双栏卡片，上下文条升级为 SVG 点阵仪表，消除多处加载偏移。',
          en: 'Master-detail CLI settings, SVG dot-matrix context meter, refined Graphite dark mode, and low layout shift.',
        },
      ],
      features: [
        {
          title: { zh: '本地 CLI 主从分栏', en: 'Master-detail CLI settings' },
          desc: {
            zh: '左栏看状态与精简版本，右栏管理更新与账号。',
            en: 'Status list on the left, updates and accounts on the right.',
          },
        },
        {
          title: { zh: '平滑过渡与点阵仪表', en: 'Motion & dot-matrix meter' },
          desc: {
            zh: '分组平滑展开并支持拖拽归集，刻度更清晰。',
            en: 'Smooth group transitions, drag-to-set, and crisp dot ticks.',
          },
        },
        {
          title: { zh: '弱网稳态与输入框收敛', en: 'Stability & composer polish' },
          desc: {
            zh: '消除加载偏移，调轻描边并修复项目选择器。',
            en: 'Zero-shift loads, lighter composer border, cleaner picker.',
          },
        },
      ],
      visual: { kind: 'custom', render: (lang) => <WorkbenchPolishScene lang={lang} /> },
      primaryCta: { label: { zh: '开始使用', en: 'Get Started' }, action: { kind: 'dismiss' } },
    },
  ],
}
