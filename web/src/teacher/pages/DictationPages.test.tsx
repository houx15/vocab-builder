import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { api } from '../../lib/api'
import { clearTeacherCache } from '../data'
import type { Dictation } from '../dictation'
import { DictationListPage } from './DictationPages'
import { DictationReviewPage } from './DictationReviewPage'

const work: Dictation = {
  id: 'task', studentId: 'child', displayName: '小禾', studentNumber: '123', title: '新词听写',
  createdAt: '2026-12-12T12:00:00Z', pace: 'normal', status: 'submitted',
  words: ['red', 'blue'].map((text) => ({ text, wordId: text, unitId: 'u1', zh: '颜色', pos: 'adj.' })),
  photoCount: 2, photos: ['AA==', 'AQ=='], verdicts: [], comment: '',
}

afterEach(() => {
  cleanup()
  clearTeacherCache()
  vi.restoreAllMocks()
})

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

it('distinguishes a failed list from an empty list and never invents grades', async () => {
  vi.spyOn(api, 'GET')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ response: new Response(), data: { items: [] } })
  render(<MemoryRouter><DictationListPage /></MemoryRouter>)
  await screen.findByRole('alert')
  expect(screen.queryByText(/还没有布置听写/)).toBeNull()
  fireEvent.click(button('重试'))
  await screen.findByText(/还没有布置听写/)
  expect(screen.queryByText(/拼写/)).toBeNull()
})

it('previews a group together, blocks an empty word list, and rechecks the edited selection', async () => {
  const students = [
    { id: 'a', displayName: '小禾', studentNumber: '1', groupIds: ['g'] },
    { id: 'b', displayName: '小麦', studentNumber: '2', groupIds: ['g'] },
  ].map((s) => ({ ...s, createdAt: work.createdAt, textbookId: 'tb1', currentBookId: null, books: [] }))
  const groups = [{ id: 'g', name: '周六组', memberCount: 2, createdAt: work.createdAt }]
  vi.spyOn(api, 'GET').mockImplementation(async (path) => ({
    response: new Response(),
    data: path === '/students' ? { items: students } : path === '/groups' ? { items: groups } : { items: [] },
  }))
  const preview = students.map((s, i) => ({ ...work, studentId: s.id, displayName: s.displayName, words: i ? [] : work.words }))
  const post = vi.spyOn(api, 'POST')
    .mockResolvedValueOnce({ response: new Response(), data: { items: preview } })
    .mockResolvedValueOnce({ response: new Response(), data: { items: [preview[0]] } })
  render(<MemoryRouter><DictationListPage /></MemoryRouter>)
  fireEvent.click(button('布置听写'))
  fireEvent.click(await screen.findByRole('button', { name: '周六组' }))
  fireEvent.change(screen.getByLabelText('每人最多几个词'), { target: { value: '51' } })
  fireEvent.click(button('预览词表'))
  expect(post).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('每人最多几个词'), { target: { value: '20' } })
  fireEvent.click(button('预览词表'))
  await screen.findByText('还没有可听写的词')
  expect(button('布置给 2 名学生').disabled).toBe(true)
  fireEvent.click(button('返回修改'))
  fireEvent.click(screen.getByRole('checkbox', { name: '小麦' }))
  fireEvent.click(button('预览词表'))
  await screen.findByText('布置给 1 名学生')
  expect(post).toHaveBeenNthCalledWith(1, '/dictations', { body: expect.objectContaining({ studentIds: ['a', 'b'], preview: true }) })
  expect(post).toHaveBeenNthCalledWith(2, '/dictations', { body: expect.objectContaining({ studentIds: ['a'], preview: true }) })
})

it('requires every field, preserves deliberate blank marks, and keeps the draft after publication fails', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({ data: work, response: new Response() })
  const post = vi.spyOn(api, 'POST').mockRejectedValueOnce(new Error('offline'))
  render(<MemoryRouter initialEntries={['/task']}><Routes><Route path="/:id" element={<DictationReviewPage />} /></Routes></MemoryRouter>)
  await screen.findByText('待复核 2 / 2 题')
  expect(screen.queryByRole('button', { name: '生成复核建议' })).toBeNull()
  expect(button('发布结果').disabled).toBe(true)
  fireEvent.click(button('下一张'))
  expect(screen.getByAltText('作业照片 2')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('第 1 题拼写'), { target: { value: 'blank' } })
  fireEvent.change(screen.getByLabelText('第 2 题中文'), { target: { value: 'close' } })
  fireEvent.click(button('跳到待复核处'))
  expect(document.activeElement).toBe(screen.getByLabelText('第 1 题中文'))
  fireEvent.click(button('其余全对'))
  expect(screen.getByText('已完成复核')).toBeTruthy()
  expect(screen.getByText('拼写 1 / 2 · 继续加油')).toBeTruthy()
  fireEvent.click(button('撤销补全'))
  expect(button('发布结果').disabled).toBe(true)
  fireEvent.click(button('其余全对'))
  fireEvent.click(button('发布结果'))
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(button('确认发布'))
  await screen.findByRole('alert')
  expect(post).toHaveBeenCalledWith('/dictations/{id}/publish', {
    params: { path: { id: work.id } },
    body: { comment: '', verdicts: [
      { spelling: 'blank', pos: 'correct', meaning: 'correct' },
      { spelling: 'correct', pos: 'correct', meaning: 'close' },
    ] },
  })
  fireEvent.click(button('取消'))
  expect(screen.queryByText('已发布给学生')).toBeNull()
  expect(button('发布结果').disabled).toBe(false)
})

