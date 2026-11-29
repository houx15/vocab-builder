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
