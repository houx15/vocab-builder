import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSession } from '../lib/session'
import { DictationPage } from './DictationPage'
import * as assignment from './assignment'
import { readProgress, writeProgress, type Assignment } from './practice'

const task: Assignment = {
  id: 'task', studentId: 'alice', studentNumber: '1', displayName: '小禾', title: '课后听写',
  pace: 'slow', status: 'submitted', createdAt: '2026-12-12T10:00:00Z', photoCount: 1,
  words: [{ unitId: 'u', wordId: 'w', text: 'sun', pos: 'n.', zh: '太阳' }],
  verdicts: [], comment: '',
}

const original = useSession.getState().student
beforeEach(() => {
  useSession.setState({ student: { id: task.studentId, displayName: task.displayName, userType: 'student' } })
})
afterEach(() => {
  cleanup()
  useSession.setState({ student: original })
  localStorage.clear()
  vi.restoreAllMocks()
})

function openTask() {
  render(
    <MemoryRouter initialEntries={['/dictation/task']}>
      <Routes><Route path="/dictation/:attemptId" element={<DictationPage />} /></Routes>
    </MemoryRouter>,
  )
}

it('trusts the receipt over a stale local draft and reveals feedback only after publication', async () => {
  writeProgress(task.studentId, task, { stage: 'photos', pos: 1, pace: 'fast' })
  vi.spyOn(assignment, 'fetchActivity').mockResolvedValueOnce(task).mockResolvedValueOnce({
    ...task, status: 'published', verdicts: [{ spelling: 'correct', pos: 'correct', meaning: 'correct' }], comment: '继续加油',
  })
  openTask()
  expect(await screen.findByRole('heading', { name: '已交给老师' })).toBeTruthy()
  expect(readProgress(task.studentId, task.id, task).stage).toBe('start')
  expect(screen.queryByText('sun')).toBeNull()
  expect(screen.queryByRole('button', { name: '拍照' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '刷新结果' }))
  expect(await screen.findByText('继续加油')).toBeTruthy()
  expect(screen.getByLabelText('拼写 1 / 1')).toBeTruthy()
  expect(screen.queryByText(/圈起来的地方/)).toBeNull()
})

it('explains when ungraded photos expired rather than reporting a zero-page submission', async () => {
  vi.spyOn(assignment, 'fetchActivity').mockResolvedValue({ ...task, photoCount: 0 })
  openTask()
  expect(await screen.findByText(/作业照片已过期/)).toBeTruthy()
  expect(screen.queryByText(/0 张照片/)).toBeNull()
})

it('rejects an assignment returned for another student without exposing the title', async () => {
  vi.spyOn(assignment, 'fetchActivity').mockResolvedValue({ ...task, studentId: 'bob' })
  openTask()
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByText(task.title)).toBeNull()
})