it('asks for an anonymous-photo confirmation before drafting, keeps manual choices and never automatically publishes', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { ...work, suggestionsEnabled: true }, response: new Response() })
  const post = vi.spyOn(api, 'POST').mockResolvedValue({ response: new Response(), data: { items: [
    { en: 'red', zh: '颜色', pos: 'adj.', spelling: 'correct', meaning: 'correct', wordClass: 'correct', unclear: false },
    { en: '', zh: '', pos: '', unclear: true },
  ] } })
  render(<MemoryRouter initialEntries={['/task']}><Routes><Route path="/:id" element={<DictationReviewPage />} /></Routes></MemoryRouter>)
  await screen.findByText('生成复核建议')
  fireEvent.change(screen.getByLabelText('第 1 题拼写'), { target: { value: 'wrong' } })
  fireEvent.click(button('生成复核建议'))
  expect(button('确认发送并生成').disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对每张照片/ }))
  fireEvent.click(button('取消'))
  fireEvent.click(button('生成复核建议'))
  expect(button('确认发送并生成').disabled).toBe(true)
  expect(post).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对每张照片/ }))
  fireEvent.click(button('确认发送并生成'))
  await screen.findByText(/AI 草稿/)
  expect(screen.getByDisplayValue('错')).toBe(screen.getByLabelText('第 1 题拼写'))
  expect(screen.getAllByDisplayValue('对')).toHaveLength(2)
  expect(screen.getAllByDisplayValue('待复核')).toHaveLength(3)
  expect(button('发布结果').disabled).toBe(true)
  fireEvent.click(button('跳到待复核处'))
  expect(document.activeElement).toBe(screen.getByLabelText('第 2 题拼写'))
  expect(screen.queryByRole('button', {name: '其余全对'})).toBeNull()
  fireEvent.change(screen.getByLabelText('第 2 题拼写'), {target: {value:'blank'}})
  expect(button('发布结果').disabled).toBe(true)
  fireEvent.click(button('第 2 题未填项都对'))
  expect(screen.getByDisplayValue('没写')).toBe(screen.getByLabelText('第 2 题拼写'))
  expect(button('发布结果').disabled).toBe(false)
  fireEvent.click(button('发布结果'))
  expect(screen.getByText(/请确认已对照原图核对所有建议/)).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith('/dictations/{id}/suggest', {
    params: { path: { id: work.id } }, body: { anonymousConfirmed: true },
  })
})

it('falls back to direct review without applying a partial draft or overwriting an earlier choice', async () => {
  vi.spyOn(api, 'GET').mockResolvedValue({ data: { ...work, suggestionsEnabled: true }, response: new Response() })
  vi.spyOn(api, 'POST').mockResolvedValue({ response: new Response(), data: { items: [
    { en: 'red', zh: '颜色', pos: 'adj.', spelling: 'correct', meaning: 'correct', wordClass: 'correct', unclear: false },
  ] } })
  render(<MemoryRouter initialEntries={['/task']}><Routes><Route path="/:id" element={<DictationReviewPage />} /></Routes></MemoryRouter>)
  fireEvent.change(await screen.findByLabelText('第 1 题拼写'), { target: { value: 'wrong' } })
  fireEvent.click(button('生成复核建议'))
  fireEvent.click(screen.getByRole('checkbox', { name: /我已核对每张照片/ }))
  fireEvent.click(button('确认发送并生成'))
  expect((await screen.findByRole('alert')).textContent).toContain('题数不一致')
  fireEvent.click(button('取消'))
  expect(screen.getAllByDisplayValue('待复核')).toHaveLength(5)
  expect(screen.getByDisplayValue('错')).toBe(screen.getByLabelText('第 1 题拼写'))
  fireEvent.click(button('其余全对'))
  expect(button('发布结果').disabled).toBe(false)
})
