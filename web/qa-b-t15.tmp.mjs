import { ctx, OUT } from './qa-b-lib.tmp.mjs'
import fs from 'node:fs'
const tag = process.argv[2]; const which = (process.argv[3] || 'qa001,qa002,qa003,qa004').split(',')
const ids = Object.fromEntries(fs.readFileSync(OUT + '/ids.txt', 'utf8').trim().split('\n').map(l => l.split(' ')))
const { page, shot, done, text } = await ctx('teacher')
for (const sn of which) {
  await page.goto(`/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/students/${ids[sn]}`); await page.waitForTimeout(1500)
  await shot(`sd-${tag}-${sn}`); console.log('=====', sn, '\n', (await text()).split('退出').slice(1).join('退出'))
}
await done()
