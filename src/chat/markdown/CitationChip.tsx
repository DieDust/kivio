import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink } from 'lucide-react'
import { api } from '../../api/tauri'
import { useT } from '../../components/i18n'
import { notifyError } from '../../components/appNoticeStore'
import { kbOpenSource } from '../knowledge/public/api'
import { isWebCitation, type CitationView } from './citationModel'
import { citationPopoverPosition, type CitationPopoverPosition } from './citationPopover'

export function CitationSource({ hit, numbers = [hit.n] }: { hit: CitationView; numbers?: number[] }) {
  const t = useT()
  const label = numbers.map(n => '[' + n + ']').join(' ')
  const web = isWebCitation(hit) ? hit : null
  const { kbId, docId } = hit && !isWebCitation(hit) ? hit : {}
  const openSource = kbId && docId
    ? () => void kbOpenSource(kbId, docId).catch((error) => notifyError(String(error)))
    : undefined

  return (
    <>
      {web ? (
        <>
          <button
            type="button"
            onClick={() => {
              void api.openExternal(web.url).catch((err) => notifyError(t.chatMsgOpenLinkFailed + String(err)))
            }}
            className="mb-1 flex w-full items-center gap-1 font-medium text-neutral-700 hover:underline"
            title={web.url}
          >
            <span className="shrink-0 rounded bg-[var(--accent)]/15 px-1 text-accent">{label}</span>
            <span className="min-w-0 flex-1 truncate text-left">{web.title}</span>
            <ExternalLink size={10.5} className="shrink-0 text-neutral-400 dark:text-neutral-500" />
          </button>
          <span className="mb-1 block truncate text-[11px] text-neutral-400 dark:text-neutral-500">
            {web.host}
            {web.publishedDate ? ` · ${web.publishedDate}` : ''}
          </span>
          {web.snippet && (
            <span className="custom-scrollbar block max-h-48 overflow-auto whitespace-pre-wrap break-words leading-relaxed text-neutral-600">
              {web.snippet}
            </span>
          )}
        </>
      ) : hit && !isWebCitation(hit) ? (
        <>
          <span className="mb-1 flex items-center gap-1 font-medium text-neutral-700">
            <span className="shrink-0 rounded bg-[var(--accent)]/15 px-1 text-accent">{label}</span>
            <span className="truncate">
              {openSource ? (
                <button type="button" onClick={openSource} className="hover:underline" title={hit.docName}>
                  {hit.docName}
                </button>
              ) : hit.docName}
              {hit.page ? ` · p. ${hit.page}` : ''}
              {hit.headingPath ? ` · ${hit.headingPath}` : ''}
            </span>
          </span>
          <span className="custom-scrollbar block max-h-48 overflow-auto whitespace-pre-wrap break-words leading-relaxed text-neutral-600">
            {hit.text}
          </span>
        </>
      ) : (
        <span className="text-neutral-400">{t.chatMdSourceNotFound}</span>
      )}
    </>
  )
}

/** Hover previews can be crossed into, while a click pins the same card. */
export function CitationChip({ hit }: { hit: CitationView }) {
  const t = useT()
  const n = hit.n
  const dialogId = useId()
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned'>('closed')
  const open = mode !== 'closed'
  const timer = useRef<number>()
  const keyboardOpen = useRef(false)
  const clearTimer = useCallback(() => window.clearTimeout(timer.current), [])
  useEffect(() => clearTimer, [clearTimer])
  const preview = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    clearTimer()
    if (!open) {
      timer.current = window.setTimeout(() => {
        if (!document.querySelector('[data-citation-pinned]')) setMode('preview')
      }, 180)
    }
  }
  const leave = () => {
    clearTimer()
    if (mode === 'preview') timer.current = window.setTimeout(() => setMode('closed'), 150)
  }
  const dismiss = useCallback(() => {
    clearTimer()
    setMode('closed')
  }, [clearTimer])
  const [popoverPosition, setPopoverPosition] = useState<CitationPopoverPosition | null>(null)
  const triggerRef = useRef<HTMLSpanElement>(null)
  const popoverRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPopoverPosition(null)
      return
    }

    const place = () => {
      const trigger = triggerRef.current
      const popover = popoverRef.current
      if (!trigger || !popover) return
      setPopoverPosition(citationPopoverPosition(
        trigger.getBoundingClientRect(),
        popover.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
      ))
    }

    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, hit])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      dismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (popoverRef.current?.contains(document.activeElement)) {
        triggerRef.current?.querySelector('button')?.focus({ preventScroll: true })
      }
      dismiss()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, dismiss])

  useLayoutEffect(() => {
    if (mode !== 'pinned' || !popoverPosition || !keyboardOpen.current) return
    keyboardOpen.current = false
    popoverRef.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [mode, popoverPosition])

  return (
    <>
      <span ref={triggerRef} className="inline-block align-baseline" onPointerEnter={preview} onPointerLeave={leave}>
        <button
          type="button"
          onClick={(event) => {
            clearTimer()
            keyboardOpen.current = event.detail === 0
            setMode(mode === 'pinned' ? 'closed' : 'pinned')
          }}
          aria-haspopup="dialog"
          aria-controls={open ? dialogId : undefined}
          className="mx-0.5 rounded bg-[var(--accent)]/15 px-1 align-baseline text-[0.82em] font-medium text-accent transition hover:bg-[var(--accent)]/25"
          aria-label={t.chatMdSource.replace('{n}', String(n))}
          aria-expanded={open}
        >
          [{n}]
        </button>
      </span>
      {open && createPortal(
        <span
          ref={popoverRef}
          id={dialogId}
          data-citation-pinned={mode === 'pinned' || undefined}
          onPointerEnter={clearTimer}
          onPointerLeave={leave}
          role="dialog"
          aria-label={t.chatMdSource.replace('{n}', String(n))}
          className="custom-scrollbar fixed z-[200] block max-h-[calc(100vh-1rem)] w-80 max-w-[calc(100vw-1rem)] overflow-auto rounded-lg border border-[var(--border-input)] bg-[var(--bg-input)] p-2.5 text-left text-xs shadow-lg"
          style={{
            left: popoverPosition?.left ?? 0,
            top: popoverPosition?.top ?? 0,
            visibility: popoverPosition ? 'visible' : 'hidden',
          }}
          data-tauri-drag-region="false"
        >
          <CitationSource hit={hit} />
        </span>,
        document.body,
      )}
    </>
  )
}
