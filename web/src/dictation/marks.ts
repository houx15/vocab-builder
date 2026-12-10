import type { GradedItem } from './mock'

/**
 * Where each answer is on the photo (design §7, "marks on the photo"). Boxes are normalised to
 * 0–1000 on both axes of the photo, the way the readers return them; with the printed template
 * the server computes them from the corner markers instead.
 */
export type Rect = [x0: number, y0: number, x1: number, y1: number]
export interface AnswerBoxes { n: number; box: Rect; en: Rect; zh: Rect; pos: Rect }
export interface SheetPhoto { url: string; width: number; height: number; answers: AnswerBoxes[] }

/**
 * LAYOUT ROUND ONLY: draws a filled-in grid sheet in a handwriting-like font, as a stand-in for the
 * child's photo, and records where it wrote each answer.
 */
export function drawMockPhoto(items: GradedItem[]): SheetPhoto {
  const cols = 3, W = 1200, margin = 40, boxW = (W - margin * 2) / cols, boxH = 190
  const rows = Math.ceil(items.length / cols)
  const H = margin * 2 + 90 + rows * boxH
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  g.fillStyle = '#fbfaf4'
  g.fillRect(0, 0, W, H)
  g.fillStyle = '#222'
  g.font = '600 34px "PingFang SC", sans-serif'
  g.fillText('听写', margin, margin + 40)
  const top = margin + 90
  const hand = (size: number) => `${size}px "Comic Sans MS", "Chalkboard SE", "Kaiti SC", "STKaiti", cursive`
  const norm = (x0: number, y0: number, x1: number, y1: number): Rect => [x0 / W * 1000, y0 / H * 1000, x1 / W * 1000, y1 / H * 1000]
  const answers: AnswerBoxes[] = []
  items.forEach((x, i) => {
    const bx = margin + (i % cols) * boxW, by = top + Math.floor(i / cols) * boxH
    g.strokeStyle = '#6b7685'
    g.lineWidth = 2
    g.strokeRect(bx, by, boxW, boxH)
    g.setLineDash([6, 6])
    g.beginPath(); g.moveTo(bx + 14, by + 110); g.lineTo(bx + boxW - 14, by + 110); g.stroke()
    g.setLineDash([])
    g.fillStyle = '#555'
    g.font = '22px sans-serif'
    g.fillText(String(x.n), bx + 10, by + 28)
    // the child's writing (what the reader "saw"), a little uneven
    g.fillStyle = '#1f3a7a'
    const jitter = ((i * 37) % 9) - 4
    g.font = hand(46)
    const en = x.readEn
    const enW = en ? g.measureText(en).width : 120
    const enX = bx + boxW / 2 - enW / 2 + jitter, enY = by + 95
    if (en) {
      if (x.spelling === 'unclear') g.filter = 'blur(1.5px)'
      g.fillText(en, enX, enY)
      g.filter = 'none'
    }
    g.font = hand(34)
    const zhX = bx + 26, zhY = by + 160
    const zhW = x.readZh ? g.measureText(x.readZh).width : 90
    if (x.readZh) g.fillText(x.readZh, zhX, zhY)
    const posW = x.readPos ? g.measureText(x.readPos).width : 60
    const posX = bx + boxW - 30 - posW
    if (x.readPos) g.fillText(x.readPos, posX, zhY)
    answers.push({
      n: x.n,
      box: norm(bx, by, bx + boxW, by + boxH),
      en: norm(enX - 6, enY - 44, enX + enW + 6, enY + 10),
      zh: norm(zhX - 8, zhY - 34, zhX + zhW + 8, zhY + 10),
      pos: norm(posX - 8, zhY - 34, posX + posW + 8, zhY + 10),
    })
  })
  return { url: c.toDataURL('image/jpeg', 0.9), width: W, height: H, answers }
}
