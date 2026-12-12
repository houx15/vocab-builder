import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSession } from '../lib/session'
import { useMicRecorder } from './recorder'

const stop = vi.fn()
const stream = { getTracks: () => [{ stop }] }
const getUserMedia = vi.fn()
const revoke = vi.fn()
const student = (id: string) => ({ id, displayName: id, userType: 'student' as const })

beforeEach(() => {
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:reading'
    static revokeObjectURL = revoke
  })
  vi.stubGlobal('MediaRecorder', class {
    stream = stream
    state = 'inactive'
    onstop?: () => void
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; this.onstop?.() }
  })
  useSession.setState({ student: student('a') })
})

afterEach(() => {
  useSession.setState({ student: null })
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('stops a microphone granted after leaving the exercise', async () => {
  const { result, unmount } = renderHook(() => useMicRecorder())
  let grant!: () => void
  getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = () => resolve(stream) }))
  const pending = result.current.start('s', vi.fn())
  unmount()
  grant()
  expect(await pending).toBe(false)
  expect(stop).toHaveBeenCalledOnce()
})

it('releases the mic on stop and revokes the local recording when the student changes', async () => {
  const { result, unmount } = renderHook(() => useMicRecorder())
  const recorded = vi.fn()
  getUserMedia.mockResolvedValueOnce(stream)
  await act(async () => { await result.current.start('s', recorded) })
  act(() => result.current.stop())
  expect(stop).toHaveBeenCalledOnce()
  expect(recorded).toHaveBeenCalledWith('blob:reading')
  expect(revoke).not.toHaveBeenCalled()
  useSession.setState({ student: student('b') })
  expect(revoke).toHaveBeenCalledWith('blob:reading')
  unmount()
})

it('discards an unfinished recording on logout', async () => {
  const { result, unmount } = renderHook(() => useMicRecorder())
  const recorded = vi.fn()
  getUserMedia.mockResolvedValueOnce(stream)
  await act(async () => { await result.current.start('s', recorded) })
  useSession.setState({ student: null })
  expect(stop).toHaveBeenCalledOnce()
  expect(recorded).not.toHaveBeenCalled()
  unmount()
})
