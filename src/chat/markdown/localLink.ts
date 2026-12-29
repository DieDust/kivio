import { api } from '../../api/tauri'
import { notifyError } from '../../components/appNoticeStore'
import { isSourceCodeFile } from '../../components/fileIconVisual'
import { requestDockPreview } from '../dock/dockPreview'
import { ROOT_FILE_LINE_RE, stripAsciiControlChars } from './markdownUtils'

export function localLinkTarget(href: string) {
  // 先解码、剥离 ASCII 控制字符并 trim，避免 `java\tscript:` 或 `file%3A//evil.example/...` 绕过协议与主机校验。
  const normalized = stripAsciiControlChars(safeDecodeURIComponent(href)).trim()
  if (!normalized) return null
  if (
    /^[a-z][\w+.-]*:/i.test(normalized)
    && !/^(?:sandbox:\/\/|sandbox:\/|file:\/\/|[a-z]:[\\/])/i.test(normalized)
    && !ROOT_FILE_LINE_RE.test(normalized)
  ) {
    return null
  }
  const position = /(?:#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?|:(\d+)(?:[:-]\d+)?)$/i.exec(normalized)
  let path = position ? normalized.slice(0, position.index) : normalized.replace(/(\.(?:md|markdown))#[^/\\]*$/i, '$1')
  path = path.trim()
  if (!path) return null
  if (/^sandbox:\/\//i.test(path)) {
    path = `/${path.slice('sandbox://'.length).replace(/^\/+/, '')}`
  } else if (/^sandbox:\//i.test(path)) {
    path = path.slice('sandbox:'.length)
  } else if (/^file:\/\//i.test(path)) {
    try {
      const url = new URL(path)
      if (url.hostname && url.hostname !== 'localhost') return null
      path = stripAsciiControlChars(safeDecodeURIComponent(url.pathname))
    } catch {
      return null
    }
  } else if (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) {
    return null
  }
  path = path.replace(/^\/(?=[a-z]:[\\/])/i, '')
  if (!path || /^[\\/]{2}/.test(path)) return null
  const folder = /[\\/]$/.test(path)
  const trimmed = path.replace(/[\\/]+$/, '')
  const name = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1)
  const extensionless = EXTENSIONLESS_FILES.has(name.toLowerCase())
  const looksLikeFile = /\.[^.]+$/.test(name) || extensionless
  const line = position ? Number(position[1] ?? position[2]) : undefined
  // HTML 页面默认交给系统浏览器打开；只有显式带行号（如 index.html:42 / #L42）时才在右侧栏查看源码。
  const preview = !folder
    && (line !== undefined || !BROWSER_DOCUMENT_SUFFIX.test(name))
    && (extensionless || isSourceCodeFile(name) || TEXT_FILE_SUFFIX.test(name))
  return { path, name, folder: folder || !looksLikeFile, preview, line }
}

export const BROWSER_DOCUMENT_SUFFIX = /\.(?:html?|xhtml)$/i
export const TEXT_FILE_SUFFIX = /\.(?:md|markdown|mdx|rst|txt|log|tex|bib|jsonc?|jsonl|ya?ml|toml|ini|cfg|conf|env|properties|xml|csv|tsv|lock|diff|patch|gitignore|gitattributes|editorconfig|cs|fs|dart|lua|pl|r|scala|gradle|clj|exs?|erl|hs|ml|mm?|s|asm|zig|proto|graphql|sass|styl|sol|tf|cmake|ipynb|fish|psm1|cmd|astro)$/i
export const EXTENSIONLESS_FILES = new Set(['makefile', 'dockerfile', 'license', 'readme', 'changelog', 'procfile', 'gemfile', 'rakefile', 'justfile'])

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function decodeKivioInternalUrl(value: string): string {
  const internalLink = /^https:\/\/kivio\.local\/__kivio-(file|local)\?target=(.*)$/i.exec(value)
  return internalLink ? safeDecodeURIComponent(internalLink[2]) : value
}

export type LocalTarget = NonNullable<ReturnType<typeof localLinkTarget>>

export function openLocalTarget(
  localTarget: LocalTarget,
  cleanedHref: string,
  conversationId: string | null | undefined,
  errorLabel: string,
) {
  if (localTarget.preview && requestDockPreview(localTarget.path, { line: localTarget.line, conversationId })) return
  const path = localTarget.line !== undefined || !/^file:\/\//i.test(cleanedHref)
    ? localTarget.path : cleanedHref
  void api
    .openLocalFile(path, conversationId)
    .catch((err) => notifyError(errorLabel + String(err)))
}
