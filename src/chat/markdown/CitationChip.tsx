import type { ReactNode } from 'react'
import { BookOpen, Globe } from 'lucide-react'
import { api } from '../../api/tauri'
import { useLang, useT } from '../../components/i18n'
import { notifyError } from '../../components/appNoticeStore'
import { kbOpenSource } from '../knowledge/public/api'
import { isWebCitation, type CitationView } from './citationModel'
import { sourceDate, sourceText } from './sourcePresentation'
import { SourcePreview } from './SourcePreview'

/** Numbered references pin the card. List rows still open the original on first click. */
export function CitationSource({ hit, children }: { hit: CitationView; children?: ReactNode }) {
  const t = useT()
  const lang = useLang()
  const web = isWebCitation(hit)
  const title = web ? sourceText(hit.title) || hit.host : hit.docName
  const excerpt = web ? sourceText(hit.snippet) : hit.text
  const meta = (web
    ? [hit.host !== title && hit.host, sourceDate(hit.publishedDate, lang)]
    : [t.chatMdLibrary, hit.page && t.chatMdPage.replace('{n}', String(hit.page)), hit.headingPath]
  ).filter(Boolean).join(' · ')
  const canOpen = web || Boolean(hit.kbId && hit.docId)
  const open = () => {
    if (web) void api.openExternal(hit.url).catch(err => notifyError(t.chatMsgOpenLinkFailed + String(err)))
    else if (hit.kbId && hit.docId) void kbOpenSource(hit.kbId, hit.docId).catch(err => notifyError(String(err)))
  }
  if (children && !canOpen) {
    return (
      <details>
        <summary className="kv-citation-row">{children}</summary>
        <span className="block whitespace-pre-wrap break-words px-2 pb-2 leading-relaxed">{excerpt}</span>
      </details>
    )
  }

  const Icon = web ? Globe : BookOpen
  const label = t.chatMdSource.replace('{n}', String(hit.n))
  return (
    <SourcePreview title={title} meta={meta} icon={<Icon size={17} strokeWidth={1.7} />}
      excerpt={excerpt !== title ? excerpt : undefined}
      markerLabel={children ? undefined : label} onOpen={canOpen ? open : undefined}>
      {children ? (
        <button type="button" className="kv-citation-row" onClick={open}>{children}</button>
      ) : (
        <button type="button" className="kv-citation-chip" aria-label={label}>{hit.n}</button>
      )}
    </SourcePreview>
  )
}

export function CitationChip({ hit }: { hit: CitationView }) {
  return <sup className="kv-citation-marker"><CitationSource hit={hit} /></sup>
}
