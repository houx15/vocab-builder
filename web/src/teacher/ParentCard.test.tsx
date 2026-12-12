import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Schemas } from '../lib/api'
import { ParentCard } from './ParentCard'

let teacher = 'teacher-a'
vi.mock('./auth', () => ({
  useTeacherAuth: (selector: (s: unknown) => string) => selector({ session: { user: { id: teacher } } }),
}))

const child: Schemas['DailyStudent'] = {
  studentId: 'student-secret', studentNumber: '000341', displayName: '小禾', groupIds: [], checkinDays: [],
  words: [], studyMs: 0, tasks: [], laterTasks: [], reviewRemaining: 0, reviewDone: 0, relearnCount: 0, dictationEligible: 0,
}
const card = (student = child) => <ParentCard student={student} day="2026-12-12" onClose={() => {}} />
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const edit = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })
const preview = async () => (await screen.findByRole('img', { name: /日报预览/ })).getAttribute('alt')!
const fillText = vi.fn()
const files = vi.fn(() => 'blob:mockURL')

beforeEach(() => {
  teacher = 'teacher-a'
  vi.stubGlobal('Image', class {
    onload = () => {}
    onerror = () => {}
    naturalWidth = 300
    naturalHeight = 300
    set src(_value: string) { queueMicrotask(() => this.onload()) }
  })
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = files
    static revokeObjectURL = vi.fn()
  })
  const context = {
    fillText, beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 22 }),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,YWJj')
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['image'], { type: 'image/png' })))
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('exports the previewed PNG without identifiers, even with no study or assigned tasks', async () => {
  render(card())
  const alt = await preview()
  expect(alt).toContain('0 分钟')
  expect(alt).toContain('0 个')
  expect(alt).toContain('未布置')
  expect(fillText).toHaveBeenCalledWith('今天还没有单词练习记录', expect.anything(), expect.anything(), expect.anything())
  expect(JSON.stringify(fillText.mock.calls)).not.toMatch(/000341|student-secret/)
  expect(screen.queryByText('分享图片')).toBeNull()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe('学习日报-2026-12-12-1.png')
    expect(this.href).toBe('blob:mockURL')
  })
  fireEvent.click(button('保存图片'))
  expect(click).toHaveBeenCalledOnce()
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/png' }))
})

it('renders every word in order exactly once across pages, including long phrases', async () => {
  const words = Array.from({ length: 96 }, (_, i) => `phrase-${i}`)
  words.splice(48, 0, 'phrase-' + 'w'.repeat(60))
  render(card({
    ...child, studyMs: 23000, words, tasks: [
      { id: 'a', title: 'private', kind: 'dictation', done: true, pendingReview: true, overdue: false, started: true },
      { id: 'b', title: 'private', kind: 'unit', done: false, pendingReview: false, overdue: false, started: false },
    ],
  }))
  const first = await preview()
  expect(first).toContain('约 23 秒')
  expect(first).toContain('完成任务 1 / 2')
  expect(first).toContain('1 份待复核')
  expect(first).not.toContain('private')
  expect(button('上一页').disabled).toBe(true)
  for (let i = 0; i < 15 && !button('下一页').disabled; i++) {
    fireEvent.click(button('下一页'))
    await preview()
  }
  expect(button('下一页').disabled).toBe(true)
  expect(fillText.mock.calls.map(([text]) => text).filter(text => text.startsWith('phrase-'))).toEqual(words)
})

it('only invokes system sharing on click, blocking stale downloads during name edits', async () => {
  const share = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { share, canShare: () => true })
  render(card())
  expect(await preview()).toContain('小禾的学习日报')
  edit('学生昵称', '禾苗')
  expect(button('保存图片').disabled).toBe(true)
  expect(await preview()).toContain('禾苗的学习日报')
  fillText.mockClear()
  fireEvent.click(screen.getByLabelText('隐藏昵称'))
  expect(button('分享图片').disabled).toBe(true)
  expect(await preview()).not.toMatch(/小禾|禾苗/)
  expect(JSON.stringify(fillText.mock.calls)).not.toMatch(/小禾|禾苗/)
  expect(share).not.toHaveBeenCalled()
  fireEvent.click(button('分享图片'))
  await waitFor(() => expect(button('分享图片').disabled).toBe(false))
  expect(share).toHaveBeenCalledWith({ files: [expect.objectContaining({ name: '学习日报-2026-12-12-1.png' })] })
})

it('rejects non-images and persists branding alone for the current teacher', async () => {
  const { rerender } = render(card())
  await preview()
  edit('学生昵称', '本次昵称')
  edit('店名', '小禾外语')
  edit('招生文案', '欢迎试听')
  const choose = (file: File) => fireEvent.change(screen.getByLabelText('报名二维码'), { target: { files: [file] } })
  choose(new File(['text'], 'fake.png', { type: 'text/plain' }))
  await screen.findByRole('alert')
  expect(screen.queryByText('移除二维码')).toBeNull()
  choose(new File(['png'], 'code.png', { type: 'image/png' }))
  await screen.findByText('移除二维码')
  expect(localStorage.getItem(localStorage.key(0)!)).not.toMatch(/本次昵称|000341|student-secret/)
  teacher = 'teacher-b'
  rerender(card())
  expect(await preview()).not.toContain('欢迎试听')
  expect(screen.queryByText('移除二维码')).toBeNull()
  teacher = 'teacher-a'
  rerender(card())
  expect(await preview()).toContain('欢迎试听')
  fireEvent.click(button('移除二维码'))
  expect(localStorage.getItem(localStorage.key(0)!)).not.toContain('base64')
  await preview()
})
