import { expect, it } from 'vitest'
import { helpAfter } from './blockHints'

it('gives the sound after one miss and shines the tile after two', () => {
  expect([0, 1, 2, 5].map(helpAfter)).toEqual([null, 'sound', 'shine', 'shine'])
})
