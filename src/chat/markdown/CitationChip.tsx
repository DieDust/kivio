import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, FileText, Globe } from 'lucide-react'
import { api } from '../../api/tauri'
import { useT } from '../../components/i18n'
import { notifyError } from '../../components/appNoticeStore'
import { kbOpenSource } from '../knowledge/public/api'
import { isWebCitation, type CitationView } from './citationModel'
import { citationPopoverPosition, type CitationPopoverPosition } from './citationPopover'

/** The list and the preview share the same open action and numbering. */
export function CitationSource({ hit, numbers }: { hit: CitationView; numbers?: number[] }) {
  const t = useT()
  const label = (numbers ?? [hit.n]).map(n => '[' + n + ']').join(' ')
  const web = isWebCitation(hit)
  const title = web ? hit.title || hit.host : hit.docName
  const description = web ? hit.snippet : hit.text
  const detail = web ? [hit.host, !numbers && hit.publishedDate] : [hit.page && 'p. ' + hit.page, hit.headingPath]
  const subtitle = detail.filter(Boolean).join(' · ')
  const canOpen = web || Boolean(hit.kbId && hit.docId)
  const open = () => {
    if (web) void api.openExternal(hit.url).catch(err => notifyError(t.chatMsgOpenLinkFailed + String(err)))
    else if (hit.kbId && hit.docId) void kbOpenSource(hit.kbId, hit.docId).catch(err => notifyError(String(err)))
  }
  const Icon = web ? Globe : FileText
  const number = <span className="shrink-0 text-[11px] font-medium tabular-nums text-accent">{label}</span>
  const arrow = canOpen && <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-neutral-400" />

  if (numbers) {
    const row = (
      <>
        {number}
        <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]">{title}</span>
        {subtitle && <span className="max-w-[35%] truncate text-neutral-500">{subtitle}</span>}
        {arrow}
      </>
    )
    return canOpen ? (
      <button type="button" className="kv-citation-row" onClick={open} title={web ? hit.url : hit.docName}>{row}</button>
    ) : (
      <details>
        <summary className="kv-citation-row">{row}</summary>
        <span className="block whitespace-pre-wrap break-words px-2 pb-2 leading-relaxed">{description}</span>
      </details>
    )
  }

  return (
    <>
      <span className="mb-1.5 flex items-center gap-1.5 text-[11px] text-neutral-500">
        <Icon size={13} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{subtitle || title}</span>
        {number}
      </span>
      {canOpen ? (
        <button type="button" onClick={open} title={web ? hit.url : hit.docName}
          className="flex w-full items-center justify-between gap-2 text-left text-[13px] font-medium text-[var(--text)] hover:text-accent">
          <span className="min-w-0 break-words">{title}</span>
          {arrow}
        </button>
      ) : subtitle && <span className="block font-medium text-[var(--text)]">{title}</span>}
      {description && (
        <span className="mt-1.5 block whitespace-pre-wrap break-words leading-relaxed text-neutral-600">
          {description}
        </span>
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
          className="kv-citation-chip"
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
          className="kv-citation-preview custom-scrollbar fixed z-[200] block w-80 overflow-auto p-3 text-left text-xs"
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
