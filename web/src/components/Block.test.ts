import { describe, expect, it } from 'vitest'
import { spellingChange } from './Block'

describe('spellingChange', () => {
  it('names the dropped letters (wide → wid)', () => {
    expect(spellingChange({ text: 'wid', base: 'wide', role: 'root' })).toBe('去掉 e')
  })
  it('names a doubled letter (big → bigg)', () => {
    expect(spellingChange({ text: 'bigg', base: 'big', role: 'root' })).toBe('双写 g')
  })
  it('is null when the spelling did not change', () => {
    expect(spellingChange({ text: 'tall', role: 'root' })).toBeNull()
    expect(spellingChange({ text: 'tall', base: 'tall', role: 'root' })).toBeNull()
  })
})
