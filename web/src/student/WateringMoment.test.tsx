import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../lib/session'
import {
  anchorForSprout,
  claimWateringOnce,
  computeGainedWords,
  resetWateringMemoryForTests,
  visibleFlyingLeaves,
  WATERING_DURATION_MS,
} from '../lib/watering'
import { UnitCompletePage } from './pages'
import { WateringMoment } from './WateringMoment'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetWateringMemoryForTests()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('watering once-only gating & leaf count logic', () => {
  it('claims an event strictly once across memory, reload, and repeated server answers', () => {
    expect(claimWateringOnce('stu-1', 'unit:u1:t1')).toBe(true)
    // Immediate repeat (repeated server answer / re-render)
    expect(claimWateringOnce('stu-1', 'unit:u1:t1')).toBe(false)

    // Simulated full page reload (clears in-memory Set, keeps localStorage)
    resetWateringMemoryForTests()
    expect(claimWateringOnce('stu-1', 'unit:u1:t1')).toBe(false)

    // Different student or different finished part can still play once
    expect(claimWateringOnce('stu-2', 'unit:u1:t1')).toBe(true)
    expect(claimWateringOnce('stu-1', 'unit:u2:t1')).toBe(true)
  })

  it('maps newly gained words to flying leaf count (0 gained = watering without leaves, capped at 3)', () => {
    expect(visibleFlyingLeaves(0)).toBe(0)
    expect(visibleFlyingLeaves(-2)).toBe(0)
    expect(visibleFlyingLeaves(1)).toBe(1)
    expect(visibleFlyingLeaves(2)).toBe(2)
    expect(visibleFlyingLeaves(3)).toBe(3)
    expect(visibleFlyingLeaves(14)).toBe(3)

    expect(computeGainedWords(100, 100)).toBe(0)
    expect(computeGainedWords(100, 106)).toBe(6)
    expect(computeGainedWords(100, 98)).toBe(0)
    expect(computeGainedWords(undefined, undefined, 2)).toBe(2)
  })

  it('uses pot-rim soil for sprout1, ground soil for sprout2, and NO soil + leaf runoff for sprout3', () => {
    expect(anchorForSprout('sprout1', 0).soilPatch?.src).toBe('/art/sprouts/wet-soil.webp')
    expect(anchorForSprout('sprout1', 2).soilPatch?.src).toBe('/art/sprouts/wet-soil-pot.webp')
    expect(anchorForSprout('sprout2', 2).soilPatch?.src).toBe('/art/sprouts/wet-soil.webp')
    expect(anchorForSprout('sprout3', 0).soilPatch).toBeNull()
    expect(anchorForSprout('sprout3', 2).soilPatch).toBeNull()
    expect(anchorForSprout('sprout3', 2).runoff).toBeTruthy()
  })
})

