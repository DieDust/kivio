import type { JSXElementConstructor } from 'react'
import type { I18n, Lang } from '../components/i18n'
import type { SettingsTab } from './public/tabs'

export interface SearchScope {
  physical: boolean
  themeDraft: boolean
  customProxy: boolean
  lens: boolean
  imageArchive: boolean
  screenshot: boolean
  systemOcr: boolean
  advisor: boolean
}

// Only public labels and related terms belong here. Never index field values, prompts or credentials.
function settingsRows(t: I18n, lang: Lang, scope: SearchScope) {
  const zh = lang === 'zh'
  return [
    ['general', 'language', t.language, '语言 中文 英文 English language'],
    ['general', 'uiFont', zh ? '界面字体' : 'UI font', '字体 字型 字体族 font family ziti'],
    ['general', 'codeFont', zh ? '代码字体' : 'Code font', '字体 等宽 mono monospace font ziti'],
    ['general', 'uiSize', zh ? '界面字号' : 'UI size', '字体 字号 字体大小 文字大小 缩放 font size zoom ziti zihao'],
    ['general', 'startup', t.launchAtStartup, '自启 开机 启动 startup launch', scope.physical],
    ['general', 'tray', t.launchMinimizedToTray, '托盘 后台 tray', scope.physical],
    ['general', 'keepAlive', t.keepChatWindowAlive, '后台 常驻 关闭窗口 keep alive', scope.physical],
    ['general', 'submit', t.chatRunningSubmitMode, '回车 运行中发送按键 排队 引导 Enter queue steer mid-run submit keys'],
    ['general', 'notifications', t.chatCompletionNotifications, '通知 提醒 消息 notification alert'],
    ['general', 'proxy', zh ? '代理模式' : 'Proxy mode', '网络代理 代理地址 网络设置 proxy socks5 http'],
    ['general', 'proxyAddress', zh ? '代理地址' : 'Proxy address', '网络代理 proxy url', scope.customProxy],
    ['general', 'bypass', zh ? '不走代理的地址' : 'Bypass list', '代理白名单 bypass proxy', scope.customProxy],
    ['general', 'testProxy', zh ? '测试连接' : 'Test connection', '网络代理 测试代理 proxy test'],
    ['general', 'cache', zh ? '可重建缓存占用' : 'Rebuildable cache usage', '清理缓存 存储 空间 cache storage'],
    ['general', 'disk', zh ? '宿主机磁盘缓存' : 'Host disk cache', '清理缓存 disk cache'],
    ['general', 'browserCache', zh ? '浏览器本地缓存' : 'Local browser cache', '清理缓存 IndexedDB cache'],
    ['general', 'shortcuts', zh ? '侧边栏「扩展」快捷入口' : 'Sidebar “Extensions” shortcuts', '侧栏 扩展 快捷入口 助手 sidebar extensions'],
    ['general', 'onboarding', zh ? '首次使用引导' : 'Setup wizard', '新手引导 onboarding'],
    ['themes', 'themeLibrary', zh ? '主题库' : 'Theme library', '主题库 皮肤 配色 颜色 主题导入 主题商店 skin color theme library', !scope.themeDraft],
    ['themes', 'appearance', zh ? '外观' : 'Appearance', '外观 皮肤 配色 界面风格 样式 skin appearance', !scope.themeDraft],
    ['themes', 'mode', zh ? '明暗模式' : 'Mode', '外观 深色 浅色 暗色 夜间 黑夜 护眼 暗黑 跟随系统 dark light appearance', !scope.themeDraft],
    ['themes', 'translucent', zh ? '半透明侧边栏' : 'Translucent sidebar', '侧栏 毛玻璃 透明度 blur transparency', !scope.themeDraft],
    ['hotkeys', 'openChat', t.chatHotkeyLabel, '打开聊天 热键'],
    ['hotkeys', 'closeChat', t.closeChatHotkeyLabel, '关闭聊天 热键'],
    ['hotkeys', 'inputKey', t.tabTranslate, '输入翻译快捷键'],
    ['hotkeys', 'captureKey', t.screenshotHotkey, '截图快捷键 截屏'],
    ['hotkeys', 'selectionKey', t.screenshotTextHotkey, '划词翻译'],
    ['hotkeys', 'replaceKey', t.replaceTranslateHotkey, '替换翻译'],
    ['hotkeys', 'annotationKey', t.annotateHotkeyLabel, '标注 截图快捷键'],
    ['hotkeys', 'lensKey', t.lensTabLabel, 'Lens快捷键'],
    ['chat', 'profile', zh ? '头像与名称' : 'Avatar and name', '个人资料 昵称 用户名 profile avatar name'],
    ['chat', 'workspace', zh ? '普通对话工作目录' : 'Conversation workspace', '工作区 默认目录 路径 workspace directory'],
    ['chat', 'maxOutput', t.chatMaxOutputTokens, '最大输出 上限 tokens'],
    ['chat', 'responseLanguage', t.chatDefaultLanguage, '回复语言 回答语言 language'],
    ['chat', 'codeMode', t.codeMode, '工具调用 代码模式 工具编排 code mode codemode'],
    ['chat', 'systemPrompt', t.kivioChatAgentSystemPrompt, '系统提示词 系统指令 system prompt'],
    ['mixer', 'vision', t.auxiliaryVisionModel, '视觉模型 看图 图片识别 vision'],
    ['mixer', 'video', t.videoAnalysisModel, '视频理解 video'],
    ['mixer', 'summary', t.defaultTitleSummaryModel, '摘要 标题 summary title'],
    ['mixer', 'compression', t.defaultCompressionModel, '上下文压缩 compression'],
    ['mixer', 'imageGeneration', t.defaultImageGenerationModel, '画图 图片生成 文生图 image generation'],
    ['mixer', 'optimize', t.defaultPromptOptimizeModel, '提示词优化 prompt optimization'],
    ['mixer', 'optimizePrompt', t.promptOptimizePrompt, '问题优化 prompt'],
    ['mixer', 'task', 'TASK', '子代理 思考强度 推理强度 编码 reasoning effort subagent'],
    ['mixer', 'smol', 'SMOL', '子代理 思考强度 推理强度 研究 reasoning effort subagent'],
    ['mixer', 'slow', 'SLOW', '子代理 思考强度 推理强度 审查 reasoning effort subagent'],
    ['mixer', 'advisor', t.defaultAdvisorModel, '顾问模型 advisor'],
    ['mixer', 'advisorModel', zh ? '顾问模型' : 'Advisor model', 'advisor', scope.advisor],
    ['memory', 'memory', zh ? '启用记忆' : 'Enable memory', '记忆开关 长期记忆 memory'],
    ['memory', 'memoryFolder', zh ? '记忆文件夹' : 'Memory folder', '记忆目录 路径 memory path'],
    ['translate', 'reading', zh ? '阅读目标语言' : 'Reading language', '翻译语言 划词翻译'],
    ['translate', 'outputLanguage', zh ? '输入翻译输出语言' : 'Input translation language', '翻译语言'],
    ['translate', 'translator', zh ? '输入翻译模型' : 'Input translation model', '翻译模型'],
    ['translate', 'translatorPrompt', t.translatorPrompt, '翻译提示词'],
    ['translate', 'screenshot', t.tabScreenshot, '截图翻译 截屏 OCR screenshot'],
    ['translate', 'screenshotModel', zh ? '快速翻译模型' : 'Quick translation model', '截图翻译模型', scope.screenshot],
    ['translate', 'ocr', t.ocrEngine, '文字识别 OCR', scope.screenshot && scope.systemOcr],
    ['translate', 'original', t.screenshotShowOriginal, '原文', scope.screenshot],
    ['translate', 'fullscreen', t.lensKeepFullscreen, '全屏', scope.screenshot],
    ['translate', 'cardWidth', t.translateCardWidth, '卡片宽度', scope.screenshot],
    ['translate', 'replace', t.replaceTranslateEnabled, '替换翻译', scope.screenshot],
    ['translate', 'screenshotTranslationPrompt', t.screenshotTranslationPrompt, '翻译提示词', scope.screenshot],
    ['translate', 'selectedTextTranslationPrompt', t.selectedTextTranslationPrompt, '翻译提示词', scope.screenshot],
    ['translate', 'replaceTranslationPrompt', t.replaceTranslationPrompt, '翻译提示词', scope.screenshot],
    ['lens', 'lens', zh ? '启用 Lens' : 'Enable Lens', '识屏 截图提问'],
    ['lens', 'lensModel', zh ? 'Lens 模型' : 'Lens model', '视觉模型', scope.lens],
    ['lens', 'lensLanguage', t.lensResponseLanguage, '回答语言', scope.lens],
    ['lens', 'sendToChat', t.lensSendToChat, '发送到对话', scope.lens],
    ['lens', 'order', t.lensMessageOrder, '消息排序', scope.lens],
    ['lens', 'captureHint', t.lensShowCaptureHint, '截图提示', scope.lens],
    ['lens', 'archive', t.imageArchive, '图片归档 截图保存', scope.lens],
    ['lens', 'archivePath', t.imageArchivePath, '截图保存路径', scope.lens && scope.imageArchive],
    ['lens', 'lensSystem', t.lensSystemPrompt, '系统指令', scope.lens],
    ['lens', 'lensQuestion', t.lensQuestionPrompt, '提问', scope.lens],
    ['backup', 'export', zh ? '导出到文件' : 'Export to a file', '配置备份 导出配置'],
    ['backup', 'restore', zh ? '从文件恢复' : 'Restore from a file', '导入备份 恢复配置'],
    ['backup', 'fullBackup', zh ? '聊天全量备份' : 'Full chat backup', '导出聊天 恢复聊天'],
    ['backup', 'merge', zh ? '合并导入聊天' : 'Merge chat history', '合并导入'],
    ['backup', 'webdav', zh ? '云端备份' : 'Cloud backup', 'WebDAV 同步'],
    ['about', 'autoUpdate', t.autoCheckUpdate, '自动更新 升级 update'],
    ['about', 'update', t.checkUpdate, '升级 版本 update version'],
    ['about', 'modelDatabase', zh ? '模型库' : 'Model database', '模型库更新 model database'],
  ] as const satisfies readonly (readonly [SettingsTab, string, string, string, boolean?])[]
}

