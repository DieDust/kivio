import { memo, useId, useMemo, useState } from 'react'
import { ArrowUpRight, ChevronRight, FileText, Library } from 'lucide-react'
import { useT } from '../../components/i18n'
import { ChatDisclosureBody } from '../ChatDisclosureBody'
import { CitationSource } from './CitationChip'
import { openLocalTarget } from './localLink'
import { sourceRows } from './sourceRows'

export const CitationList = memo(function CitationList({
  sources, text, conversationId,
}: { sources?: ReturnType<typeof sourceRows>; text?: string; conversationId?: string | null }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const id = useId()
  const rows = useMemo(() => sources ?? sourceRows({ text, toolCalls: [] }), [sources, text])
  if (!rows.length) return null
  return (
    <div className="kv-sources not-prose min-w-0 pt-1 text-xs">
      <button
        type="button"
        className="kv-citation-toggle"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-chat-disclosure
        onClick={() => setOpen(value => !value)}
      >
        <Library size={14} strokeWidth={1.75} aria-hidden />
        {t.chatMdSources}
        <span className="kv-sources-count">{rows.length}</span>
        <ChevronRight size={13} aria-hidden className="kv-sources-chevron" />
      </button>
      <ChatDisclosureBody open={open}>
        {() => (
          <ol id={id} aria-label={t.chatMdSources} className="kv-sources-list">
            {rows.map((row, index) => (
              <li key={row.kind + row.key}>
                {row.kind === 'citation' ? (
                  <CitationSource hit={row.hit} position={index + 1} />
                ) : (
                  <button type="button" className="kv-citation-row" title={row.target.path}
                    onClick={() => openLocalTarget(row.target, row.href, conversationId, t.chatMsgOpenLinkFailed)}>
                    <span className="shrink-0 text-[11px] font-medium tabular-nums text-accent">[{index + 1}]</span>
                    <FileText size={14} strokeWidth={1.75} className="shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]">{row.target.name}</span>
                    <span className="shrink-0 text-neutral-500">{row.read ? t.chatMdFileRead : t.chatMdFileMention}</span>
                    <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-neutral-400" />
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
      </ChatDisclosureBody>
    </div>
  )
})
