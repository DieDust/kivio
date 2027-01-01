import { StrictMode, useRef } from 'react'
import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useWorkspaceDrawer } from './workspacePanelMotion'

function Fixture({ open, inline = true }: { open: boolean; inline?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useWorkspaceDrawer(ref, open, inline, 316)
  return <>
    <div className="chat-main-pane">
      <div className="chat-content-inset" />
      <div className="chat-composer-footer" />
    </div>
    <div ref={ref} />
  </>
}

afterEach(() => vi.unstubAllGlobals())

it('moves the reader and composer together and reverses from the painted position', () => {
  const animate = vi.fn(() => ({ effect: { getComputedTiming: () => ({ progress: 0.25 }) }, cancel: vi.fn() }))
  const original = HTMLElement.prototype.animate
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  try {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const view = render(<Fixture open={false} />)
    view.rerender(<Fixture open />)
    expect(animate).toHaveBeenCalledTimes(3)
    for (const i of [2, 3]) expect(animate).toHaveBeenNthCalledWith(i,
      [{ translate: '158px' }, { translate: '0px' }], expect.objectContaining({ duration: 320 }))
    view.rerender(<Fixture open={false} />)
    expect(animate).toHaveBeenNthCalledWith(4, [expect.objectContaining({ transform: 'translateX(75%)' }),
      expect.objectContaining({ transform: 'translateX(100%)' })], expect.anything())
    expect(animate).toHaveBeenNthCalledWith(5,
      [{ translate: '-39.5px' }, { translate: '0px' }], expect.anything())
    view.rerender(<Fixture open inline={false} />)
    expect(animate).toHaveBeenCalledTimes(7)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    view.rerender(<Fixture open={false} inline={false} />)
    expect(animate).toHaveBeenCalledTimes(7)
  } finally {
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: original })
  }
})

it('does not slide on initial open mount even under StrictMode', () => {
  const animate = vi.fn(() => ({ effect: { getComputedTiming: () => ({ progress: 1 }) }, cancel: vi.fn() }))
  const original = HTMLElement.prototype.animate
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  try {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    render(<StrictMode><Fixture open /></StrictMode>)
    expect(animate).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: original })
  }
})
