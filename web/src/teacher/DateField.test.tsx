import { fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { syncServerClock } from '../lib/serverClock'
import { fmtDateTime } from './format'
import { DateField } from './DateField'
import { TaskOverviewCard } from './TaskOverviewCard'
import { fmtDue } from './taskFormat'
import type { TaskCard } from './types'

const card: TaskCard = {
  id: 'sample', groupId: null, groupName: null, assignedAt: '', dueAt: null, cancelledAt: null,
  rankEnabled: false, units: [], total: 1, done: 0, inProgress: 0, notStarted: 1,
  onTime: 0, pendingMark: 0, accuracy: null, attention: [],
}

it('opens the native calendar behind a Chinese date and weekday', () => {
  const ui = render(<DateField value="2027-01-02" onChange={() => {}} />)
  expect(ui.getByText('2027年1月2日（周六）')).toBeTruthy()
  const input = ui.getByLabelText('截止日期')
  const showPicker = vi.fn()
  Object.defineProperty(input, 'showPicker', { value: showPicker })
  fireEvent.click(input)
  expect(showPicker).toHaveBeenCalledOnce()
})

it('uses the API day in Shanghai and keeps a desk snapshot internally consistent', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2030-01-01'))
    syncServerClock('Fri, 01 Jan 2027 16:01:00 GMT')
    expect(fmtDateTime('2027-01-01T16:01:00Z')).toBe('1月2日 00:01')
    expect(fmtDue('2027-01-02T16:00:00Z').text).toContain('1月2日')
    expect(fmtDue('2027-01-02T15:59:59Z', 'Asia/Shanghai').short).toBe('今天截止')
    const task: TaskCard = { ...card, period: 'active', weakWordCount: 5, dueAt: '2027-01-01T15:59:59Z',
      units: [{ unitId: 'u1', modules: ['dictate'] }], done: 0, total: 2 }
    const ui = render(<MemoryRouter><TaskOverviewCard task={task} idx={null} base="/teacher" /></MemoryRouter>)
    expect(ui.getByText('个性化听写')).toBeTruthy()
    expect(ui.getByText(/每人最多 5 词/)).toBeTruthy()
    expect(ui.queryByText(/已截止/)).toBeNull()
    expect(ui.getByText(/未截止/)).toBeTruthy()
  } finally {
    syncServerClock(new Date().toUTCString())
    vi.useRealTimers()
  }
})

it('shows part progress on a personal task even on the class desk', () => {
  const task: TaskCard = { ...card, notStarted: 0, inProgress: 1,
    pupils: [{ studentId: 'p', name: '小芽', done: 2, total: 3 }] }
  const ui = render(<MemoryRouter><TaskOverviewCard task={task} idx={null} base="/teacher" /></MemoryRouter>)
  const bar = ui.getByRole('progressbar', { name: '学习任务 打卡进度' })
  expect(bar.getAttribute('aria-valuenow')).toBe('2')
  expect(bar.getAttribute('aria-valuemax')).toBe('3')
})
