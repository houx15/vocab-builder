import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import { AnswerList } from './AnswerList'
import type { Assignment } from './practice'

const task: Assignment = {
  id: 'sheet', studentId: 'alice', displayName: '小禾', studentNumber: '001',
  pace: 'normal', createdAt: '2026-12-12T10:00:00Z', title: '农场', status: 'published',
  words: ['sheep', 'cat', 'dog', 'cow'].map((text) => ({ wordId: text, text, unitId: 'u', pos: 'n.', zh: '名词' })),
  photoCount: 1, comment: '注意最后一个词的结尾。',
  verdicts: [
    { spelling: 'correct', meaning: 'close', pos: 'wrong' },
    { spelling: 'correct', meaning: 'correct', pos: 'correct' },
    { spelling: 'correct', meaning: 'correct', pos: 'correct' },
    { spelling: 'blank', meaning: 'blank', pos: 'blank' },
  ],
}

afterEach(cleanup)

it('scores only spelling, circles other feedback and keeps original numbering when filtering', () => {
  const { container } = render(<MemoryRouter><AnswerList d={task} /></MemoryRouter>)
  expect(screen.getByLabelText('拼写 3 / 4')).toBeTruthy()
  expect(screen.getByLabelText('等级 B 良好')).toBeTruthy()
  expect(screen.getByText(task.comment)).toBeTruthy()
  expect(container.querySelectorAll('.result-extra .circled')).toHaveLength(4)
  fireEvent.click(screen.getByRole('button', { name: /只看拼错/ }))
  expect(container.querySelectorAll('.result-row')).toHaveLength(1)
  expect(container.querySelector('.result-n')?.textContent).toBe('4')
  expect(screen.getByText('cow')).toBeTruthy()
  expect(screen.getByText('没写')).toBeTruthy()
})

it('shows no scores, teacher comments or photo controls during self-check', () => {
  const { container } = render(<MemoryRouter><AnswerList d={{ ...task, status: 'practice' }} /></MemoryRouter>)
  expect(screen.queryByText(task.comment)).toBeNull()
  expect(container.querySelector('.result-score, .result-grade, input[type=file]')).toBeNull()
  expect(container.querySelectorAll('[data-state=practice]')).toHaveLength(4)
})

it('excludes unreadable lines from marks, grade bands and mistakes', () => {
  const verdicts = task.verdicts.map((v,i) => i ? v : { ...v, spelling: 'unclear' as const })
  render(<MemoryRouter><AnswerList d={{ ...task, automatic: true, verdicts }} /></MemoryRouter>)
  expect(screen.getByLabelText('拼写 2 / 3')).toBeTruthy()
  expect(screen.getByText('待批改 1 词')).toBeTruthy()
  expect(screen.queryByText(task.words[0].text)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /只看拼错/ }))
  expect(screen.queryByText(task.words[0].text)).toBeNull()
})
