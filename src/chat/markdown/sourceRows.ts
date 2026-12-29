import type { Nodes, Paragraph, Root } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { parseInlineFileReference } from '../composer/slashCommands'
import { canonicalToolName, toolCallPathList, type TimelineGroupItem } from '../segments'
import { normalizeToolCallStatus } from '../toolStatus'
import type { ToolCallRecord } from '../types'
import { citationKey, hostOf, isWebCitation, remarkCitations, type CitationKey, type CitationView, type WebCitationRef } from './citationModel'
import { decodeKivioInternalUrl, localLinkTarget, type LocalTarget } from './localLink'

export type SourceInput = {
  citations?: ReadonlyMap<CitationKey, CitationView>
  items?: TimelineGroupItem[]
  text?: string
  toolCalls: ToolCallRecord[]
}

type DocumentRow = { kind: 'citation'; key: string; hit: CitationView; numbers: number[] }
type FileRow = { kind: 'file'; key: string; target: LocalTarget; href: string; read: boolean }
export type SourceRow = DocumentRow | FileRow
const parser = unified().use(remarkParse)
const fileReads = new Set(['read', 'read_file', 'view_file', 'read_text_file', 'read_many_files', 'read_multiple_files'])

function webKey(url: string) {
  if (!/^https?:\/\//i.test(url)) return null
  try {
    const parsed = new URL(url)
    if (!parsed.hostname || parsed.username || parsed.password) return null
    return parsed.href
  } catch {
    return null
  }
}

function fileKey(path: string) {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  return /^[a-z]:\//i.test(normalized) ? normalized.toLowerCase() : normalized
}

const sourceHeading = /^(?:参考(?:资料|来源|文献|链接)?|引用(?:来源)?|来源|references?|sources?)\s*[:：]?$/i

// Examine only the last Markdown block, after collecting its original links.
// A code example, unknown marker or another sentence must stay in the answer.
function sourceFooterOffset(tree: Root, citations: SourceInput['citations'], used: Set<CitationView>) {
  const last = tree.children.at(-1)
  const heading = tree.children.at(-2)
  if (!last || !heading || (last.type !== 'paragraph' && last.type !== 'list')) return
  const headed = (heading.type === 'heading' || heading.type === 'paragraph')
    && sourceHeading.test(toString(heading).trim()) && heading.children.every(n => n.type === 'text' || n.type === 'strong')

  function isSourceLine(p: Paragraph, needsLabel: boolean) {
    // First part is the label, followed by the text after each link.
    const parts = ['']
    let singleTitle: string | undefined
    for (const node of p.children) {
      if (node.type === 'text' || (node.type === 'strong' && parts.length === 1 && !parts[0])) {
        parts[parts.length - 1] += toString(node)
        continue
      }
      if (node.type !== 'link') return false
      if (node.url.startsWith('#kb-cite-')) {
        const key = citationKey(node.url.slice('#kb-cite-'.length))
        const hit = citations?.get(key)
        if (!hit || !used.has(hit) || (isWebCitation(hit) && !webKey(hit.url))) return false
        singleTitle = isWebCitation(hit) ? hit.title : hit.docName
      } else if (!webKey(node.url)) return false
      parts.push('')
    }
    const label = parts.shift()?.trim() ?? ''
    if (!parts.length || (needsLabel ? !sourceHeading.test(label) || !/[:：]$/.test(label) : label !== '')) return false
    parts[parts.length - 1] = parts[parts.length - 1].trim().replace(/[。.]$/, '')
    if (parts.length === 1) return !parts[0] || parts[0] === singleTitle
    return parts.every(title => title.length <= 180 && !/[\u005b\u005d。！？!?\n]|\.\s+\p{L}/u.test(title.trim()))
  }

  if (last.type === 'list' && headed) {
    if (!last.children.every(item => item.children.length === 1 && item.children[0].type === 'paragraph'
      && isSourceLine(item.children[0], false))) return
  } else if (last.type !== 'paragraph' || !isSourceLine(last, !headed)) return
  return (headed ? heading : last).position?.start.offset
}

// The visible timeline can be virtualized. Work from this turn's answer segments only.
// A successful read is evidence of access. A link alone is only a reference.
function collectSources({ citations, items, text, toolCalls }: SourceInput) {
  const files = new Map<string, FileRow>()
  const links = new Map<string, WebCitationRef>()
  const used = new Set<CitationView>()
  const valid = new Set<number>()
  for (const key of citations?.keys() ?? []) if (typeof key === 'number') valid.add(key)
  const collectMarkers = remarkCitations(valid, key => {
    const hit = citations?.get(key)
    if (hit) used.add(hit)
  })()

  function addFile(href: string, read: boolean, rawPath = false) {
    const target = localLinkTarget(href, rawPath ? { rawPath: true } : undefined)
    if (!target || target.folder || !target.name) return
    const key = fileKey(target.path)
    const previous = files.get(key)
    if (previous) {
      previous.read ||= read
      if (target.line && !previous.target.line) previous.target = target
    } else files.set(key, { kind: 'file', key, target, href, read })
  }

  function addLink(raw: string, label: string) {
    const href = decodeKivioInternalUrl(raw).trim()
    const key = webKey(href)
    if (!key) {
      if (href && !href.startsWith('#')) addFile(href, false)
      return
    }
    if (!links.has(key)) {
      const host = hostOf(key)
      const title = label.trim()
      links.set(key, { kind: 'web', n: 0, title: title && !/^\d+$/.test(title) ? title : host, host, url: href })
    }
  }

  function collect(markdown: string, final: boolean) {
    if (!/[\u005b\u0060<]/.test(markdown)) return markdown
    const tree = parser.parse(markdown)
    const definitions = new Map<string, string>()
    for (const child of tree.children) {
      if (child.type === 'definition') definitions.set(child.identifier, child.url)
    }
    function visit(node: Nodes) {
      if (node.type === 'link' || node.type === 'linkReference') {
        const url = node.type === 'link' ? node.url : definitions.get(node.identifier)
        if (url) addLink(url, toString(node))
      } else if (node.type === 'inlineCode') {
        const raw = node.value.trim()
        const file = parseInlineFileReference(raw.startsWith('@') ? raw.slice(1) : raw)
        if (file) addFile(file.path + (file.line ? '#L' + file.line : ''), false, true)
      } else if ('children' in node) node.children.forEach(visit)
    }
    visit(tree)
    if (citations?.size) collectMarkers(tree)
    const offset = final && sourceFooterOffset(tree, citations, used)
    return offset ? markdown.slice(0, offset).trimEnd() : markdown
  }
  if (text) text = collect(text, true)
  const last = items?.at(-1)
  for (const item of items ?? []) {
    if (item.type !== 'text' || !item.segment.text) continue
    const body = collect(item.segment.text, item === last)
    if (items && body !== item.segment.text) {
      items = [...items.slice(0, -1), { ...item, segment: { ...item.segment, text: body } }]
    }
  }
  for (const call of toolCalls) {
    if (call.sensitive || normalizeToolCallStatus(call.status) !== 'completed' || !fileReads.has(canonicalToolName(call))) continue
    for (const path of toolCallPathList(call)) addFile(path, true, true)
  }

  const indexed = new Map<string, DocumentRow>()
  for (const hit of used) {
    const key = isWebCitation(hit) ? webKey(hit.url) : JSON.stringify([hit.kbId, hit.docId, hit.docName, hit.page, hit.headingPath, hit.text])
    if (!key) continue
    const row = indexed.get(key)
    if (row) row.numbers.push(hit.n)
    else indexed.set(key, { kind: 'citation', key, hit, numbers: [hit.n] })
  }
  for (const [key, hit] of links) {
    if (!indexed.has(key)) indexed.set(key, { kind: 'citation', key, hit, numbers: [] })
  }
  return { rows: [...indexed.values(), ...files.values()], items, text }
}

export function sourceRows(input: SourceInput) {
  return collectSources(input).rows
}

// Keep the original map keys for Markdown lookup. Only the visible numbers change.
// Duplicate URLs resolve to the same row, in order of first citation in the reply.
export function answerSources(input: SourceInput) {
  const { rows, items, text } = collectSources(input)
  const ordinals = new Map<number, number>()
  rows.forEach((row, index) => {
    if (row.kind === 'citation') for (const n of row.numbers) ordinals.set(n, index + 1)
  })
  const citations = new Map<CitationKey, CitationView>()
  for (const [key, hit] of input.citations ?? []) {
    const n = ordinals.get(hit.n)
    if (n != null) citations.set(key, n === hit.n ? hit : { ...hit, n })
  }
  return { rows, citations, items, text }
}
