import type { Nodes } from 'mdast'
import { toString } from 'mdast-util-to-string'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { parseInlineFileReference } from '../composer/slashCommands'
import { canonicalToolName, toolCallPathList, type TimelineGroupItem } from '../segments'
import { normalizeToolCallStatus } from '../toolStatus'
import type { ToolCallRecord } from '../types'
import { hostOf, isWebCitation, remarkCitations, type CitationKey, type CitationView, type WebCitationRef } from './citationModel'
import { decodeKivioInternalUrl, localLinkTarget, type LocalTarget } from './localLink'

export type SourceInput = {
  citations?: ReadonlyMap<CitationKey, CitationView>
  items?: TimelineGroupItem[]
  text?: string
  toolCalls: ToolCallRecord[]
}

type DocumentRow = { kind: 'citation'; key: string; hit: CitationView; numbers: number[] }
type FileRow = { kind: 'file'; key: string; target: LocalTarget; href: string; read: boolean }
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

// The visible timeline can be virtualized. Work from this turn's answer segments only.
// A successful read is evidence of access. A link alone is only a reference.
export function sourceRows({ citations, items, text, toolCalls }: SourceInput): (DocumentRow | FileRow)[] {
  const files = new Map<string, FileRow>()
  const links = new Map<string, WebCitationRef>()
  const used = new Set<CitationView>()
  const valid = new Set<number>()
  for (const key of citations?.keys() ?? []) if (typeof key === 'number') valid.add(key)
  const collectMarkers = remarkCitations(valid, key => {
    const hit = citations?.get(key)
    if (hit) used.add(hit)
  })()

  function addFile(href: string, read: boolean) {
    const target = localLinkTarget(href)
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

  function collect(markdown: string) {
    if (!/[\u005b\u0060<]/.test(markdown)) return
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
        if (file) addFile(file.path + (file.line ? '#L' + file.line : ''), false)
      } else if ('children' in node) node.children.forEach(visit)
    }
    visit(tree)
    if (citations?.size) collectMarkers(tree)
  }
  if (text) collect(text)
  for (const item of items ?? []) {
    if (item.type === 'text' && item.segment.text) collect(item.segment.text)
  }
  for (const call of toolCalls) {
    if (call.sensitive || normalizeToolCallStatus(call.status) !== 'completed' || !fileReads.has(canonicalToolName(call))) continue
    for (const path of toolCallPathList(call)) addFile(path, true)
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
  return [...indexed.values(), ...files.values()]
}

// Keep the original map keys for Markdown lookup. Only the visible numbers change.
// Duplicate URLs resolve to the same row, in order of first citation in the reply.
export function answerSources(input: SourceInput) {
  const rows = sourceRows(input)
  const ordinals = new Map<number, number>()
  rows.forEach((row, index) => {
    if (row.kind === 'citation') for (const n of row.numbers) ordinals.set(n, index + 1)
  })
  const citations = new Map<CitationKey, CitationView>()
  for (const [key, hit] of input.citations ?? []) {
    const n = ordinals.get(hit.n)
    if (n != null) citations.set(key, n === hit.n ? hit : { ...hit, n })
  }
  return { rows, citations }
}
