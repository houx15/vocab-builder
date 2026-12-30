import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TaskBoards, type Board } from './TaskBoards'

afterEach(() => { cleanup(); localStorage.clear() })

it('orders the assigned modules and leaves completed work accessible', () => {
  const open = vi.fn()
  render(<TaskBoards boards={[
    { part:'dictate', detail:'待交' },
    { part:'learn', started:true, progress:0.5, detail:'6 / 12 词' },
    { part:'read', done:true, open },
  ]} />)
  const buttons = screen.getAllByRole('button')
  expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['点读 再次打开','单词 6 / 12 词 继续','听写 待交'])
  fireEvent.click(buttons[0])
  expect(open).toHaveBeenCalledOnce()
})

it('keeps feedback visible and prevents duplicate launches', () => {
  const { rerender } = render(<TaskBoards boards={[{part:'dictate', detail:'没交上', disabled:true}]} />)
  expect(screen.getByRole('button', {name:/没交上/}).hasAttribute('disabled')).toBe(true)
  rerender(<TaskBoards boards={[{part:'dictate', detail:'已交卷', done:true}]} />)
  expect(screen.getByRole('button',{name:/已交卷/}).getAttribute('data-state')).toBe('done')
})

it('never makes preview controls interactive or celebrates in the preview', () => {
  const boards: Board[] = [{part:'read'}, {part:'learn'}, {part:'dictate'}]
  const {container,rerender} = render(<TaskBoards preview boards={boards} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByText('开始')).toBeTruthy()
  const done = boards.map(b => ({...b,done:true}))
  rerender(<TaskBoards celebration="first" boards={done}/>)
  expect(container.querySelector('[data-celebrate]')).toBeTruthy()
  rerender(<TaskBoards boards={boards}/>)
  rerender(<TaskBoards celebration="first" boards={done}/>)
  expect(container.querySelector('[data-celebrate]')).toBeNull()
  rerender(<TaskBoards celebration="second" boards={done}/>)
  expect(container.querySelector('[data-celebrate]')).toBeTruthy()
})
