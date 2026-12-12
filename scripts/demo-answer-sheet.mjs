// Local-only. After installing web dependencies + Playwright Chromium:
// node scripts/demo-answer-sheet.mjs data/teacher-demo/answer-sheet.jpg
// Pass the resulting file to vbadmin seed-demo -photo. Do not use a real student's work.
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

const { chromium } = createRequire(new URL('../web/package.json', import.meta.url))('@playwright/test')
const output = process.argv[2]
if (!output || !/\.jpe?g$/i.test(output)) throw Error('Expected a .jpg output path')
const answers = [
  ['name', '名字', 'n.'],
  ['nice', '美好的', 'adj.'],
  ['ear', '耳朵', 'n.'],
  ['hand', '手', 'n.'],
  ['eye', '眼睛', 'n.'],
  ['moth', '嘴巴', 'n.'], // Deliberate omission of u in "mouth".
]
await mkdir(dirname(output), { recursive: true })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1060 } })
  await page.setContent(`<html lang="zh-CN"><meta charset="utf-8"><style>
    body { margin: 68px; background: #fffdf5; color: #334d41; font: 32px sans-serif }
    h1 { font-size: 50px; margin-bottom: 15px } p { margin: 0 0 45px }
    table { width: 100%; border-collapse: collapse }
    th,td { padding: 23px; border: 2px solid #abbdb0; text-align:center }
    th { background: #e5ede5 } td { color:#283d69; font: 44px 'Kaiti SC', 'KaiTi', serif }
    td:first-child { color: #334d41; font: 32px sans-serif }
  </style><h1>单词听写练习</h1><p>模拟答卷 · 仅供教师演示使用</p>
    <table><tr><th>题号</th><th>英文</th><th>中文</th><th>词性</th></tr>
      ${answers.map((row,i) => `<tr><td>${i+1}</td>${row.map(s=>`<td>${s}</td>`).join('')}</tr>`).join('')}
    </table></html>`)
  await page.screenshot({ type: 'jpeg', quality: 92, path: output, fullPage: true })
} finally {
  await browser.close()
}
