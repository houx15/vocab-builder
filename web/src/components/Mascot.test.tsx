// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Mascot, mascotEncourage, mascotHappy, useMascot } from './Mascot'
import { useAudioActivity } from '../lib/audio'

afterEach(() => {
  cleanup()
  useMascot.getState().react('idle')
  useAudioActivity.setState({ playing: false })
  vi.useRealTimers()
})

it('switches between listening, feedback and idle and keeps the timer alive across unmounts', () => {
  vi.useFakeTimers()
  const { container } = render(<Mascot />)
  const second = render(<Mascot mood="wave" />)
  const mood = () => container.querySelector('[data-mood]')?.getAttribute('data-mood')
  expect(mood()).toBe('idle')
  act(() => useAudioActivity.setState({ playing: true }))
  expect(mood()).toBe('listen')
  act(() => mascotHappy())
  expect(mood()).toBe('happy')
  act(() => mascotEncourage())
  expect(mood()).toBe('encourage')
  second.unmount()
  act(() => vi.advanceTimersByTime(1051))
  expect(mood()).toBe('listen')
  act(() => useAudioActivity.setState({ playing: false }))
  expect(mood()).toBe('idle')
})

it('draws the child’s own companion, scoped per student on a shared tablet', async () => {
  const { useSession } = await import('../lib/session')
  const { chooseCompanion } = await import('../lib/companion')
  const who = (c: HTMLElement) => c.querySelector('[data-companion]')?.getAttribute('data-companion')
  const { container } = render(<Mascot mood="wave" />)
  expect(who(container)).toBe('peach')
  act(() => useSession.setState({ student: { id: 's1' } as never }))
  act(() => chooseCompanion('s1', 'dew'))
  expect(who(container)).toBe('dew')
  act(() => useSession.setState({ student: { id: 's2' } as never }))
  expect(who(container)).toBe('peach')
  act(() => useSession.setState({ student: null as never }))
})

it('on a new device, the companion comes from the server copy', async () => {
  const { useSession } = await import('../lib/session')
  const { container } = render(<Mascot mood="idle" />)
  act(() => useSession.setState({ student: { id: 'fresh-device', companion: 'puff' } as never }))
  expect(container.querySelector('[data-companion]')?.getAttribute('data-companion')).toBe('puff')
  act(() => useSession.setState({ student: null as never }))
})
