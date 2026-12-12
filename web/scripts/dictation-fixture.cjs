// A synthetic test input for vbadmin dictation-bench. Contains no student data.
// Keep the intended spelling separate from the literal transcription.
const { chromium } = require('@playwright/test')
const fs = require('node:fs/promises')
const path = require('node:path')

const answers = [
  ['sheep', 'sheap', '绵羊', 'n.'],
  ['ship', 'ship', '船', 'n.'],
  ['red panda', 'redpanda', '小熊猫', 'n.'],
  ["o'clock", 'oclock', '点钟', 'adv.'],
  ['banana', '', '', ''],
  ['colour', 'color', '颜色', 'n.', ['color']],
  ['Miss', 'miss', '小姐', 'n.'],
  ["o'clock", "o’clock", '点钟', 'adv.'],
  ['apple', 'applle', '苹果', 'n.'],
  ['purple', 'purple', '紫色', 'n.'],
]
async function run() {
  const folder = path.resolve(__dirname, '../../data/dictation-fixture/synthetic')
  await fs.mkdir(folder, {recursive:true})
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    const jpeg = await page.evaluate(lines => {
      const canvas = document.createElement('canvas')
      canvas.width = 920
      canvas.height = 900
      const g = canvas.getContext('2d')
      g.fillStyle = '#fffffc'
      g.fillRect(0, 0, canvas.width, canvas.height)
      g.fillStyle = '#214274'
      g.strokeStyle = '#b7c4d3'
      g.font = 'italic 40px serif'
      lines.forEach(([en, zh, pos],i) => {
        const y=67+84*i
        g.fillText((i+1)+'.',36,y)
        g.fillText(en,125,y)
        g.fillText(zh,485,y)
        g.fillText(pos,745,y)
        g.beginPath()
        g.moveTo(28,y+14)
        g.lineTo(880,y+14)
        g.stroke()
      })
      return canvas.toDataURL('image/jpeg',0.93).split(',')[1]
    }, answers.map(a => a.slice(1,4)))
    const key = answers.map(([text,,,,variants],i) => ({n:i+1,text,variants}))
    const truth = answers.map(([,en,zh,pos],i) => ({n:i+1,en,zh,pos}))
    await fs.writeFile(path.join(folder,'photo-1.jpg'),Buffer.from(jpeg,'base64'))
    await fs.writeFile(path.join(folder,'key.json'),JSON.stringify(key,null,2))
    // Simulate one unwanted spell correction and one request for human review.
    const offline = truth.map(row => ({...row, en:row.n===1?'sheep':row.en, unclear:row.n===5}))
    await fs.writeFile(path.join(folder,'reader.json'),JSON.stringify(offline,null,2))
    await fs.writeFile(path.join(folder,'truth.json'),JSON.stringify(truth,null,2))
  } finally {
    await browser.close()
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
