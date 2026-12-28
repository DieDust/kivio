import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SidebarDisclosure } from './SidebarDisclosure'

const group = (open: boolean) => <SidebarDisclosure open={open}><button>Conversation</button></SidebarDisclosure>

describe('SidebarDisclosure', () => {
  it('skips collapsed lists and releases them immediately without a transition', () => {
    const { rerender } = render(group(false))
    expect(screen.queryByText('Conversation')).toBeNull()
    rerender(group(true))
    expect(screen.getByRole('button')).toBeInTheDocument()
    rerender(group(false))
    expect(screen.queryByText('Conversation')).toBeNull()
  })

  it('stops interaction while closing and ignores the old animation after reopening', async () => {
    const { container, rerender } = render(group(true))
    const shell = container.firstElementChild as HTMLElement
    const row = screen.getByRole('button')
    let finish!: () => void
    const finished = new Promise<void>(resolve => { finish = resolve })
    Object.defineProperty(shell, 'getAnimations', { value: () => [{ finished }] })
    rerender(group(false))
    expect(shell).toHaveAttribute('inert')
    expect(shell).toHaveAttribute('aria-hidden', 'true')
    expect(row).toBeInTheDocument()
    rerender(group(true))
    await act(async () => { finish() })
    expect(shell).not.toHaveAttribute('inert')
    expect(screen.getByRole('button')).toBe(row)
    await act(async () => { rerender(group(false)) })
    expect(row).not.toBeInTheDocument()
  })
})
