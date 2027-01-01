// 工作区面板浮层的进出场：复用全局 chat-motion-popover / -out / -menu-cascade，reduced-motion 由全局兜底。
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { panelShiftTiming } from '../usePanelShiftMotion'

/** 退场动画（--kv-dur-fast = 150ms）播完再卸载。 */
const EXIT_MS = 170

/** 手动关闭时保留退场动画；切换作用域时直接采用新状态。 */
export function usePresence(open: boolean, reset = false, exitMs = EXIT_MS) {
  const [present, setPresent] = useState(open)
  if (reset && present !== open) setPresent(open)
  useEffect(() => {
    if (open) {
      setPresent(true)
      return
    }
    const timer = window.setTimeout(() => setPresent(false), exitMs)
    return () => window.clearTimeout(timer)
  }, [open, exitMs])
  return { present: open || present, closing: !open && present }
}

export function motionClass(closing: boolean) {
  return closing ? 'chat-motion-popover-out pointer-events-none' : 'chat-motion-popover chat-motion-menu-cascade'
}

/** The reading column already has its final width before layout. Translate its
 * centre in sync with the drawer without resizing the virtual list every frame. */
export function useWorkspaceDrawer(panel: RefObject<HTMLElement>, open: boolean, inline: boolean, width: number) {
  const motion = useRef<{ from: number; to: number; animations: Animation[] }>()
  const previous = useRef(false)
  useLayoutEffect(() => {
    const node = panel.current
    const last = previous.current
    previous.current = open
    const running = motion.current
    const progress = running?.animations[0]?.effect?.getComputedTiming().progress ?? 1
    const from = running ? running.from + (running.to - running.from) * progress : Number(last)
    running?.animations.forEach(animation => animation.cancel())
    motion.current = undefined
    const to = Number(open)
    if (!node?.animate || from === to || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return

    const position = (fraction: number) => ({
      transform: 'translateX(' + (1 - fraction) * 100 + '%)',
      clipPath: 'inset(-40px ' + ((1 - fraction) * 100) + '% -40px -40px)',
    })
    const animations = [node.animate([position(from), position(to)], panelShiftTiming)]
    if (inline) {
      const offset = (to - from) * width / 2
      const targets = document.querySelectorAll<HTMLElement>('.chat-main-pane :is(.chat-content-inset, .chat-composer-footer)')
      for (const target of targets) {
        if (target.parentElement?.closest('.chat-content-inset, .chat-composer-footer')) continue
        animations.push(target.animate([{ translate: offset + 'px' }, { translate: '0px' }], panelShiftTiming))
      }
    }
    motion.current = { from, to, animations }
    animations[0].onfinish = () => {
      if (motion.current?.animations === animations) motion.current = undefined
    }
  }, [inline, open, panel, width])

  useLayoutEffect(() => () => {
    motion.current?.animations.forEach(animation => animation.cancel())
    motion.current = undefined
    previous.current = false
  }, [])
}
