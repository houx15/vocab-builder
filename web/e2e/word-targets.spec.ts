import { test, expect } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { labelRegions, readingTurns } from '../src/preview/readingTurns'
import type { PreviewUnit } from '../src/preview/content'

test('each word centre wins over any dialogue on the page', async ({ page }) => {
  const root = process.env.STAGED_BOOKS
  test.skip(!root, 'requires local staged editions')
  const dir = join(root!, 'preview/pep-test/preview')
  await page.addStyleTag({ path: 'src/preview/preview.css' })
  let checked = 0
  for (const book of readdirSync(dir).filter(b => b.startsWith('pep-test-'))) {
    const read = (name: string) => JSON.parse(readFileSync(join(dir, book, name), 'utf8'))
    const units: PreviewUnit[] = read(read('index.json').manifest).units
    const targets = units.flatMap(u => u.sections.flatMap(section => readingTurns(section.sentences).flatMap(s =>
      s.boxes.map(box => ({ box, label: section.kind === 'labels', pageNo: s.pdfPage, id: s.id })))))
    for (const n of new Set(targets.map(t => t.pageNo))) {
      const labels = targets.filter(t => t.pageNo === n && t.label)
      const rects = labelRegions(labels.map(t => t.box))
      labels.forEach((label, index) => { label.box = rects[index] })
      checked += labels.length
    }
    const misses = await page.evaluate(items => {
      const sheet = document.createElement('div')
      sheet.className = 'preview-page'
      sheet.style.width = '360px'
      sheet.style.height = '480px'
      document.body.replaceChildren(sheet)
      const lost: string[] = []
      for (const n of new Set(items.map(i => i.pageNo))) {
        sheet.replaceChildren()
        for (const {box: [x,y,w,h], label, id} of items.filter(t => t.pageNo === n)) {
          const el = document.createElement('button')
          el.className = 'preview-hotspot'
          el.dataset.label = String(label)
          el.dataset.id = id
          el.style.cssText = `box-sizing:border-box;border:0;left:${100*x}%;top:${100*y}%;width:${100*w}%;height:${100*h}%`
          sheet.append(el)
        }
        for (const el of sheet.querySelectorAll<HTMLElement>('[data-label=true]')) {
          const r = el.getBoundingClientRect()
          if (document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)?.getAttribute('data-id') !== el.dataset.id) lost.push(el.dataset.id!)
        }
      }
      return lost
    }, targets)
    expect(misses, book).toEqual([])
  }
  expect(checked).toBeGreaterThan(0)
})
