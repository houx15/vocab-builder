import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { ContentPackSchema } from '../gen/content.zod'
import { MOCK_CONFIG } from './session'
import { groupsOf } from '../learn/plan'
import { assetTiers } from './prefetch'
import { assetUrl } from './content'

const dir = resolve(__dirname, '../../../content/tb1/tb1-g3a-u1')
const pack = ContentPackSchema.parse(JSON.parse(readFileSync(resolve(dir, readdirSync(dir).find((f) => f.startsWith('pack.'))!), 'utf8')))
const groups = groupsOf(pack, MOCK_CONFIG)

it('a fresh start needs only the first group (plus phoneme sounds) before the unit opens', () => {
  const [first, rest] = assetTiers(pack, groups, undefined)
  const g0 = groups[0]
  expect(first).toEqual(expect.arrayContaining(g0.map((w) => assetUrl(w.audio))))
  for (const w of groups[1] ?? []) expect(first).not.toContain(assetUrl(w.audio))
  expect(first).toEqual(expect.arrayContaining(Object.values(pack.phonemeAudio).map(assetUrl)))
  // together they cover the whole unit, without duplicates
  const all = new Set([...first, ...rest])
  expect(all.size).toBe(first.length + rest.length)
  for (const t of pack.texts) for (const s of t.sentences) expect(all.has(assetUrl(s.audio))).toBe(true)
})

it('resuming in a later group or in a text loads that part first', () => {
  const last = groups[groups.length - 1]
  const [inGroup] = assetTiers(pack, groups, { k: 'S3', w: last[0].id, g: groups.length - 1 })
  expect(inGroup).toContain(assetUrl(last[0].audio))
  const text = pack.texts[0]
  const [inText, rest] = assetTiers(pack, groups, { k: 'T3', t: text.id })
  expect(inText).toContain(assetUrl(text.sentences[0].audio))
  expect(rest).toContain(assetUrl(groups[0][0].audio))
})