export type SettingId = ReturnType<typeof settingsRows>[number][1]
export interface SearchTab { id: SettingsTab; label: string; icon: JSXElementConstructor<{ size: number; strokeWidth: number }> }
export interface SettingsHit { tab: SearchTab; id?: SettingId; label: string }

export function settingsTabNames(t: I18n, lang: Lang): Record<SettingsTab, string> {
  const zh = lang === 'zh'
  return {
    general: t.tabGeneral,
    themes: zh ? '主题' : 'Themes',
    hotkeys: t.tabHotkeys,
    providers: zh ? '供应商' : 'Providers',
    mixer: t.tabMixer,
    chat: t.tabChatClient,
    externalAgents: t.tabExternalAgents,
    im: t.chatNavIm,
    remote: zh ? '远程访问' : 'Remote Access',
    memory: t.tabMemory,
    webSearch: t.tabWebSearch,
    computerControl: zh ? '电脑操控' : 'Computer control',
    hooks: t.tabHooks,
    assistants: t.chatNavAssistants,
    sessions: t.tabSessions,
    usage: zh ? '使用统计' : 'Usage',
    backup: zh ? '备份与同步' : 'Backup & sync',
    translate: t.tabTranslation,
    lens: t.lensTabLabel,
    about: zh ? '关于' : 'About',
  }
}

