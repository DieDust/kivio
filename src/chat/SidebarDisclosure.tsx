import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Use the fork list's grid transition. Collapsed groups keep only their empty shell. */
export function SidebarDisclosure({ open, children }: { open: boolean; children: ReactNode }) {
  const shell = useRef<HTMLDivElement>(null)
  const [present, setPresent] = useState(open)

  useEffect(() => {
    if (open) {
      setPresent(true)
      return
    }
    if (!present) return
    const transitions = shell.current?.getAnimations?.() ?? []
    if (!transitions.length) {
      setPresent(false)
      return
    }
    let cancelled = false
    void Promise.allSettled(transitions.map(transition => transition.finished)).then(() => {
      if (!cancelled) setPresent(false)
    })
    return () => { cancelled = true }
  }, [open, present])

  return (
    <div
      ref={shell}
      className={`kv-fork-collapse${open ? ' is-open' : ''}`}
      aria-hidden={!open || undefined}
      {...(open ? {} : { inert: '' })}
    >
      <div className="kv-fork-collapse-clip">
        <div className="kv-fork-collapse-body">{(open || present) && children}</div>
      </div>
    </div>
  )
}
