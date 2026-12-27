import { expect, it } from 'vitest'
import { ruledSheet } from './sheetGeometry'

function sheet(print = false) {
  const w = 720,
    h = 540
  const pixels = new Uint8Array(w * h).fill(240)
  const rect = (x: number, y: number, width: number, height: number, color = 20) => {
    for (let row = y; row < y + height; row++) pixels.fill(color, row * w + x, row * w + x + width)
  }
  for (let i = 0; i <= 3; i++) {
    rect(21 + i * 226, 110, 2, 375)
    rect(21, 110 + i * 125, 678, 2)
    if (print && i < 3) for (let x = 21; x < 695; x += 12) rect(x, 180 + i * 125, 4, 1)
    if (i < 3) for (let j = 0; j < 3; j++) rect(30 + j * 226, 118 + i * 125, 6, 10)
  }
  if (print) for (const x of [0, 705]) for (const y of [90, 491]) rect(x, y, 15, 15)
  return { pixels, rect, locate: (count = 9) => ruledSheet(pixels, w, h, count) }
}

it('maps a numbered grid, rejecting partial pages and unrelated counts', () => {
  const { locate, rect } = sheet()
  const result = locate()
  expect(result?.cells).toHaveLength(9)
  expect(result?.cells[4][1].x).toBeCloseTo(344, 0)
  expect(locate(15)).toBeUndefined()
  rect(0, 0, 720, 125, 240)
  expect(locate()).toBeUndefined()
  expect(ruledSheet(new Uint8Array(40000), 200, 200, 9)).toBeUndefined()
})
it('uses print corners despite writing guides and omits unused cells', () => {
  const { locate, rect } = sheet(true)
  expect(locate(8)?.cells).toHaveLength(8)
  rect(0, 0, 20, 110, 240)
  expect(locate()).toBeUndefined()
})

it('turns inverted numbered sheets around and rejects uncertain direction', () => {
  const { pixels, rect, locate } = sheet(true)
  pixels.reverse()
  expect(locate()?.angle).toBe(180)
  pixels.reverse()
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) rect(30 + j * 226, 118 + i * 125, 6, 10, 240)
  expect(locate()).toBeUndefined()
  rect(4, 94, 8, 8, 240)
  expect(locate()?.angle).toBe(0)
})
it('rejects extra complete row borders', () => {
  const { rect, locate } = sheet(true)
  for (let i = 0; i < 3; i++) rect(21, 172 + i * 125, 678, 2)
  expect(locate()).toBeUndefined()
})
