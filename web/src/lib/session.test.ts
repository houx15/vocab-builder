import { afterEach, expect, it, vi } from 'vitest'
import { api } from './api'
import { DEFAULT_CONFIG, forgetStudent, useSession } from './session'

const student = (id: string) => ({ id, userType: 'student' as const, displayName: id })
const home = (currentBookId: string) => ({
  data: { currentBookId, learningConfig: { ...DEFAULT_CONFIG, attemptsBatchMax: 200 } },
  response: new Response(),
})

afterEach(() => {
  vi.restoreAllMocks()
  forgetStudent()
  localStorage.clear()
})

it('a late home response cannot roll back the current book or overwrite its offline copy', async () => {
  useSession.setState({ student: student('alice') })
  let finish!: () => void
  const get = vi.spyOn(api, 'GET')
  get.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(home('old')) }))
  const old = useSession.getState().loadHome()
  get.mockResolvedValueOnce(home('new'))
  await useSession.getState().loadHome()
  finish()
  expect(await old).toBeNull()
  expect(useSession.getState().home?.currentBookId).toBe('new')
  get.mockRejectedValue(new Error('offline'))
  expect((await useSession.getState().loadHome())?.currentBookId).toBe('new')
})

it('changing students invalidates late responses and prevents offline fallback to the previous home', async () => {
  useSession.setState({ student: student('alice') })
  const get = vi.spyOn(api, 'GET')
  get.mockResolvedValueOnce(home('alice-book'))
  await useSession.getState().loadHome()
  let finish!: () => void
  get.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(home('late')) }))
  const old = useSession.getState().loadHome()
  forgetStudent()
  useSession.setState({ student: student('bob') })
  finish()
  expect(await old).toBeNull()
  get.mockRejectedValueOnce(new Error('offline'))
  expect(await useSession.getState().loadHome()).toBeNull()
  expect(useSession.getState().home).toBeNull()
  expect(useSession.getState().homeError).toBe(true)
})
