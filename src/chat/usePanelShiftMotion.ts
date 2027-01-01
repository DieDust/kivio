import { useEffect, useLayoutEffect, useRef } from 'react'

const SHIFT_DURATION_MS = 320
const SHIFT_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)' // --kv-ease-standard

export const panelShiftTiming = { duration: SHIFT_DURATION_MS, easing: SHIFT_EASING }

type Rect = { left: number; width: number }

/** 对齐点：主区内容居中，取中心；标题栏控件靠左，取左缘。 */
export type PanelShiftAnchor = 'center' | 'start'

function anchorX(rect: Rect, anchor: PanelShiftAnchor): number {
  return anchor === 'center' ? rect.left + rect.width / 2 : rect.left
}

function currentTranslateX(element: HTMLElement): number {
  const transform = getComputedStyle(element).transform
  if (!transform || transform === 'none') return 0
  try {
    return new DOMMatrixReadOnly(transform).m41
  } catch {
    return 0
  }
}

// During a reversal the two CSS transitions can finish at different times.
// Read their painted edges, not the target flex widths. Only the clip changes,
// so this never reflows the message list or interpolates its layout width.
function followDrawerEdges(row: HTMLElement, host: HTMLElement, clipHost = true) {
  const left = row.querySelector<HTMLElement>(':scope > .chat-sidebar-shell')
  const outerRight = row.querySelector<HTMLElement>(':scope > .chat-dock-shell, :scope > .contents > .chat-dock-shell')
  const innerRight = outerRight ? null : host.querySelector<HTMLElement>('.chat-dock-shell')
  const strip = row.closest('.chat-window-shell')?.querySelector<HTMLElement>('.chat-titlebar-strip:not(.chat-titlebar-strip--settings)')
  const titlebarDock = !outerRight && !innerRight
    ? strip?.querySelector<HTMLElement>('.chat-titlebar-panel-bg--dock')
    : null
  if (!left && !outerRight && !innerRight && !titlebarDock) return
  strip?.classList.add('is-drawer-shifting')
  let frame = 0
  const update = () => {
    const bounds = host.getBoundingClientRect()
    const start = left ? left.getBoundingClientRect().right - bounds.left : 0
    const end = outerRight ? bounds.right - outerRight.getBoundingClientRect().left : 0
    if (clipHost) host.style.clipPath = `inset(0 ${end}px 0 ${start}px)`
    if (strip) {
      const bar = strip.getBoundingClientRect()
      const stripDock = outerRight ?? innerRight ?? titlebarDock
      const stripRight = stripDock
        ? Math.max(0, bar.right - stripDock.getBoundingClientRect().left)
        : bar.right - bounds.right + end
      strip.style.setProperty('--drawer-clip', `inset(0 ${stripRight}px 0 ${bounds.left - bar.left + start}px)`)
    }
    frame = requestAnimationFrame(update)
  }
  update()
  return () => {
    cancelAnimationFrame(frame)
    if (clipHost) host.style.removeProperty('clip-path')
    strip?.classList.remove('is-drawer-shifting')
    strip?.style.removeProperty('--drawer-clip')
  }
}

/**
 * 侧栏 / 右侧面板开合时，主区内容从旧中心平滑移到新中心。
 *
 * 面板开合只切换一次布局（不逐帧改主区宽度，见 chat-01-main.css「左右侧面板开合」）。
 * 布局切换后，这里把主区当前可见视图用 transform 放回原中心，再动画回 0：阅读列不再
 * 瞬间跳动，且只动合成层，不触发聊天内容重排。
 *
 * - 只在面板可见性变化、且视图未同时切换时播放（切到设置页等由页面自己的入场负责）；
 * - 拖拽调宽、窗口缩放只更新记录的位置，不播放；
 * - 连续开合从当前视觉位置接着走，不回跳；
 * - 减少动态效果时不播放。
 *
 * Windows / Linux 标题栏带用同一套时长和缓动，把业务控件从旧左缘平移到新左缘，与下方主区同步。
 *
 * @param row 平移宿主的父元素（主区是「侧栏 | 主区 | 右侧面板」那一行，标题栏是整条带）；
 *   宿主为其 `.chat-panel-shift-host` 子元素，动画作用在宿主内可见的那个子元素上。
 * @param panels 面板可见性的签名，变化即视为一次开合。
 * @param view 当前视图；与 panels 同时变化时不播放。
 * @param anchor 用旧、新位置的哪一点计算平移距离。
 */
