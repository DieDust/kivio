import { pathTrail } from './pathTrail'

// One delegated tooltip per window. Keep title on idle controls (including portals and
// editor chips). Only mask the hovered title, with "" blocking inheritance from a parent.
const triggerSelector = '[title], [data-kv-tooltip-side]'
const shortcut = /^(.+?)\s*[（(]((?:Ctrl|Cmd|Alt|Shift|⌘|⌥|⇧|F\d|Esc|Enter|Tab)[^()（）]*)[)）]$/i

function appendPath(label: HTMLElement, path: string, heading?: string) {
  const location = pathTrail(path, Boolean(heading))
  if (!location) return false
  label.textContent = heading || location.name
  const trail = document.createElement('span')
  trail.className = 'kv-tooltip-trail'
  trail.dir = 'ltr'
  for (const text of location.parents) {
    const crumb = document.createElement('bdi')
    crumb.textContent = text
    trail.append(crumb)
  }
  if (heading) {
    const leaf = document.createElement('bdi')
    leaf.className = 'kv-tooltip-leaf'
    leaf.textContent = location.name
    trail.append(leaf)
  }
  label.append(trail)
  return true
}

function fill(tip: HTMLElement, anchor: HTMLElement, text: string) {
  tip.replaceChildren()
  tip.removeAttribute('aria-label')
  const { deviceColor, deviceOffline } = anchor.dataset
  if (deviceColor) {
    const dot = document.createElement('span')
    dot.className = 'kv-tooltip-dot'
    dot.style.color = deviceColor
    if (deviceOffline !== undefined) dot.style.backgroundColor = 'transparent'
    tip.append(dot)
  }
  const [first, ...lines] = text.trim().split(/\r?\n/)
  const label = document.createElement('span')
  label.className = 'kv-tooltip-label'
  label.dir = 'auto'
  tip.append(label)
  if (lines.length <= 1 && appendPath(label, lines[0] || first, lines.length ? first : undefined)) {
    tip.setAttribute('aria-label', text)
    return
  }
  // Queue and steer each have their own shortcut. Keep the keycaps aligned.
  const actions = first.split(/\s*·\s*/).map(action => action.match(shortcut))
  if (actions.every(match => match !== null)) {
    for (const [, action, key] of actions) {
      const row = document.createElement('span')
      row.className = 'kv-tooltip-action'
      const kbd = document.createElement('kbd')
      kbd.textContent = key.replace(/^Ctrl(?=[A-Z]$)/, 'Ctrl+')
      row.append(action, kbd)
      label.append(row)
    }
  } else {
    label.textContent = first
  }
  if (lines.length) {
    const detail = document.createElement('span')
    detail.className = 'kv-tooltip-detail'
    detail.textContent = lines.join('\n').trim()
    detail.dir = 'auto'
    label.append(detail)
  }
}

function place(tip: HTMLElement, anchor: HTMLElement) {
  const { left, top, right, bottom } = anchor.getBoundingClientRect()
  const { width, height } = tip.getBoundingClientRect()
  const side = anchor.dataset.kvTooltipSide
  const gap = 7
  const margin = 8
  const maxX = window.innerWidth - width - margin
  const maxY = window.innerHeight - height - margin
  const below = bottom + gap
  const above = top - gap - height
  let x = (left + right - width) / 2
  let y = above >= margin && (side !== 'bottom' || below > maxY) ? above : below
  if (side === 'right' && (right + gap <= maxX || left - gap - width >= margin)) {
    x = right + gap <= maxX ? right + gap : left - gap - width
    y = (top + bottom - height) / 2
  }
  tip.style.pointerEvents = tip.scrollHeight > tip.clientHeight ? 'auto' : 'none'
  tip.style.left = Math.round(Math.max(margin, Math.min(x, maxX))) + 'px'
  tip.style.top = Math.round(Math.max(margin, Math.min(y, maxY))) + 'px'
}

