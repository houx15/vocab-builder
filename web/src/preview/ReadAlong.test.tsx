import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSession } from '../lib/session'
import { ReadAlong } from './ReadAlong'

afterEach(() => {
  cleanup()
  useSession.setState({ student: null })
  vi.unstubAllGlobals()
})

it('releases the microphone and offers manual marking if the track ends', async () => {
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live' })
  const close = vi.fn()
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } })
  vi.stubGlobal('AudioContext', class {
    resume = async () => {}
    close = close
    createAnalyser = () => ({ getFloatTimeDomainData: vi.fn() })
    createMediaStreamSource = () => ({ connect: vi.fn() })
  })
  const done = vi.fn(), recording = vi.fn()
  render(<ReadAlong text="one" onDone={done} onBeforeRecord={vi.fn()} onRecording={recording} />)
  fireEvent.click(screen.getByText('跟读'))
  await screen.findByText('读好了')
  act(() => { track.dispatchEvent(new Event('ended')) })
  expect(screen.getByText('我已跟读')).toBeTruthy()
  expect(recording).toHaveBeenLastCalledWith(false)
  expect(close).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})

it('asks only on demand and allows trying again after refusal', async () => {
  const getUserMedia = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('AudioContext', class { resume = async () => {}; close = async () => {} })
  const done = vi.fn()
  const props = { text: 'one', onDone: done, onBeforeRecord: vi.fn(), onRecording: vi.fn() }
  const view = render(<ReadAlong {...props} />)
  expect(getUserMedia).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('跟读'))
  fireEvent.click(await screen.findByText('我已跟读'))
  expect(done.mock.calls).toEqual([[]])
  view.rerender(<ReadAlong key="next" {...props} text="two" />)
  expect(screen.getByText('跟读')).toBeTruthy()
  expect(getUserMedia).toHaveBeenCalledTimes(1)
})

it('keeps the microphone available for a counted sentence', () => {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } })
  vi.stubGlobal('AudioContext', class {})
  render(<ReadAlong mark="voice" text="one" onDone={vi.fn()} onRecording={vi.fn()} onBeforeRecord={vi.fn()} />)
  expect(screen.getByText('重录')).toBeTruthy()
})

it('distinguishes missing input and lets the child reconnect without reloading', async () => {
  const devices = Object.assign(new EventTarget(), {
    getUserMedia: vi.fn().mockRejectedValue(new DOMException('', 'NotFoundError')),
  })
  vi.stubGlobal('navigator', { mediaDevices: devices })
  vi.stubGlobal('AudioContext', class { resume = async () => {}; close = async () => {} })
  render(<ReadAlong text="one" onDone={vi.fn()} onRecording={vi.fn()} onBeforeRecord={vi.fn()} />)
  fireEvent.click(screen.getByText('跟读'))
  await screen.findByText('没有麦克风')
  expect(screen.getByText('我已跟读')).toBeTruthy()
  act(() => { devices.dispatchEvent(new Event('devicechange')) })
  fireEvent.click(screen.getByText('跟读'))
  expect(devices.getUserMedia).toHaveBeenCalledTimes(2)
  await screen.findByText('没有麦克风')
})

it('manual confirmation continues once, without counting a previous mark again', () => {
  vi.stubGlobal('navigator', {})
  const next = vi.fn(), done = vi.fn()
  const props = { text: 'one', onDone: done, onNext: next, onRecording: vi.fn(), onBeforeRecord: vi.fn() }
  const view = render(<ReadAlong {...props} />)
  fireEvent.click(screen.getByText('我已跟读'))
  expect(next).toHaveBeenCalledOnce()
  expect(done.mock.calls).toEqual([[]])
  view.rerender(<ReadAlong {...props} mark="manual" />)
  fireEvent.click(screen.getByText('我已跟读'))
  expect(done).toHaveBeenCalledOnce()
  expect(next).toHaveBeenCalledTimes(2)
})

it('ends a suspended audio session without claiming the microphone is missing', async () => {
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live' })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } })
  vi.stubGlobal('AudioContext', class { state = 'suspended'; resume = async () => {}; close = async () => {} })
  const done = vi.fn()
  render(<ReadAlong text="one" onDone={done} onBeforeRecord={vi.fn()} onRecording={vi.fn()} />)
  fireEvent.click(screen.getByText('跟读'))
  await screen.findByText('录音中断')
  expect(screen.getByText('重试')).toBeTruthy()
  expect(track.stop).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})

// T3 and page reading share the recorder. A late permission grant must
// never turn it back on after the child has left or changed accounts.
it.each(['leave', 'logout', 'switch'])('discards the microphone on %s', async action => {
  const student = (id: string) => ({ id, displayName: id, userType: 'student' as const })
  useSession.setState({ student: student('a') })
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), readyState: 'live' })
  const stream = { getTracks: () => [track] }
  let grant!: () => void
  const pending = new Promise(resolve => { grant = () => resolve(stream) })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => pending } })
  vi.stubGlobal('AudioContext', class {
    resume = async () => {}
    close = async () => {}
    createAnalyser = () => ({ getFloatTimeDomainData: vi.fn() })
    createMediaStreamSource = () => ({ connect: vi.fn() })
  })
  const done = vi.fn()
  const view = render(<ReadAlong text="one" onDone={done} onBeforeRecord={vi.fn()} onRecording={vi.fn()} />)
  fireEvent.click(screen.getByText('跟读'))
  if (action === 'leave') view.unmount()
  await act(async () => { grant() })
  if (action !== 'leave') {
    await screen.findByText('读好了')
    act(() => useSession.setState({ student: action === 'switch' ? student('b') : null }))
  }
  expect(track.stop).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})
