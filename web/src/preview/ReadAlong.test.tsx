import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReadAlong } from './ReadAlong'

afterEach(() => {
  cleanup()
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

it('asks only on demand, then keeps a refusal and a manual response separate from voice', async () => {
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
  expect(screen.getByText('我已跟读')).toBeTruthy()
  expect(getUserMedia).toHaveBeenCalledTimes(1)
})
