import { describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ContentPackSchema } from '../gen/content.zod'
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

  it('T1 picture quest: wrong word does not advance, right word does', async () => {
    const text = pack.texts[0]
    render(<TextStep pack={pack} text={text} kind="T1" onDone={() => {}} />)
    fireEvent.click(screen.getByText(/看图找词/))
    // first quest = first non-sight target word in reading order: "farm" (农场)
    expect(screen.getByText('农场')).toBeTruthy()
    expect(screen.getByText(/第 1 \/ /)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByText('sheep'))
    })
    expect(screen.getByText(/第 1 \/ /)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByText('farm'))
    })
    expect(await screen.findByText(/第 2 \/ /, {}, { timeout: 3000 })).toBeTruthy()
  })
})
