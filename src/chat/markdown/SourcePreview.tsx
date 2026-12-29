import {
  cloneElement, type HTMLAttributes, type ReactElement, type ReactNode, type RefAttributes,
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { pathTrail } from '../../components/pathTrail'
import { FileIcon } from '../../components/FileIcon'
import { useT } from '../../components/i18n'
import { citationPopoverPosition, type CitationPopoverPosition } from './citationPopover'

function PreviewPath({ path, title }: { path: string; title: string }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const location = pathTrail(path)
  if (!location) return <span className="kv-preview-path" dir="ltr">{path}</span>
  const parts = location.name === title ? location.parents : [...location.parents, location.name]
  return (
    <span className="kv-preview-path" dir="ltr">
      <button type="button" className="kv-preview-directory" aria-label={t.chatMdFullPath}
        aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
        <span className="kv-tooltip-trail">
          {parts.map((part, i) => <bdi key={i}>{part}</bdi>)}
        </span>
        <ChevronDown size={13} aria-hidden />
      </button>
      {expanded && <span className="kv-preview-full-path" tabIndex={-1}>{path}</span>}
    </span>
  )
}

type PreviewProps = {
  children: ReactElement<HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement> & { 'data-kv-preview'?: string }>
  icon: ReactNode
  title: string
  meta: string
  excerpt?: string
  path?: string
  markerLabel?: string
  onOpen?: () => void
}

// Attach to the actual link or button. An extra inline wrapper would affect wrapping,
// table layout and the focus target of source-list rows.
export function SourcePreview({ children, icon, title, meta, excerpt, path, markerLabel, onOpen }: PreviewProps) {
  const id = useId()
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned'>('closed')
  const [position, setPosition] = useState<CitationPopoverPosition | null>(null)
  const trigger = useRef<HTMLElement>(null)
  const card = useRef<HTMLSpanElement>(null)
  const timer = useRef<number>()
  const keyboardOpen = useRef(false)
  const visible = mode !== 'closed'
  const clearTimer = useCallback(() => window.clearTimeout(timer.current), [])
  useEffect(() => clearTimer, [clearTimer])
  const dismiss = useCallback(() => {
    clearTimer()
    setMode('closed')
    setPosition(null)
  }, [clearTimer])
  const showPreview = () => {
    if (!document.querySelector('[data-citation-pinned]')) setMode('preview')
  }
  const leave = () => {
    clearTimer()
    if (mode === 'preview') timer.current = window.setTimeout(dismiss, 140)
  }
  const blur = (event: React.FocusEvent) => {
    const next = event.relatedTarget as Node | null
    if (mode === 'pinned' && !next) return
    if (!trigger.current?.contains(next) && !card.current?.contains(next)) dismiss()
  }

  useLayoutEffect(() => {
    if (!visible) return
    const place = () => {
      if (!trigger.current || !card.current) return
      const anchor = trigger.current.getBoundingClientRect()
      if (anchor.bottom < 0 || anchor.top > window.innerHeight) return dismiss()
      setPosition(citationPopoverPosition(anchor, card.current.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight }))
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    if (card.current) observer?.observe(card.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [visible, dismiss])

  useEffect(() => {
    if (!visible) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!trigger.current?.contains(target) && !card.current?.contains(target)) dismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (card.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
      dismiss()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [visible, dismiss])

  useLayoutEffect(() => {
    if (mode !== 'pinned' || !position || !keyboardOpen.current) return
    keyboardOpen.current = false
    card.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [mode, position])

  const anchor = cloneElement(children, {
    ref: trigger,
    'data-kv-preview': '',
    onPointerEnter: event => {
      if (event.pointerType !== 'mouse') return
      clearTimer()
      if (!visible) timer.current = window.setTimeout(showPreview, 200)
    },
    onPointerLeave: leave,
    onFocus: event => {
      if (!visible && event.currentTarget.matches(':focus-visible')) {
        clearTimer()
        showPreview()
      }
    },
    onBlur: blur,
    onContextMenuCapture: dismiss,
    'aria-controls': visible ? id : undefined,
    ...(markerLabel ? {
      'aria-haspopup': 'dialog' as const,
      'aria-expanded': visible,
      onClick: (event: React.MouseEvent) => {
        clearTimer()
        keyboardOpen.current = event.detail === 0
        if (mode === 'pinned') dismiss()
        else setMode('pinned')
      },
    } : { onClickCapture: dismiss, 'aria-describedby': visible ? id : undefined }),
  })
  if (!visible) return anchor

  const heading = (
    <>
      <span className="kv-preview-icon" aria-hidden>{icon}</span>
      <span className="min-w-0">
        <span className="kv-preview-title" dir="auto">{title}</span>
        {meta && <span className="kv-preview-meta" dir="auto">{meta}</span>}
      </span>
    </>
  )
  return (
    <>
      {anchor}
      {createPortal(
        <span
          ref={card}
          id={id}
          role="dialog"
          tabIndex={-1}
          aria-label={markerLabel || title}
          data-citation-pinned={mode === 'pinned' || undefined}
          onPointerEnter={clearTimer}
          onPointerLeave={leave}
          onBlur={blur}
          className="kv-citation-preview kv-hover-card custom-scrollbar fixed z-[200] block overflow-auto text-left outline-none"
          style={{ left: position?.left, top: position?.top, visibility: position ? 'visible' : 'hidden' }}
          data-tauri-drag-region="false"
        >
          {onOpen || !markerLabel ? (
            <button type="button" className="kv-preview-heading" aria-label={title}
              onClick={() => {
                if (onOpen) onOpen()
                else trigger.current?.click()
                dismiss()
              }}>
              {heading}
              <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden />
            </button>
          ) : <span className="kv-preview-heading">{heading}</span>}
          {excerpt && <span className="kv-preview-excerpt" dir="auto">{excerpt}</span>}
          {path && <PreviewPath path={path} title={title} />}
        </span>,
        document.body,
      )}
    </>
  )
}

type FileInfo = { name: string; path?: string; folder?: boolean; line?: number }

export function FilePreview({ file, children }: { file: FileInfo; children: PreviewProps['children'] }) {
  const t = useT()
  const { name, folder, path, line } = file
  const extension = !folder && name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase()
  const localPath = path && !/^[a-z][\w+.-]*:\/\//i.test(path) ? path : undefined
  const kind = folder ? t.chatMdLocalFolder : localPath ? t.chatMdLocalFile : t.chatMdFile
  const meta = [kind, extension,
    line && t.chatMdLine.replace('{n}', String(line))].filter(Boolean).join(' · ')
  return (
    <SourcePreview title={name || path || t.chatMdFile} meta={meta}
      icon={<FileIcon name={name} folder={folder} size={18} />}
      path={localPath && localPath.replace(/[\\/]+$/, '') !== name ? localPath : undefined}>
      {children}
    </SourcePreview>
  )
}
