// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAudioActivity } from '../lib/audio'
import { useSession } from '../lib/session'
import { Mascot, mascotEncourage, mascotHappy, useMascot } from './Mascot'

afterEach(() => {
  cleanup()
  useMascot.getState().react('idle')
  useAudioActivity.setState({ playing: false })
  useSession.setState({ student: null, garden: null })
  vi.useRealTimers()
})

it('switches between listening (think), happy (glad), encourage (comfort) and idle cleanly', () => {
  vi.useFakeTimers()
  const { container } = render(<Mascot />)
  const second = render(<Mascot mood="wave" />)
  const mood = () => container.querySelector('[data-mood]')?.getAttribute('data-mood')
  const pose = () => container.querySelector('[data-pose]')?.getAttribute('data-pose')
  expect(mood()).toBe('idle')
  expect(pose()).toBe('glad')
  act(() => useAudioActivity.setState({ playing: true }))
  expect(mood()).toBe('listen')
  expect(pose()).toBe('think')
  act(() => mascotHappy())
  expect(mood()).toBe('happy')
  expect(pose()).toBe('glad')
  act(() => mascotEncourage())
  expect(mood()).toBe('encourage')
  expect(pose()).toBe('comfort')
  second.unmount()
  act(() => vi.advanceTimersByTime(1051))
  expect(mood()).toBe('listen')
  act(() => useAudioActivity.setState({ playing: false }))
  expect(mood()).toBe('idle')
})

it('renders the pupil’s own chosen sprout lesson pose from garden state', () => {
  const { container } = render(<Mascot mood="encourage" />)
  expect(container.querySelector('[data-sprout]')?.getAttribute('data-sprout')).toBe('sprout2')
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/art/sprouts/s2-comfort.webp')

  act(() =>
    useSession.setState({
      garden: {
        leaves: 120,
        days: 3,
        streak: 2,
        stage: 1,
        drooping: false,
        lastDay: '2026-12-26',
        sproutKind: 'sprout3',
        companion: 'peach',
        mood: 'well',
      },
    }),
  )
  expect(container.querySelector('[data-sprout]')?.getAttribute('data-sprout')).toBe('sprout3')
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/art/sprouts/s3-comfort.webp')
})

it('supports explicit sprout prop override for all three sprouts', () => {
  const { container } = render(<Mascot sprout="sprout1" mood="think" />)
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/art/sprouts/s1-think.webp')
})
