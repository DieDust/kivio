import { useMemo, useState } from 'react'
import { ChevronRight, Library } from 'lucide-react'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { useT } from '../../components/i18n'
import type { TimelineGroupItem } from '../segments'
import { CitationSource } from './CitationChip'
import { isWebCitation, remarkCitations, type CitationKey, type CitationView } from './citationModel'

type CitationListProps = {
  citations: ReadonlyMap<CitationKey, CitationView>
  items: TimelineGroupItem[]
}

const parser = unified().use(remarkParse)

// Earlier Markdown rows can be virtualized. Read the completed text segments, not the DOM
// or every result a search tool returned, and reuse the inline chip's link/code exclusions.
function citedSources({ citations, items }: CitationListProps) {
  const valid = new Set<number>()
  for (const key of citations.keys()) if (typeof key === 'number') valid.add(key)
  const used = new Set<CitationView>()
  const collect = remarkCitations(valid, key => {
    const hit = citations.get(key)
    if (hit) used.add(hit)
  })()
  for (const item of items) {
    if (item.type !== 'text' || !item.segment.text?.includes('[')) continue
    collect(parser.parse(item.segment.text))
  }
  const rows = new Map<string, { hit: CitationView; numbers: number[] }>()
  for (const hit of [...used].sort((a, b) => a.n - b.n)) {
    // Keep different passages of the same local document separate.
    const key = isWebCitation(hit) ? hit.url : JSON.stringify([hit.kbId, hit.docId, hit.docName, hit.page, hit.headingPath, hit.text])
    const row = rows.get(key)
    if (row) row.numbers.push(hit.n)
    else rows.set(key, { hit, numbers: [hit.n] })
  }
  return [...rows.values()]
}

export function CitationList({ citations, items }: CitationListProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const rows = useMemo(() => citedSources({ citations, items }), [citations, items])
  if (!rows.length) return null
  return (
    <div className="not-prose min-w-0 pt-1 text-xs">
      <button
        type="button"
        className="kv-citation-toggle"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <Library size={14} strokeWidth={1.75} aria-hidden />
        {t.chatMdSources}
        <span className="text-[11px] tabular-nums text-neutral-500">{rows.length}</span>
        <ChevronRight size={13} aria-hidden className={`transition-transform${open ? ' rotate-90' : ''}`} />
      </button>
      {open && (
        <ol aria-label={t.chatMdSources} className="chat-motion-fade-up mt-1 min-w-0 border-l border-[var(--theme-surface-border)] pl-2">
          {rows.map(({ hit, numbers }) => (
            <li key={hit.n} className="min-w-0">
              <CitationSource hit={hit} numbers={numbers} />
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
