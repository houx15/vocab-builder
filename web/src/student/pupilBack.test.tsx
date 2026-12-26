import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { useSession } from '../lib/session'
import { AnswerList } from '../dictation/AnswerList'
import { LoginPage } from './pages'
import { safePupilReturn } from './pupilBack'

const initial = useSession.getState()

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useSession.setState(initial)
})

describe('safePupilReturn (PR #4 HOLD 1)', () => {
  it('blocks path traversal (.. and %2e%2e), backslashes, and non-pupil destinations after normalizing', () => {
    const hostile = [
      '/books/../teacher/data',
      '/books/%2e%2e/teacher/data',
      '/books/%2E%2E/teacher/data',
      '/books/%252e%252e/teacher/data',
      '/unit/../teacher/data',
      '/dictation/../teacher/data',
      '/home/../teacher/login',
      '/books/..//evil.com',
      '/home/../../https%3A%2F%2Fevil.com',
      '//evil.com/home',
      'https://evil.com/home',
      '/home\\@evil.com',
      '/teacher/data',
      '/login',
    ]
    for (const raw of hostile) {
      expect(safePupilReturn(raw, '/home')).toBe('/home')
    }
  })

  it('allows valid normalized pupil routes including /growth and /collection', () => {
    expect(safePupilReturn('/home', '/books')).toBe('/home')
    expect(safePupilReturn('/books/b1/units/u1', '/home')).toBe('/books/b1/units/u1')
    expect(safePupilReturn('/growth?tab=bank', '/home')).toBe('/growth?tab=bank')
    expect(safePupilReturn('/collection', '/home')).toBe('/collection')
  })
})

describe('LoginPage history replacement (PR #4 HOLD 2)', () => {
  it('redirects an already signed-in student straight to /home', async () => {
    useSession.setState({
      student: { id: 's1', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
      garden: {
        leaves: 10, days: 1, streak: 1, stage: 0, drooping: false,
        lastDay: '2026-12-26', sproutKind: 'sprout2', companion: 'peach', mood: 'well',
      },
    })
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/home" element={<p>到了首页</p>} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('到了首页')).toBeTruthy()
  })

  it('replaces /login in history on sign-in so Back does not return to the login form', async () => {
    const login = vi.fn().mockImplementation(async () => {
      useSession.setState({
        student: { id: 's1', displayName: '林知夏', studentNumber: '260301', userType: 'student' },
      })
    })
    useSession.setState({ student: null, login })

    function HomeWithBack() {
      const nav = useNavigate()
      return (
        <div>
          <p>到了开始页</p>
          <button type="button" onClick={() => nav(-1)}>
            后退
          </button>
        </div>
      )
    }

    render(
      <MemoryRouter initialEntries={['/entry', '/login']} initialIndex={1}>
        <Routes>
          <Route path="/entry" element={<p>登录前页</p>} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/start" element={<HomeWithBack />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('学号'), { target: { value: '260301' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'leaf42' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(await screen.findByText('到了开始页')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '后退' }))
    await waitFor(() => expect(screen.getByText('登录前页')).toBeTruthy())
    expect(screen.queryByRole('heading', { name: '学生登录' })).toBeNull()
  })
})

describe('AnswerList direct demo fallback (PR #4 Small 1)', () => {
  it('uses fallback=/books for direct practice dictation', () => {
    render(
      <MemoryRouter initialEntries={['/dictation/demo']}>
        <Routes>
          <Route
            path="/dictation/demo"
            element={
              <AnswerList
                fallback="/books"
                d={{
                  id: 'demo',
                  title: '自由练听写',
                  pace: 'normal',
                  status: 'practice',
                  words: [{ wordId: 'w1', unitId: 'u1', text: 'sunny', zh: '晴朗的', pos: 'adj.' }],
                }}
              />
            }
          />
          <Route path="/books" element={<p>回到自学</p>} />
        </Routes>
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: '返回' })
    expect(link.getAttribute('href')).toBe('/books')
  })
})
