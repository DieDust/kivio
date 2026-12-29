// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../browserDefaults'
import { IconButton } from './Button'
import { DeviceEmblem } from './DeviceGlyph'

function point(node: Element, type = 'pointerover', pointerType = 'mouse', buttons = 0) {
  fireEvent(node, Object.assign(new MouseEvent(type, { bubbles: true, buttons }), { pointerType }))
}

describe('desktop hover hints', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    fireEvent(window, new Event('blur'))
    delete document.documentElement.dataset.focusSource
    vi.useRealTimers()
  })

  it('replaces a native title once, even when moving across an icon, and restores it on exit', () => {
    render(<IconButton label="新建项目" title="新建项目 (Ctrl+P)" aria-describedby="existing"><svg><path /></svg></IconButton>)
    const button = screen.getByRole('button')
    point(button)
    expect(button.title).toBe('')
    vi.advanceTimersByTime(200)
    point(button.querySelector('path')!)
    expect(screen.queryByRole('tooltip')).toBeNull()
    vi.advanceTimersByTime(150)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('新建项目')
    expect(tip.querySelector('kbd')).toHaveTextContent('Ctrl+P')
    expect(button.getAttribute('aria-describedby')).toBe('existing ' + tip.id)
    point(button, 'pointerout')
    vi.advanceTimersByTime(150)
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(button.title).toBe('新建项目 (Ctrl+P)')
    expect(button.getAttribute('aria-describedby')).toBe('existing')
  })

  it('preserves the name of an icon button whose only label is a native title', () => {
    render(<button title="Close"><svg aria-hidden="true" /></button>)
    const button = screen.getByRole('button', { name: 'Close' })
    point(button)
    expect(button).toHaveAccessibleName('Close')
    point(button, 'pointerout')
    expect(button).not.toHaveAttribute('aria-label')
    expect(button.title).toBe('Close')
  })

  it('keeps keyboard focus, existing descriptions and the accessible name after Escape', () => {
    document.documentElement.dataset.focusSource = 'keyboard'
    render(<button title="Open settings" aria-label="Settings" aria-describedby="note" />)
    const button = screen.getByRole('button')
    button.focus()
    const id = screen.getByRole('tooltip').id
    expect(button.getAttribute('aria-describedby')).toBe('note ' + id)
    fireEvent.keyDown(button, { key: 'Escape' })
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-describedby', 'note')
    expect(button).toHaveAccessibleName('Settings')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('uses the innermost title, tracks updates as plain text and never restores stale values', async () => {
    const view = (label: string) => <div title="Parent"><span title={label}>item</span></div>
    const { rerender } = render(view('Copy'))
    const item = screen.getByText('item')
    point(item)
    vi.advanceTimersByTime(360)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Copy')
    rerender(view('Copied\n<b>not markup</b>'))
    await Promise.resolve()
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Copied')
    expect(tip.querySelector('.kv-tooltip-detail')).toHaveTextContent('<b>not markup</b>')
    expect(tip.querySelector('b')).toBeNull()
    expect(item.title).toBe('')
    point(item, 'pointerout')
    expect(item.title).toBe('Copied\n<b>not markup</b>')
    expect(item.parentElement?.title).toBe('Parent')
  })

  it('skips touch, drags, iframes, dedicated previews and cancelled hovers', () => {
    render(<><button title="Copy">Copy</button><span data-kv-preview=""><span title="File path">File</span></span>
      <iframe title="Live preview" /></>)
    const button = screen.getByRole('button')
    point(button, 'pointerover', 'touch')
    expect(button.title).toBe('Copy')
    point(button, 'pointerover', 'mouse', 1)
    vi.advanceTimersByTime(400)
    expect(screen.queryByRole('tooltip')).toBeNull()
    point(button, 'pointerout')
    point(button)
    point(button, 'pointerout')
    vi.advanceTimersByTime(400)
    expect(screen.queryByRole('tooltip')).toBeNull()
    point(screen.getByText('File'))
    vi.advanceTimersByTime(400)
    expect(screen.queryByRole('tooltip')).toBeNull()
    const frame = screen.getByTitle('Live preview')
    point(frame)
    vi.advanceTimersByTime(400)
    expect(frame.title).toBe('Live preview')
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows one device name with its status dot and hides on scroll', () => {
    render(<DeviceEmblem environmentId="home" label="Studio" showTooltip online={false} />)
    const node = screen.getByRole('img')
    point(node)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('Studio')
    expect(tip.querySelector('.kv-tooltip-dot')).toBeTruthy()
    fireEvent.scroll(document)
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(node.title).toBe('')
  })

  it('lets the next button take over when a long hint covers it, including inside a modal', () => {
    render(<dialog open><button title="A very long path">Path</button><button title="Next">Next</button></dialog>)
    const [path, next] = screen.getAllByRole('button')
    point(path)
    vi.advanceTimersByTime(360)
    const tip = screen.getByRole('tooltip')
    expect(tip.parentElement).toBe(screen.getByRole('dialog'))
    expect(tip.style.pointerEvents).toBe('none')
    point(path, 'pointerout')
    point(next)
    vi.advanceTimersByTime(90)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Next')
    expect(path.title).toBe('A very long path')
    point(next, 'pointerout')
    vi.advanceTimersByTime(160)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('discards a stale trigger before opening and dismisses on press', () => {
    const { unmount } = render(<button title="Pin" />)
    point(screen.getByRole('button'))
    unmount()
    vi.advanceTimersByTime(400)
    expect(screen.queryByRole('tooltip')).toBeNull()
    render(<button title="Archive" />)
    const next = screen.getByRole('button')
    point(next)
    vi.advanceTimersByTime(400)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Archive')
    fireEvent.pointerDown(next)
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(next.title).toBe('')
  })
})