export function installTooltips() {
  const controller = new AbortController()
  const capture = { capture: true, signal: controller.signal }
  const tip = document.createElement('div')
  tip.id = 'kv-control-tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.className = 'kv-hover-card kv-tooltip custom-scrollbar'
  let hovered: HTMLElement | null = null
  let savedTitle: string | null = null
  let temporaryLabel: string | null = null
  let owner: HTMLElement | null = null
  let timer: number | undefined
  let lastExit = -Infinity

  function hide() {
    window.clearTimeout(timer)
    document.removeEventListener('pointermove', follow, true)
    if (!owner) return
    if (tip.isConnected) lastExit = performance.now()
    const ids = (owner.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== tip.id)
    if (ids.length) owner.setAttribute('aria-describedby', ids.join(' '))
    else owner.removeAttribute('aria-describedby')
    size?.disconnect()
    tip.remove()
    tip.replaceChildren()
    owner = null
  }

  // Keep late React updates (e.g. Copy → Copied) when restoring the native attribute.
  const observer = new MutationObserver(() => {
    if (!hovered) return
    maskTitle(hovered)
    if (owner === hovered && tip.isConnected) show(owner)
  })
  const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
    const node = owner
    if (!node) return
    if (!node.isConnected || entries.some(entry => entry.target === node && !entry.contentRect.width
      && !entry.contentRect.height && !node.getClientRects().length)) reset()
    else if (tip.isConnected) place(tip, node)
  })

  function maskTitle(node: HTMLElement) {
    savedTitle = node.getAttribute('title')
    // For an icon-only action the title may be its only accessible name.
    if (temporaryLabel && node.getAttribute('aria-label') === temporaryLabel) node.removeAttribute('aria-label')
    temporaryLabel = null
    if (savedTitle && node.matches('button, [role="button"], a[href]') && !node.textContent?.trim()
      && !node.matches('[aria-label], [aria-labelledby]') && !node.querySelector('[aria-label], img[alt]')) {
      temporaryLabel = savedTitle
      node.setAttribute('aria-label', temporaryLabel)
    }
    if (savedTitle) node.title = ''
    observer.takeRecords()
  }

  function restore() {
    const changed = observer.takeRecords().length > 0
    observer.disconnect()
    if (!changed && hovered && savedTitle && hovered.getAttribute('title') === '') hovered.title = savedTitle
    if (temporaryLabel && hovered?.getAttribute('aria-label') === temporaryLabel) hovered.removeAttribute('aria-label')
    temporaryLabel = null
    hovered = null
    savedTitle = null
  }

  function reset() {
    hide()
    restore()
  }

  function show(node: HTMLElement) {
    const title = node === hovered ? savedTitle : node.title
    const text = node.dataset.kvTooltipSide ? node.getAttribute('aria-label') : title
    if (!node.isConnected || !text?.trim() || node.closest('[inert], [data-kv-preview]')) return hide()
    fill(tip, node, text)
    if (!tip.isConnected) {
      const container = node.closest('dialog[open]') ?? document.body
      container.append(tip)
      const describedBy = node.getAttribute('aria-describedby')
      node.setAttribute('aria-describedby', [describedBy, tip.id].filter(Boolean).join(' '))
      size?.observe(node)
      size?.observe(tip)
    }
    place(tip, node)
  }

  function trigger(target: EventTarget | null) {
    const node = target instanceof Element ? target.closest(triggerSelector) : null
    return node instanceof HTMLElement && !node.matches('iframe, option') ? node : null
  }

  // Let adjacent controls receive the pointer through a hint. Keep it open
  // while the pointer crosses the gap and rests over the text.
  function follow(event: PointerEvent) {
    const r = tip.getBoundingClientRect()
    const inside = event.clientX >= r.left && event.clientX <= r.right
      && event.clientY >= r.top && event.clientY <= r.bottom
    if (inside) {
      window.clearTimeout(timer)
      timer = undefined
    } else if (timer === undefined) hide()
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || event.buttons) return
    if (tip.contains(event.target as Node)) {
      window.clearTimeout(timer)
      return
    }
    const node = trigger(event.target)
    if (!node || node === hovered) return
    restore()
    hovered = node
    maskTitle(node)
    observer.observe(node, { attributes: true, attributeFilter: ['title'] })
    if (owner === node && tip.isConnected) {
      document.removeEventListener('pointermove', follow, true)
      window.clearTimeout(timer)
      return
    }
    hide()
    if (!savedTitle && !node.dataset.kvTooltipSide) return
    owner = node
    if (node.dataset.kvTooltipSide) show(node)
    else timer = window.setTimeout(() => show(node), performance.now() - lastExit < 300 ? 60 : 320)
  }, capture)

  document.addEventListener('pointerout', event => {
    if (event.pointerType === 'touch') return
    const fromTip = tip.contains(event.target as Node)
    if (!fromTip && (!hovered || hovered === trigger(event.relatedTarget))) return
    if (!fromTip) restore()
    if (event.relatedTarget instanceof Node && tip.contains(event.relatedTarget)) return
    window.clearTimeout(timer)
    if (!tip.isConnected) return hide()
    timer = window.setTimeout(hide, 110)
    document.addEventListener('pointermove', follow, capture)
  }, capture)

  document.addEventListener('focusin', event => {
    if (document.documentElement.dataset.focusSource !== 'keyboard') return
    hide()
    const node = trigger(event.target)
    if (!node || node !== event.target) return
    owner = node
    show(node)
  }, capture)
  document.addEventListener('focusout', event => {
    if (event.target === owner) hide()
  }, capture)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide()
  }, capture)
  document.addEventListener('pointerdown', hide, capture)
  document.addEventListener('contextmenu', hide, capture)
  window.addEventListener('scroll', event => {
    if (owner && event.target !== tip) hide()
  }, capture)
  window.addEventListener('resize', hide, capture)
  window.addEventListener('blur', reset, { signal: controller.signal })
  return () => {
    controller.abort()
    reset()
  }
}
