import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { consumePendingHomeWatering } from '../lib/watering'
import { api } from '../lib/api'
import * as outbox from '../lib/outbox'
import { useSession } from '../lib/session'
import { voiced, requiredVoiceMs } from './speech'
import { hasFinishedReading, readingEdition, readingKey, readingState, taskSentences, useReadingProgress } from './readingProgress'
import { bookSpreads } from './spreads'
import type { PreviewUnit } from './content'

const initialSession = useSession.getState()

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  useSession.setState(initialSession)
})

it('keeps the cover single, pairs consecutive pages and never pairs across a gap', () => {
  expect(bookSpreads([1, 2, 3, 4], true, true)).toEqual([[0], [1, 2], [3]])
  expect(bookSpreads([4, 5, 6, 9, 10], true, false)).toEqual([[0, 1], [2], [3, 4]])
  expect(bookSpreads([1, 2], false, false)).toEqual([[0], [1]])
})

it('excludes appendix entries from a task but keeps vocabulary on lesson pages', () => {
  const unit = { words: [{ glossaryOnlyExample: true, exampleSentenceId: 'c' }], sections: [
    { title: 'Talk', sentences: [{ id: 'a' }, { id: 'b' }] },
    { title: 'Extra', sentences: [{ id: 'c' }] },
    { title: '单元词汇表 (1)', sentences: [{ id: 'd' }] },
  ] } as PreviewUnit
  expect(taskSentences(unit).map(s => s.id)).toEqual(['a', 'b'])
})

it('merges only this child’s matching sentences, and requires a complete server acknowledgement', () => {
  const ids = ['s1', 's2']
  const key = readingKey(ids)
  localStorage.setItem('vb.reading.a.g3-u1', JSON.stringify({ key, read: [0, 0, 2] }))
  const partial = { key, read: [1] }
  const state = readingState('a', 'g3-u1', ids, partial)
  expect(state.done.size).toBe(2)
  expect(state.complete).toBe(false)
  expect(readingState('b', 'g3-u1', ids, partial).done.size).toBe(1)
  expect(readingState('a', 'g3-u1', ['s2','s1'], partial).done.size).toBe(0)
  expect(readingState('a', 'g3-u1', ids, { key, read: [0, 1] }).complete).toBe(true)
})

it('does not count a silent clip or a short mic pop as reading', () => {
  const pcm = new Float32Array(16000)
  expect(voiced(pcm, 16000)).toBe(false)
  pcm[8] = 1
  expect(voiced(pcm, 16000)).toBe(false)
  pcm.fill(.08)
  expect(voiced(pcm, 16000)).toBe(false)
})

it('shows a completion label only after all the unit’s lines are present', () => {
  expect(hasFinishedReading({ total: 3, read: [1, 0, 2] })).toBe(true)
  expect(hasFinishedReading({ total: 3, read: [0, 0, 2] })).toBe(false)
  expect(hasFinishedReading({ total: 3, read: [0, 2, 3] })).toBe(false)
  expect(hasFinishedReading(undefined)).toBe(false)
})

