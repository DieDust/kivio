import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { pushEscapeHandler } from '../components/escapeStack'

const MENU_GAP = 6
const MENU_MARGIN = 8
const MENU_MAX_HEIGHT = 260

export type SelectMenuRect = {
  left: number
  top?: number
  bottom?: number
  width: number
  maxHeight: number
}

export function useSelectMenuRect(
  open: boolean,
  value: string,
  optionsLength: number,
  triggerRef: RefObject<HTMLElement | null>,
  minWidth = 0,
  compact = false,
) {
  const [menuRect, setMenuRect] = useState<SelectMenuRect | null>(null)

  const updateMenuRect = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const dialog = trigger.closest<HTMLDialogElement>('dialog[open]')
    const dialogRect = dialog?.getBoundingClientRect()
    const hasDialogBounds = Boolean(dialogRect && dialogRect.width > 0 && dialogRect.height > 0)
    const minX = hasDialogBounds ? Math.max(MENU_MARGIN, dialogRect!.left + MENU_MARGIN) : MENU_MARGIN
    const maxX = hasDialogBounds ? Math.min(window.innerWidth - MENU_MARGIN, dialogRect!.right - MENU_MARGIN) : window.innerWidth - MENU_MARGIN
    const minY = hasDialogBounds ? Math.max(MENU_MARGIN, dialogRect!.top + MENU_MARGIN) : MENU_MARGIN
    const maxY = hasDialogBounds ? Math.min(window.innerHeight - MENU_MARGIN, dialogRect!.bottom - MENU_MARGIN) : window.innerHeight - MENU_MARGIN
    const maxSpanX = Math.max(0, maxX - minX)
    const width = minWidth ? Math.min(Math.max(rect.width, minWidth), maxSpanX) : (hasDialogBounds ? Math.min(rect.width, maxSpanX) : rect.width)
    const anchorLeft = compact ? rect.right - width : rect.left
    const clampLeft = Boolean(minWidth || hasDialogBounds)
    const viewportLeft = clampLeft ? Math.max(minX, Math.min(anchorLeft, maxX - width)) : rect.left
    const spaceBelow = maxY - rect.bottom - MENU_GAP
    const spaceAbove = rect.top - MENU_GAP - minY
    // 默认向下展开；下方空间不足且上方更宽裕时向上翻转。
    const desiredHeight = Math.min(MENU_MAX_HEIGHT, optionsLength * (compact ? 24 : 28) + 10)
    const flipUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow
    const available = Math.max(flipUp ? spaceAbove : spaceBelow, 0)
    const maxHeight = Math.min(MENU_MAX_HEIGHT, available)
    // dialog 入场动画期间若带有 transform，fixed 子节点会以 dialog padding-box 为包含块。
    const dialogTransformed = Boolean(dialog && hasDialogBounds && getComputedStyle(dialog).transform !== 'none')
    const offsetX = dialogTransformed ? dialogRect!.left + dialog!.clientLeft : 0
    const offsetY = dialogTransformed ? dialogRect!.top + dialog!.clientTop : 0
    const containingHeight = dialogTransformed ? dialog!.clientHeight : window.innerHeight
    const left = viewportLeft - offsetX
    if (flipUp) {
      // 用 bottom 定位让菜单底边贴着按钮向上生长，避免 top 计算后恒等于 MENU_MARGIN 导致飞到窗口顶部。
      setMenuRect({ left, bottom: containingHeight - (rect.top - offsetY) + MENU_GAP, width, maxHeight })
    } else {
      setMenuRect({ left, top: rect.bottom - offsetY + MENU_GAP, width, maxHeight })
    }
  }, [triggerRef, minWidth, compact, optionsLength])

  useLayoutEffect(() => {
    if (open) updateMenuRect()
    else setMenuRect(null)
  }, [open, value, optionsLength, updateMenuRect])

  return { menuRect, updateMenuRect }
}

/** 下拉菜单开合 + 点外关闭 + Esc，Select / SuggestInput 共用。 */
export function useSelectMenuOpen(
  open: boolean,
  setOpen: (open: boolean) => void,
  triggerRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  updateMenuRect: () => void,
  /** Esc 关闭后还焦点的元素；锚点本身不可聚焦（SuggestInput 的整行）时单独指定。 */
  returnFocusRef: RefObject<HTMLElement | null> = triggerRef,
) {
  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const handleLayoutChange = () => updateMenuRect()
    const handleScroll = (event: Event) => {
      const target = event.target
      if (menuRef.current && target instanceof Node && menuRef.current.contains(target)) return
      const trigger = triggerRef.current
      if (trigger && target instanceof HTMLElement && target.contains(trigger)) {
        const triggerBounds = trigger.getBoundingClientRect()
        const scrollerBounds = target.getBoundingClientRect()
        if (scrollerBounds.height > 0 && (triggerBounds.bottom <= scrollerBounds.top || triggerBounds.top >= scrollerBounds.bottom)) {
          const focusWasInMenu = Boolean(menuRef.current && document.activeElement && menuRef.current.contains(document.activeElement))
          setOpen(false)
          if (focusWasInMenu) returnFocusRef.current?.focus({ preventScroll: true })
          return
        }
      }
      updateMenuRect()
    }
    const movingParent = triggerRef.current?.closest('dialog[open], .is-settings-route > div')

    const popEscape = pushEscapeHandler(() => {
      setOpen(false)
      returnFocusRef.current?.focus()
    })
    document.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('resize', handleLayoutChange)
    window.addEventListener('scroll', handleScroll, true)
    // A settings route can still be sliding in when the first keystroke arrives.
    const onSettled = (event: Event) => { if (event.target === movingParent) updateMenuRect() }
    movingParent?.addEventListener('animationend', onSettled)
    return () => {
      popEscape()
      document.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('resize', handleLayoutChange)
      window.removeEventListener('scroll', handleScroll, true)
      movingParent?.removeEventListener('animationend', onSettled)
    }
  }, [open, setOpen, triggerRef, menuRef, updateMenuRect, returnFocusRef])
}
