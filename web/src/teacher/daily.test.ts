import { expect, it } from 'vitest'
import { nextStep, statusOf, timeLabel, visibleStudents, type StudentDay } from './daily'

const child = { studentId: 'a', displayName: '小叶', studentNumber: 'ABC-03', tasks: [], laterTasks: [], words: [], studyMs: 0, reviewRemaining: 0, reviewDone: 0, relearnCount: 0, dictationEligible: 0, groupIds: [], checkinDays: [] } satisfies StudentDay
const task = { id: '1', title: '听写', kind: 'dictation', started: true, done: true, pendingReview: true, overdue: false }
const done = { ...child, tasks: [task] }
const todo = { ...child, studentId: 'b', displayName: '小王', checkedInAt: '2026-12-12T15:00:00Z', tasks: [task, { ...task, done: false }] }
it('keeps student completion independent of teacher review and attendance', () => {
  expect(statusOf(child)).toBe('none')
  expect(statusOf(done)).toBe('done')
  expect(statusOf(todo)).toBe('todo')
  expect(visibleStudents([done, todo], 'present', '')).toEqual([todo])
})
it('looks up Chinese names and case-insensitive student numbers, without reordering the input', () => {
  const roster = [done, todo]
  expect(visibleStudents(roster, 'all', '  abc-03 ')).toEqual([todo, done])
  expect(visibleStudents(roster, 'done', '叶')).toEqual([done])
  expect(roster[0]).toBe(done)
})
it('shows check-in times on the same local day as the task list', () => {
  expect(timeLabel('2026-12-13T02:30:00Z', 'America/New_York')).toBe('21:30')
})

it('prioritizes due reviews, then existing assignments, then new work or one short check', () => {
  const options = { ...child, dictationEligible: 12, recommendation: { unitId: '2', title: 'Unit 2', reason: '' } }
  expect(nextStep({ ...options, reviewRemaining: 5 }, 5)).toBe('review')
  expect(nextStep({ ...options, relearnCount: 3 }, 5)).toBe('review')
  expect(nextStep({ ...options, laterTasks: [task] }, 5)).toBe('later')
  expect(nextStep(todo, 5)).toBe('continue')
  expect(nextStep(options, 5)).toBe('unit')
  const learned = { ...options, tasks: [{...task,kind:'unit',pendingReview:false}] }
  expect(nextStep(learned, 5)).toBe('dictate')
  expect(nextStep(learned, 0)).toBe('rest')
  expect(nextStep({ ...learned, tasks: [...learned.tasks,task] }, 5)).toBe('rest')
})
