import { ctx, OUT } from './qa-b-lib.tmp.mjs'
const { page, shot, done, text } = await ctx('teacher')
await page.goto('/teacher/classes/6f01d230-5eae-431f-9431-cbbf073a7ff5/credentials/81b42278-2dec-4726-99df-73356c7c4a34'); await page.waitForTimeout(1000)
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '下载 CSV' }).click()])
await dl.saveAs(OUT + '/creds.csv'); console.log('dl name', dl.suggestedFilename())
await page.emulateMedia({ media: 'print' }); await shot('t23-credsheet-print')
await page.pdf({ path: OUT + '/creds.pdf', format: 'A4' }).catch(e=>console.log('pdf err', e.message))
await done()
