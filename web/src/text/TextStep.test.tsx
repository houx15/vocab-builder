import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ContentPackSchema } from '../gen/content.zod'
import { useSession } from '../lib/session'
import { TextStep } from './TextStep'
import { tokensFor } from './tokens'

const packs = import.meta.glob('../../../content/tb1/tb1-g3a-u1/pack.*.json', { eager: true, import: 'default' })
const pack = ContentPackSchema.parse(Object.values(packs)[0])

describe('text tokens', () => {
  it('matches target words case-insensitively and keeps punctuation', () => {
    const s = pack.texts[0].sentences[2] // "The cats are jumping!"
    const toks = tokensFor(pack, s)
    expect(toks.map((t) => t.core)).toEqual(['The', 'cats', 'are', 'jumping'])
    expect(toks[0].wordId).not.toBeNull()
    expect(toks[3].trail).toBe('!')
    expect(toks[3].timing).not.toBeNull()
  })
})

describe('TextStep renders every kind for every text', () => {
  for (const text of pack.texts)
    for (const kind of ['T1', 'T2', 'T3', 'T4'] as const)
      it(`${text.id} ${kind}`, () => {
        const { unmount } = render(<TextStep pack={pack} text={text} kind={kind} onDone={() => {}} />)
        unmount()
      })

  it('T1 accepts any target once, only charging the specific hint', () => {
    const record = vi.spyOn(useSession.getState(), 'record').mockImplementation(() => {})
    const text = pack.texts[0]
    const { container, unmount } = render(<TextStep pack={pack} text={text} kind="T1" onDone={() => {}} />)
    fireEvent.click(screen.getByText('找一找'))
    expect(screen.queryByText('农场')).toBeNull()
    fireEvent.click(screen.getAllByText('The')[0])
    expect(record).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByText('sheep')[0])
    fireEvent.click(screen.getAllByText('sheep')[0])
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).toMatchObject({ correct: true, activity: 'T1_find' })
    fireEvent.click(screen.getByText('提示'))
    expect(screen.getByText('农场')).toBeTruthy()
    fireEvent.click(screen.getByText('farm'))
    expect(record.mock.calls[1][0]).toMatchObject({ correct: false, hintsUsed: 1 })
    for (let i = 0; i < pack.words.length && !screen.queryByText('全部找到啦！'); i++) {
      fireEvent.click(container.querySelector('[data-qa-next]')!)
    }
    expect(screen.getByText('全部找到啦！')).toBeTruthy()
    unmount()
    record.mockRestore()
  })
})
