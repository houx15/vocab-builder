import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api'
import * as content from '../lib/content'
import { queuePaper, resetOutboxForTests } from '../lib/outbox'
import { useSession } from '../lib/session'
import { DEMO_ID, readProgress, readingsFor, writeProgress, type Sheet } from './practice'
import { MAX_BYTES, photoBase64 } from './photo'

const sheet: Sheet = {
  id: 'd1', pace: 'fast', title: '农场',
  words: [
    { unitId: 'u1', wordId: 'sun', text: 'sun', zh: '太阳', pos: 'n.' },
    { unitId: 'u2', wordId: 'cat', text: 'cat', zh: '猫', pos: 'n.' },
  ],
}

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('local listening progress', () => {
  const inProgress = { stage: 'listen', pos: 1, pace: 'slow' } as const
  it('uses the teacher pace on first open, then restores pace and position only for this child and order', () => {
    const initial = { stage: 'start', pos: 0, pace: 'fast' }
    expect(readProgress('alice', sheet.id, sheet)).toEqual(initial)
    writeProgress('alice', sheet, inProgress)
    expect(readProgress('alice', sheet.id, sheet)).toEqual(inProgress)
    expect(readProgress('bob', sheet.id, sheet)).toEqual(initial)
    expect(readProgress('alice', 'd2', sheet)).toEqual(initial)
    expect(readProgress('alice', sheet.id, { ...sheet, words: [...sheet.words].reverse() })).toEqual(initial)
    writeProgress('alice', sheet, null)
    expect(readProgress('alice', sheet.id, sheet)).toEqual(initial)
  })

  it('never restores an answer key for homework or a photo form for practice', () => {
    const demo = { ...sheet, id: DEMO_ID }
    for (const stage of ['photos', 'result'] as const) {
      const done = { stage, pos: 2, pace: 'normal' } as const
      writeProgress('alice', sheet, done)
      writeProgress('alice', demo, done)
      expect(readProgress('alice', sheet.id, sheet).stage).toBe(stage === 'photos' ? stage : 'start')
      expect(readProgress('alice', demo.id, demo).stage).toBe(stage === 'result' ? stage : 'start')
    }
  })

  it('rejects out-of-range positions and survives disabled storage', () => {
    for (const pos of [-1, 0.5, 2, 100]) {
      writeProgress('alice', sheet, { ...inProgress, pos })
      expect(readProgress('alice', sheet.id, sheet).stage).toBe('start')
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(() => writeProgress('alice', sheet, inProgress)).not.toThrow()
  })
})

it('keeps the assigned order while loading each pack once and includes a homophone example', async () => {
  const load = vi.spyOn(content, 'loadPack').mockImplementation(async (id) => ({
    words: sheet.words.filter((w) => w.unitId === id).map((w) => ({
      id: w.wordId, audio: w.text + '.mp3', example: { audio: 'example.mp3' },
    })),
  } as unknown as content.Pack))
  const items = await readingsFor([sheet.words[1], sheet.words[0], sheet.words[1]])
  expect(load).toHaveBeenCalledTimes(2)
  expect(items.map((r) => r.audio)).toEqual(['/content/cat.mp3', '/content/sun.mp3', '/content/cat.mp3'])
  expect(items[0].sentenceAudio).toBeNull()
  expect(items[1].sentenceAudio).toBe('/content/example.mp3')
  await expect(readingsFor([{ ...sheet.words[0], wordId: 'missing' }])).rejects.toThrow()
})

describe('photo hand-in', () => {
  it('sends plain base64 JPEG bytes without a data URL prefix and rejects invalid sizes and types', async () => {
    await expect(photoBase64(new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' }))).resolves.toBe('/9j/2Q==')
    await expect(photoBase64(new Blob([new Uint8Array(MAX_BYTES + 1)], { type: 'image/jpeg' }))).rejects.toThrow()
    await expect(photoBase64(new Blob(['abc'], { type: 'image/png' }))).rejects.toThrow()
  })


  it('keeps a different published upload distinct from a retry and retains transient failures', async () => {
    const original = useSession.getState()
    useSession.setState({ student: { id: 'test' } as NonNullable<typeof original.student>, loadGarden: async () => null, loadHome: async () => null })
    try {
      const post = vi.spyOn(api, 'POST').mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ error: { code: 'already_published' }, response: new Response(null, { status: 409 }) })
      const submit = () => queuePaper('test', sheet.id, { kind: 'dictation_photos', photos: ['abc'] })
      expect((await submit()).confirmed).toBeFalsy()
      expect(post).toHaveBeenCalledTimes(1)
      expect((await submit()).error?.code).toBe('already_published')
    } finally {
      await resetOutboxForTests()
      useSession.setState(original)
    }
  })
})
