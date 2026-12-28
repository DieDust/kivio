import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatMarkdown } from './ChatMarkdown'
import { buildCitationMap, type CitationView } from './citations'

describe('ChatMarkdown citation popover', () => {
  it('uses compact superscripts for adjacent citations while keeping their accessible names', () => {
    const citations = new Map([1, 10].map(n => [n, { n, docName: 'File', score: 1, text: 'Note' }]))
    render(<ChatMarkdown content="结论[1][10]。" citations={citations} />)
    for (const n of [1, 10]) {
      const button = screen.getByRole('button', { name: '来源 ' + n })
      expect(button.closest('sup')).toBeInTheDocument()
      expect(button.textContent).toBe(String(n))
    }
  })

  it('delays mouse previews, bridges the gap into the card and pins on click', () => {
    vi.useFakeTimers()
    try {
      const hit = { n: 1, docName: 'Plan', score: 1, text: 'Notes' }
      render(<ChatMarkdown content="See [1]." citations={new Map([[1, hit]])} />)
      const chip = screen.getByRole('button', { name: '来源 1' })
      const enter = (target: Element, pointerType = 'mouse') => {
        const event = new MouseEvent('pointerover', { bubbles: true })
        Object.defineProperty(event, 'pointerType', { value: pointerType })
        fireEvent(target, event)
      }
      const tick = (ms = 250) => act(() => { vi.advanceTimersByTime(ms) })
      enter(chip, 'touch')
      tick()
      expect(screen.queryByRole('dialog')).toBeNull()
      enter(chip)
      tick(100)
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.pointerLeave(chip)
      tick()
      expect(screen.queryByRole('dialog')).toBeNull()
      enter(chip)
      tick()
      const card = screen.getByRole('dialog')
      fireEvent.pointerLeave(chip)
      tick(60)
      enter(card)
      tick()
      expect(card).toBeVisible()
      fireEvent.pointerLeave(card)
      tick()
      expect(screen.queryByRole('dialog')).toBeNull()
      enter(chip)
      tick()
      fireEvent.click(chip)
      fireEvent.pointerLeave(chip)
      tick()
      expect(screen.getByRole('dialog')).toBeVisible()
      fireEvent.mouseDown(document.body)
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the popover in the viewport layer instead of the clipped message container', () => {
    const citation: CitationView = {
      kind: 'web',
      n: 4,
      title: 'Introducing Claude Opus 5',
      url: 'https://www.anthropic.com/news/claude-opus-5',
      host: 'anthropic.com',
      snippet: 'A source snippet.',
    }
    const { container } = render(
      <ChatMarkdown content="See source [4]." citations={new Map([[4, citation]])} />,
    )

    fireEvent.click(screen.getByRole('button', { name: '来源 4' }))
    const popover = screen.getByRole('dialog', { name: '来源 4' })

    expect(container.contains(popover)).toBe(false)
    expect(document.body.contains(popover)).toBe(true)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '来源 4' })).not.toBeInTheDocument()
  })

  it('keeps [kb:...] and [n] citations hoisted from code_exec clickable', () => {
    const kbCite = 'kb:abcdefabcdefabcdefabcdefabcdefab-1'
    const map = buildCitationMap([
      {
        id: 'ce-cite',
        toolName: 'code_exec',
        source: 'native',
        status: 'success',
        structured_content: {
          type: 'code_exec',
          description: 'Search KB and web',
          knowledgeHits: [
            { n: 1, citation: kbCite, docName: 'architecture.md', score: 0.95, text: 'Code Mode sandbox rules.' },
          ],
          webCitations: [
            { n: 1, title: 'QuickJS-NG', url: 'https://quickjs-ng.github.io/quickjs/', snippet: 'Modern ES2023 engine' },
          ],
        },
      },
    ])

    render(<ChatMarkdown content={`Internal [${kbCite}] and web [1].`} citations={map} />)

    fireEvent.click(screen.getByRole('button', { name: '来源 1' }))
    expect(screen.getByRole('dialog', { name: '来源 1' })).toHaveTextContent('QuickJS-NG')
    fireEvent.keyDown(document, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: '来源 2' }))
    const kbPopover = screen.getByRole('dialog', { name: '来源 2' })
    expect(kbPopover).toHaveTextContent('architecture.md')
    expect(kbPopover).toHaveTextContent('Code Mode sandbox rules.')
  })
})