const tabTerms: Partial<Record<SettingsTab, string>> = {
  general: '通用 基础 general',
  hotkeys: '快捷键 热键 shortcuts hotkeys',
  mixer: '默认模型 default models',
  memory: '记忆 memory',
  assistants: '助手 assistants',
  translate: '翻译 translation',
  backup: '备份与同步 backup & sync restore',
  about: '关于 about',
  providers: '供应商 服务商 API Key 密钥 模型配置 providers',
  themes: '主题 外观 themes',
  webSearch: '网络搜索 联网搜索 搜索引擎 web search Tavily Exa',
  externalAgents: '本地 CLI 管理 外部代理 local CLI management Claude Codex Gemini Pi',
  im: '消息渠道 飞书 微信 Telegram Slack IM channels',
  remote: '远程访问 配对 手机直连 Kivio Link remote access pairing',
  hooks: '钩子 工作流 hooks',
  computerControl: '电脑操控 浏览器控制 computer control',
  usage: '使用统计 用量 额度 成本 token usage',
  sessions: '对话库 历史记录 library sessions chat history',
}

// Restrict corrections to whole queries. One-character fuzzy matching is too broad
// for short Chinese labels, and an actual label should always outrank a correction.
const queryAliases = new Map<string, string>([
  ['皮夫', '皮肤'], ['皮付', '皮肤'], ['皮膚', '皮肤'], ['pifu', '皮肤'],
  ['换肤', '皮肤'], ['换皮', '皮肤'], ['换皮肤', '皮肤'], ['换主题', '皮肤'],
  ['主题皮肤', '皮肤'], ['皮肤主题', '皮肤'], ['主题包', '皮肤'], ['主题颜色', '配色'],
  ['主体', '主题'], ['主提', '主题'], ['zhuti', '主题'], ['theem', 'skin'],
  ['外关', '外观'], ['waiguan', '外观'], ['黑暗模式', '深色'], ['夜间模式', '深色'],
  ['深色模式', '深色'], ['浅色模式', '浅色'], ['白天模式', '浅色'],
  ['字提', '字体'], ['字休', '字体'], ['子体', '字体'], ['字體', '字体'],
  ['字浩', '字号'], ['字號', '字号'], ['文字尺寸', '字号'], ['放大字体', '字号'],
  ['快捷建', '快捷键'], ['快捷健', '快捷键'], ['快键', '快捷键'], ['热建', '热键'],
  ['密匙', '密钥'], ['秘钥', '密钥'], ['供应器', '供应商'], ['模型提供商', '供应商'],
  ['连网', '联网搜索'], ['上网搜索', '联网搜索'], ['网络代里', '网络代理'],
  ['备分', '备份'], ['云同步', '云端备份'], ['缓存清理', '清理缓存'],
  ['截屏翻译', '截图翻译'], ['扣的模式', 'codemode'], ['code模式', 'codemode'],
  ['skins', 'skin'], ['changeskin', 'skin'], ['changetheme', 'skin'], ['switchtheme', 'skin'],
  ['themepicker', 'skin'], ['thme', 'skin'], ['theeme', 'skin'], ['thems', 'skin'],
  ['personalise', 'skin'], ['personalize', 'skin'], ['colorscheme', 'skin'], ['colourscheme', 'skin'],
  ['apperance', 'appearance'], ['appearence', 'appearance'], ['apearance', 'appearance'],
  ['darkmode', 'dark'], ['nightmode', 'dark'], ['lightmode', 'light'], ['colour', 'color'],
  ['fnot', 'font'], ['fotn', 'font'], ['fonts', 'font'], ['textsize', 'fontsize'],
  ['shortuct', 'shortcut'], ['hotkeyes', 'hotkeys'], ['keybindings', 'hotkeys'],
  ['apikeys', 'apikey'], ['proivder', 'providers'], ['provdier', 'providers'],
  ['notificaitons', 'notification'], ['clearcache', '清理缓存'], ['backups', 'backup'],
])

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_“”「」-]+/g, '')
}