it('auto-saves a locally complete unit even when server position is undefined (PR #4 HOLD 3)', async () => {
  const ids = ['s1', 's2']
  const key = readingKey(ids)
  localStorage.setItem('vb.reading.stu1.u-new', JSON.stringify({ key, total: 2, read: [0, 1] }))

  useSession.setState({
    student: { id: 'stu1', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
    home: { units: [], books: [], assignments: [], bookTests: [], review: { remainingCount: 0, dueCount: 0, estimatedMinutes: 0, allDone: false }, relearnCount: 0 } as never,
  })
  vi.spyOn(outbox, 'listOutbox').mockResolvedValue([])
  const saveSpy = vi.spyOn(outbox, 'savePosition').mockResolvedValue({ confirmed: true, volatile: false })

  function Probe() {
    const p = useReadingProgress('u-new', ids, null, true)
    return createElement('span', { 'data-testid': 'state' }, p.ready ? (p.saved ? 'saved' : 'saving') : 'loading')
  }

  const { getByTestId } = render(createElement(Probe))
  await waitFor(() => expect(getByTestId('state').textContent).toBe('saved'))
  expect(saveSpy).toHaveBeenCalledWith(
    'stu1',
    'u-new',
    expect.objectContaining({ readingComplete: true }),
  )
})

it('auto-saves a locally complete task reading when server task position is undefined (PR #4 HOLD 3)', async () => {
  const ids = ['s1', 's2']
  const key = readingKey(ids)
  localStorage.setItem('vb.reading.task.stu1.t1.u-task', JSON.stringify({ key, total: 2, read: [0, 1] }))

  useSession.setState({
    student: { id: 'stu1', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
  })
  vi.spyOn(api, 'GET').mockResolvedValue({
    data: { tasks: [{ id: 't1', recipients: [{ items: [{ unitId: 'u-task', module: 'read' }] }] }] },
    response: new Response(),
  } as never)
  vi.spyOn(outbox, 'listOutbox').mockResolvedValue([])
  const saveSpy = vi.spyOn(outbox, 'savePosition').mockResolvedValue({ confirmed: true, volatile: false })

  function Probe() {
    const p = useReadingProgress('u-task', ids, 't1', true, true)
    return createElement('span', { 'data-testid': 'state' }, p.ready ? (p.saved ? 'saved' : 'saving') : 'loading')
  }

  const { getByTestId } = render(createElement(Probe))
  await waitFor(() => expect(getByTestId('state').textContent).toBe('saved'))
  expect(consumePendingHomeWatering('stu1')).toBeNull()
  expect(saveSpy).toHaveBeenCalledWith(
    'stu1',
    'u-task',
    expect.objectContaining({ taskId: 't1', readingComplete: true }),
  )
})

it.each([true, false])('queues one watering on the final turn (confirmed=%s)', async confirmed => {
  const ids = ['one', 'two']
  useSession.setState({
    student: { id: 'demo', displayName: '小芽', studentNumber: '101', userType: 'student' },
    home: { units: [] } as never,
  })
  vi.spyOn(outbox, 'listOutbox').mockResolvedValue([])
  vi.spyOn(outbox, 'savePosition').mockResolvedValue({ confirmed, volatile: false })
  function Probe() {
    const p = useReadingProgress('u-test', ids, null, true, true)
    return createElement('button', { disabled: !p.ready, onClick: () => p.markDone(ids) }, '读完')
  }
  const { getByRole } = render(createElement(Probe))
  await waitFor(() => expect((getByRole('button') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(getByRole('button'))
  await waitFor(() => expect(sessionStorage.getItem('vb.watering.home.demo')).toBeTruthy())
  expect(consumePendingHomeWatering('demo')?.eventKey).toBe('read:u-test:self')
  fireEvent.click(getByRole('button'))
  await Promise.resolve()
  expect(consumePendingHomeWatering('demo')).toBeNull()
})

it('sends one played turn for grouped fragments and none for silent completion', async () => {
  const ids = ['a', 'b', 'c']
  useSession.setState({ student: { id: 'demo', displayName: '模拟', studentNumber: '101', userType: 'student' } })
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { tasks: [] }, response: new Response() } as never)
  vi.spyOn(outbox, 'listOutbox').mockResolvedValue([])
  const save = vi.spyOn(outbox, 'savePosition').mockResolvedValue({ confirmed: true, volatile: false })
  function Probe() {
    const p = useReadingProgress('unit', ids, 'task')
    return createElement('button', { disabled: !p.ready, onClick: () => {
      if (!p.done.size) p.markDone(['a', 'b'], false, { total: 2, page: 4 })
      else if (p.done.size < 3) p.markDone(['c'], true)
      else {
        p.markDone(['a', 'b'], false, { total: 2, page: 4 })
        p.markDone(['c'], false, { total: 2, page: 5 })
      }
    } }, '模拟')
  }
  const { getByRole } = render(createElement(Probe))
  const button = getByRole('button') as HTMLButtonElement
  await waitFor(() => expect(button.disabled).toBe(false))
  fireEvent.click(button)
  fireEvent.click(button)
  expect(save.mock.calls[0][2].playedTurn).toEqual({ id: 'a', total: 2, page: 4 })
  expect(save.mock.calls[1][2].playedTurn).toBeUndefined()
  expect(save.mock.calls[1][2].readingComplete).toBe(true)
  fireEvent.click(button)
  fireEvent.click(button)
  expect(save).toHaveBeenCalledTimes(3)
  expect(save.mock.calls[2][2].playedTurn?.id).toBe('c')
  expect(save.mock.calls[2][2].position.reading).toMatchObject({ silent: [] })
})

it('requires more voiced frames for longer sentences', () => {
  expect(requiredVoiceMs('one')).toBeGreaterThan(250)
  expect(requiredVoiceMs('one two three four five six')).toBeGreaterThan(500)
  expect(voiced(Float32Array.from({length:640}, (_,i) => Math.sin(i*.08)*.1),16000)).toBe(true)
})

it('keeps work on an unchanged prefix when new dialogues are appended', () => {
  const before = { key: readingKey(['a', 'b']), total: 2, read: [0, 1], voiced: [1] }
  const now = readingState('p', 'unit', ['a', 'b', 'new'], before)
  expect([...now.done]).toEqual(['a', 'b'])
  expect([...now.voiced]).toEqual(['b'])
  expect(now.complete).toBe(false)
  expect(readingState('p', 'unit', ['b', 'a', 'new'], before).done.size).toBe(0)
})

it('identifies only the unchanged prefix of an expanded edition', () => {
  const old = Array.from({ length: 36 }, (_, i) => 'u-s' + i)
  const extra = Array.from({ length: 10 }, (_, i) => 'u-bubble1-s' + i + (i % 2 ? '-line2' : ''))
  expect(readingEdition([...old, ...extra]).prefix).toBe(readingKey(old))
  expect(readingEdition([...extra, ...old]).prefix).toBeUndefined()
})
