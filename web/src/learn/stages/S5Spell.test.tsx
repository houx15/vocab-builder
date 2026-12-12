import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ContentPackSchema } from '../../gen/content.zod'
import { useSession } from '../../lib/session'
import { S5Spell } from './S5Spell'

const packs = import.meta.glob('../../../../content/tb1/tb1-g3a-u1/pack.*.json', { eager: true, import: 'default' })
const pack = ContentPackSchema.parse(Object.values(packs)[0])
const original = useSession.getState().record

afterEach(() => {
  cleanup()
  useSession.setState({ record: original })
})

it('lets a child retype immediately without duplicate hints or losing the new answer', () => {
  const record = vi.fn()
  useSession.setState({ record })
  const word = pack.words.find((w) => w.text === 'sheep')!
  render(<S5Spell pack={pack} word={word} onDone={() => {}} />)
  const press = (key: string) => fireEvent.keyDown(window, { key })
  press('z')
  press('Enter')
  press('Enter')
  for (const ch of word.text) press(ch)
  press('Enter')
  expect(record).toHaveBeenCalledTimes(1)
  expect(record).toHaveBeenCalledWith(expect.objectContaining({
    activity: 'S5_spell', correct: false, hintsUsed: 1, answer: 'z', errorBlockIndex: 0,
  }))
  expect(screen.getByText(/拼对啦/)).toBeTruthy()
})
