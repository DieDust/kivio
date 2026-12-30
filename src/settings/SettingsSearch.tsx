import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CaseSensitive, CodeXml, Search, Type } from 'lucide-react'
import { IconButton } from '../components/Button'
import { useLocale, type I18n, type Lang } from '../components/i18n'
import { SearchInput } from './components'
import { useSelectMenuOpen, useSelectMenuRect } from './useSelectMenu'
import { searchSettings, type SearchScope, type SearchTab, type SettingsHit } from './settingsSearchIndex'

function ResultLabel({ label, query }: { label: string; query: string }) {
  const term = query.trim()
  const start = label.toLowerCase().indexOf(term.toLowerCase())
  if (start < 0) return label
  const end = start + term.length
  return <>{label.slice(0, start)}<span className="font-medium text-accent">{label.slice(start, end)}</span>{label.slice(end)}</>
}

export function SettingsSearch({ tabs, t, lang, scope, onPick }: {
  tabs: SearchTab[]
  t: I18n
  lang: Lang
  scope: SearchScope
  onPick: (hit: SettingsHit) => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [index, setIndex] = useState(0)
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const suppressFocusOpen = useRef(false)
  const label = lang === 'zh' ? '搜索设置' : 'Search settings'
  const visible = open && !!query.trim()
  // Keep the English dictionary lazy in Chinese sessions until a Latin query needs it.
  const lookupEnglish = visible && lang === 'zh' && /[a-z]/i.test(query.normalize('NFKC'))
  const other = useLocale(lookupEnglish ? 'en' : 'zh')
  const hits = visible ? searchSettings(query, tabs, t, lang, scope, other === t ? undefined : other) : []
  const selected = Math.min(index, hits.length - 1)
  const { menuRect, updateMenuRect } = useSelectMenuRect(visible, query, hits.length, root, 180)
  const handleMenuOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      suppressFocusOpen.current = true
      queueMicrotask(() => { suppressFocusOpen.current = false })
    }
    setOpen(nextOpen)
  }, [])
  useSelectMenuOpen(visible, handleMenuOpenChange, root, menu, updateMenuRect, input)

  useLayoutEffect(() => {
    if (expanded) input.current?.focus()
  }, [expanded])

  useLayoutEffect(() => {
    menu.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [selected, menuRect])

  // WebView2 can move accessibility focus to a portaled option before invoking it.
  // Dismiss on focus entering another control, not on the input losing focus.
  useEffect(() => {
    if (!visible && !expanded) return
    const dismissOutside = (event: Event) => {
      const target = event.target
      if (!(target instanceof Node) || root.current?.contains(target) || menu.current?.contains(target)) return
      setOpen(false)
      setExpanded(false)
    }
    document.addEventListener('focusin', dismissOutside)
    if (expanded) document.addEventListener('pointerdown', dismissOutside)
    return () => {
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('pointerdown', dismissOutside)
    }
  }, [expanded, visible])

  function change(text: string) {
    setQuery(text)
    setIndex(0)
    setOpen(!!text.trim())
  }

  function pick(hit: SettingsHit) {
    change('')
    input.current?.blur()
    setExpanded(false)
    onPick(hit)
  }

  return (
    <div className="settings-search" data-tauri-drag-region="false">
      <div className="settings-search-trigger">
        <IconButton label={label} variant="ghost" onClick={() => setExpanded(true)}><Search size={16} /></IconButton>
      </div>
      <div
        ref={root}
        className={`settings-search-field${expanded ? ' is-expanded' : ''}`}
      >
        <SearchInput
          ref={input}
          variant="subtle"
          role="combobox"
          aria-label={label}
          placeholder={label}
          autoComplete="off"
          data-own-escape={expanded ? "" : undefined}
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? listId : undefined}
          aria-activedescendant={selected >= 0 ? `${listId}-${selected}` : undefined}
          value={query}
          clearLabel={t.dialogClear}
          onChange={change}
          onFocus={() => { if (!suppressFocusOpen.current) setOpen(!!query.trim()) }}
          onClick={() => setOpen(!!query.trim())}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape' && (visible || expanded)) {
              event.preventDefault()
              event.stopPropagation()
              change('')
              if (expanded) {
                setExpanded(false)
                input.current?.blur()
              }
            } else if (event.key === 'Enter' && hits[selected]) {
              event.preventDefault()
              pick(hits[selected])
            } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
              event.preventDefault()
              setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
            }
          }}
        />
      </div>
      {visible && menuRect && createPortal(
        <div
          ref={menu}
          role="listbox"
          id={listId}
          aria-label={label}
          data-own-escape=""
          className="kv-select-menu search-results chat-motion-popover fixed z-[1000] overflow-y-auto custom-scrollbar"
          style={menuRect}
          onMouseDown={event => event.preventDefault()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              change('')
              if (expanded) {
                setExpanded(false)
                input.current?.blur()
              } else {
                suppressFocusOpen.current = true
                input.current?.focus({ preventScroll: true })
                queueMicrotask(() => { suppressFocusOpen.current = false })
              }
            } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && hits.length) {
              event.preventDefault()
              const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length
              setIndex(next)
              menu.current?.querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus({ preventScroll: true })
            }
          }}
        >
          {hits.length === 0 && (
            <div role="status" className="px-2 py-1.5 text-xs text-[var(--text-muted)]">
              {lang === 'zh' ? '没有匹配的设置' : 'No matching settings'}
            </div>
          )}
          {hits.map((hit, i) => {
            const Icon = hit.id === 'uiFont' ? Type : hit.id === 'codeFont' ? CodeXml
              : hit.id === 'uiSize' ? CaseSensitive : hit.tab.icon
            return (
              <button
                key={hit.id ?? `page-${hit.tab.id}`}
                type="button"
                role="option"
                id={`${listId}-${i}`}
                aria-label={hit.id ? `${hit.label} ${hit.tab.label}` : hit.label}
                aria-selected={i === selected}
                title={hit.label}
                tabIndex={-1}
                className={`kv-select-option${i === selected ? ' is-active' : ''}`}
                onFocus={() => setIndex(i)}
              onMouseMove={() => setIndex(i)}
                onClick={() => pick(hit)}
              >
                <span className="shrink-0 text-neutral-500" aria-hidden><Icon size={15} strokeWidth={1.75} /></span>
                <span className="min-w-0 flex-1 truncate"><ResultLabel label={hit.label} query={query} /></span>
                {hit.id && <span className="max-w-[38%] truncate text-[11px] font-normal text-neutral-400">{hit.tab.label}</span>}
              </button>
            )
          })}
        </div>,
        document.body,
      )}
    </div>
  )
}

// Mount inside the page's Suspense boundary so lazy rows exist before we scroll.
export function SettingsSearchTarget({ hit, scroll, clear }: {
  hit: SettingsHit
  scroll: RefObject<HTMLDivElement>
  clear: () => void
}) {
  useLayoutEffect(() => {
    const container = scroll.current
    if (!container) return
    const row = hit.id && container.querySelector<HTMLElement>(`[data-setting-id="${hit.id}"]`)
    if (!row) {
      container.scrollTop = 0
      clear()
      return
    }
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    row.scrollIntoView?.({ block: 'center', behavior: 'instant' })
    row.dataset.searchHit = ''
    const dropTabIndex = () => row.removeAttribute('tabindex')
    row.addEventListener('blur', dropTabIndex, { once: true })
    const timer = window.setTimeout(clear, 1800)
    return () => {
      window.clearTimeout(timer)
      delete row.dataset.searchHit
      if (document.activeElement !== row) {
        row.removeEventListener('blur', dropTabIndex)
        dropTabIndex()
      }
    }
  }, [hit, scroll, clear])
  return null
}