export function searchSettings(query: string, tabs: SearchTab[], t: I18n, lang: Lang, scope: SearchScope, other?: I18n) {
  const term = normalize(query)
  if (!term) return []
  const alternative = queryAliases.get(term)
  const rows = settingsRows(t, lang, scope)
  const otherLang = lang === 'zh' ? 'en' : 'zh'
  const otherTabs = other && settingsTabNames(other, otherLang)
  const translated = new Map(other
    ? settingsRows(other, otherLang, scope).map(row => [row[1], normalize(row[2])] as const)
    : [])
  const hits: (SettingsHit & { score: number })[] = []
  function add(tab: SearchTab, id: SettingId | undefined, label: string, aliases: string) {
    const title = normalize(label)
    const altTitle = id ? translated.get(id) : otherTabs && normalize(otherTabs[tab.id])
    const terms = normalize(aliases)
    const rank = (value: string) => {
      if (title === value || altTitle === value) return 5
      if (title.startsWith(value) || altTitle?.startsWith(value)) return 4
      if (title.includes(value) || altTitle?.includes(value)) return 3
      if (terms.includes(value)) return 2
      return id && normalize(tab.label + label).includes(value) ? 1 : 0
    }
    const direct = rank(term)
    const score = direct ? 5 + direct : alternative ? rank(alternative) : 0
    if (score) hits.push({ tab, id, label, score })
  }
  for (const tab of tabs) {
    add(tab, undefined, tab.label, tabTerms[tab.id] ?? '')
    for (const [page, id, label, aliases, visible] of rows) {
      if (tab.id === page && visible !== false) add(tab, id, label, aliases)
    }
  }
  return hits.sort((a, b) => b.score - a.score)
}
