import { createContext, useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ConversationStreamSnapshot } from './conversationRuns'

export type ReadConversationRun = (id: string) => Readonly<ConversationStreamSnapshot> | null
export const PreviewRunContext = createContext<ReadConversationRun | undefined>(undefined)

// A quick move to a neighboring title should not repeat the initial hover delay.
let lastPointerExit = -Infinity
let dismissPreview: (() => void) | undefined

export function useConversationPreview(disabled = false) {
  const id = useId()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const timer = useRef<number>()
  const close = useCallback(() => {
    if (dismissPreview === close) dismissPreview = undefined
    window.clearTimeout(timer.current)
    setAnchor(null)
  }, [])
  useEffect(() => {
    if (disabled) close()
    return () => {
      window.clearTimeout(timer.current)
      if (dismissPreview === close) dismissPreview = undefined
    }
  }, [close, disabled])
  const show = (node: HTMLElement, delay: number) => {
    if (disabled) return
    if (dismissPreview !== close) dismissPreview?.()
    dismissPreview = close
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (node.isConnected && !node.closest('[aria-hidden="true"], [inert]')) setAnchor(node)
    }, delay)
  }
  const trigger = {
    'data-kv-preview': disabled ? undefined : '',
    'aria-describedby': anchor && !disabled ? id : undefined,
    onPointerEnter: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === 'touch' || event.buttons) return
      const gap = performance.now() - lastPointerExit
      show(event.currentTarget, gap >= 0 && gap < 300 ? 60 : 320)
    },
    onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.matches(':focus-visible')) show(event.currentTarget, 0)
    },
    onPointerLeave: () => {
      if (anchor) lastPointerExit = performance.now()
      close()
    },
    onPointerDown: close, onBlur: close,
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Escape') close() },
  }
  return { trigger, anchor: anchor && !disabled ? { id, node: anchor, close } : null }
}