describe('WateringMoment component rendering', () => {
  it('renders zero leaves when gained === 0 and exact N leaves (up to 3) when gained > 0', () => {
    const { rerender } = render(
      <WateringMoment kind="sprout1" stage={2} fromMood="well" gained={0} forceTimeMs={1500} />,
    )
    expect(screen.getByTestId('watering-moment').getAttribute('data-gained-leaves')).toBe('0')
    expect(screen.queryByTestId('watering-leaf-0')).toBeNull()

    rerender(<WateringMoment kind="sprout2" stage={2} fromMood="well" gained={2} forceTimeMs={1500} />)
    expect(screen.getByTestId('watering-moment').getAttribute('data-gained-leaves')).toBe('2')
    expect(screen.getByTestId('watering-leaf-0')).toBeTruthy()
    expect(screen.getByTestId('watering-leaf-1')).toBeTruthy()
    expect(screen.queryByTestId('watering-leaf-2')).toBeNull()

    rerender(<WateringMoment kind="sprout3" stage={4} fromMood="well" gained={12} forceTimeMs={1500} />)
    expect(screen.getByTestId('watering-leaf-0')).toBeTruthy()
    expect(screen.getByTestId('watering-leaf-1')).toBeTruthy()
    expect(screen.getByTestId('watering-leaf-2')).toBeTruthy()
  })

  it('swaps wilted to well in a single frame at t = 1000ms with zero ghosting', () => {
    const { container, rerender } = render(
      <WateringMoment kind="sprout1" stage={2} fromMood="wilting" gained={3} forceTimeMs={990} />,
    )
    const imgsBefore = container.querySelectorAll('.watering-sprout-img')
    expect(imgsBefore).toHaveLength(2)
    expect((imgsBefore[0] as HTMLImageElement).style.opacity).toBe('0')
    expect((imgsBefore[1] as HTMLImageElement).style.opacity).toBe('1')
    expect(screen.getByTestId('watering-moment').getAttribute('data-recovered')).toBe('false')

    rerender(<WateringMoment kind="sprout1" stage={2} fromMood="wilting" gained={3} forceTimeMs={1000} />)
    const imgsAfter = container.querySelectorAll('.watering-sprout-img')
    expect((imgsAfter[0] as HTMLImageElement).style.opacity).toBe('1')
    expect((imgsAfter[1] as HTMLImageElement).style.opacity).toBe('0')
    expect(screen.getByTestId('watering-moment').getAttribute('data-recovered')).toBe('true')
  })

  it('shows final static frame immediately when prefers-reduced-motion: reduce is active', () => {
    const prevMatchMedia = window.matchMedia
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (q: string) => ({
        matches: q.includes('prefers-reduced-motion'),
        media: q,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    })
    try {
      const onDone = vi.fn()
      render(<WateringMoment kind="sprout2" stage={1} fromMood="wilting" gained={3} play onDone={onDone} />)
      const el = screen.getByTestId('watering-moment')
      expect(el.getAttribute('data-playing')).toBe('false')
      expect(el.getAttribute('data-recovered')).toBe('true')
      expect(onDone).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: prevMatchMedia })
    }
  })

  it('UnitCompletePage plays once on fresh completion, recovers wilted garden mood, and does not replay on reload/back', () => {
    vi.spyOn(useSession.getState(), 'loadGarden').mockResolvedValue(null)
    useSession.setState({
      status: 'student',
      student: { id: 's-water-1', userType: 'student', studentNumber: '101', displayName: '林小禾' },
      home: {
        books: [{ bookId: 'b1', bookName: '三上', current: true, wordCounts: { total: 10, notStarted: 0, learning: 0, mastered: 10, dormant: 0, graduated: 0 } }],
        currentBookId: 'b1',
        units: [{ unitId: 'u1', unitTitle: 'Unit 1', status: 'completed', timeSpentMs: 0, wordCounts: { total: 10, notStarted: 0, learning: 0, mastered: 10, dormant: 0, graduated: 0 } }],
        review: { dueCount: 0, completedToday: false },
        relearnCount: 0,
        bookTests: [],
        learningConfig: useSession.getState().config,
      } as never,
      garden: {
        sproutKind: 'sprout1',
        leaves: 312,
        mood: 'wilting',
        drooping: true,
        days: 5,
        lastDay: '2026-12-20',
      } as never,
    })

    const state = { watering: { eventKey: 'unit:u1:self:999', prevMood: 'wilting', gained: 4 } }
    const first = render(
      <MemoryRouter initialEntries={[{ pathname: '/unit/u1/complete', state }]}>
        <Routes>
          <Route path="/unit/:unitId/complete" element={<UnitCompletePage />} />
        </Routes>
      </MemoryRouter>,
    )

    const wm1 = screen.getByTestId('watering-moment')
    expect(wm1.getAttribute('data-playing')).toBe('true')
    expect(wm1.getAttribute('data-gained-leaves')).toBe('3')
    // Garden mood recovered to well immediately for home page sync!
    expect(useSession.getState().garden?.mood).toBe('well')
    expect(useSession.getState().garden?.drooping).toBe(false)
    first.unmount()

    // Reload / returning to the exact same completion route NEVER replays!
    render(
      <MemoryRouter initialEntries={[{ pathname: '/unit/u1/complete', state }]}>
        <Routes>
          <Route path="/unit/:unitId/complete" element={<UnitCompletePage />} />
        </Routes>
      </MemoryRouter>,
    )
    const wm2 = screen.getByTestId('watering-moment')
    expect(wm2.getAttribute('data-playing')).toBe('false')
    expect(WATERING_DURATION_MS).toBe(2250)
  })
})
