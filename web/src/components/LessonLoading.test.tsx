import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { LessonLoading } from './LessonLoading'

afterEach(() => { cleanup(); vi.useRealTimers() })

it('avoids a flash and counts inactivity from the last progress change, including retries', () => {
  vi.useFakeTimers()
  const retry = vi.fn(), back = vi.fn()
  const page = (progress?: number) => <MemoryRouter><LessonLoading name="复习" progress={progress} retry={retry} back={back} /></MemoryRouter>
  const { rerender } = render(page())
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  wait(299)
  expect(screen.queryByRole('progressbar')).toBeNull()
  wait(1)
  expect(screen.getByRole('progressbar').hasAttribute('aria-valuenow')).toBe(false)
  wait(14000)
  rerender(page(0.5))
  wait(14999)
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50')
  wait(1)
  fireEvent.click(screen.getByText('再试一次'))
  expect(retry).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
  wait(15000)
  fireEvent.click(screen.getByText('返回'))
  expect(back).toHaveBeenCalledOnce()
})