export function usePanelShiftMotion(
  row: HTMLElement | null,
  panels: string,
  view: string,
  anchor: PanelShiftAnchor = 'center',
): void {
  const lastRectRef = useRef<Rect | null>(null)
  const lastPanelsRef = useRef(panels)
  const lastViewRef = useRef(view)
  const animationRef = useRef<Animation | null>(null)
  const stopClip = useRef<(() => void) | undefined>()

  // 记录主区当前几何。拖拽调宽 / 窗口缩放都会触发，保证下一次开合的「旧中心」是新鲜的。
  useEffect(() => {
    const host = row?.querySelector<HTMLElement>(':scope > .chat-panel-shift-host')
    if (!host || typeof ResizeObserver === 'undefined') return
    const record = () => {
      const rect = host.getBoundingClientRect()
      lastRectRef.current = { left: rect.left, width: rect.width }
    }
    record()
    const observer = new ResizeObserver(record)
    observer.observe(host)
    return () => observer.disconnect()
  }, [row])

  useLayoutEffect(() => {
    const panelsChanged = lastPanelsRef.current !== panels
    const viewChanged = lastViewRef.current !== view
    lastPanelsRef.current = panels
    lastViewRef.current = view
    const host = row?.querySelector<HTMLElement>(':scope > .chat-panel-shift-host')
    if (!host || !row) return
    const before = lastRectRef.current
    const shift = () => {
      const rect = host.getBoundingClientRect()
      lastRectRef.current = { left: rect.left, width: rect.width }
      if (viewChanged) {
        animationRef.current?.cancel()
        animationRef.current = null
        stopClip.current?.()
        stopClip.current = undefined
        host.classList.remove('is-panel-shifting')
        return
      }
      if (!panelsChanged || !before) return
      if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      const target = host.querySelector<HTMLElement>(':scope > :not([hidden])')
      if (!target || typeof target.animate !== 'function') return

      let visualOffset = 0
      const running = animationRef.current
      if (running) {
        visualOffset = currentTranslateX(target)
        animationRef.current = null
        running.cancel()
        stopClip.current?.()
        stopClip.current = undefined
      }
      const dx = anchorX(before, anchor) + visualOffset - anchorX(rect, anchor)
      if (Math.abs(dx) < 2 && (anchor !== 'center' || rect.width === before.width)) {
        host.classList.remove('is-panel-shifting')
        if (
          anchor === 'center'
          && !row.querySelector(':scope > .chat-dock-shell, :scope > .contents > .chat-dock-shell')
          && host.querySelector('.chat-dock-shell')
        ) {
          const stop = followDrawerEdges(row, host, false)
          if (stop) {
            const timer = window.setTimeout(() => {
              if (stopClip.current === cleanup) stopClip.current = undefined
              stop()
            }, SHIFT_DURATION_MS)
            const cleanup = () => {
              window.clearTimeout(timer)
              stop()
            }
            stopClip.current = cleanup
          }
        }
        return
      }
      host.classList.add('is-panel-shifting')
      if (anchor === 'center') stopClip.current = followDrawerEdges(row, host)
      const animation = target.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0)' }],
        panelShiftTiming,
      )
      animationRef.current = animation
      const finish = () => {
        if (animationRef.current !== animation) return
        animationRef.current = null
        stopClip.current?.()
        stopClip.current = undefined
        host.classList.remove('is-panel-shifting')
      }
      animation.addEventListener('finish', finish)
      animation.addEventListener('cancel', finish)
    }

    // The connected sidebar consumes its store in a second layout commit. While its
    // class still describes the old layout, measuring would see zero movement.
    // React flushes the projection before this microtask and before the first paint.
    const sidebar = panelsChanged && anchor === 'center' && row?.querySelector(':scope > .chat-sidebar-shell')
    if (sidebar && sidebar.classList.contains('is-collapsed') !== (panels[0] === '0')) {
      let live = true
      queueMicrotask(() => { if (live) shift() })
      return () => { live = false }
    }
    shift()
  }, [anchor, panels, row, view])

  useEffect(() => () => {
    stopClip.current?.()
    stopClip.current = undefined
    animationRef.current?.cancel()
    animationRef.current = null
  }, [])
}
