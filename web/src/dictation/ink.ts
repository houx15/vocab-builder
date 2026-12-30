export type Rect = { x: number; y: number; width: number; height: number; page: number }

export function overlaps(a: Rect, b: Rect) {
  if (a.page !== b.page) return 0
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.max(0, w) * Math.max(0, h) / (a.width * a.height)
}

// All measurements use thousandths of the unrotated sheet, not screen pixels.
export function tickBox(word: Rect, occupied: Rect[], aspect: number) {
  for (const factor of [0.82, 0.62, 0.45]) {
    const height = Math.min(58, word.height * factor)
    const width = height * 1.15 / aspect
    const right = word.x + word.width
    for (const [x,y] of [
      [right + 4, word.y + (word.height-height)*.38],
      [Math.min(997-width,right-width*.35), word.y-height-3],
      [word.x-width-4, word.y + (word.height-height)/2],
      [Math.min(997-width,right-width), word.y+word.height+2],
    ]) {
      const box = {x,y,width,height,page:word.page}
      if (x >= 0 && y >= 0 && x+width <= 1000 && y+height <= 1000 && occupied.every(b=>!overlaps(box,b))) return box
    }
  }
  return null
}

export function missingBox(word: Rect, line: Rect | undefined, aspect: number) {
  const height = (line?.height ?? word.height)*.83
  const width = height/aspect
  return {page:word.page, x:Math.max(2, line ? line.x-width-4 : word.x),
    y:Math.min(998-height,line?.y ?? word.y+word.height+7), width, height}
}

// Place the appeal beside the writing, leaving the line underneath for its meaning.
export function appealBox(word: Rect, occupied: Rect[], aspect: number, length: number) {
  const height = Math.min(0.65 * word.height, 22 * aspect)
  const width = (length + 1) * height / aspect
  const right = word.x + word.width + 9
  for (const [x, y] of [
    [right, word.y],
    [right, word.y - height - 4],
    [word.x - width - 7, word.y],
    [Math.min(right - width, 998 - width), word.y - word.height - height - 5],
  ]) {
    const box = { x, y, width, height, page: word.page }
    if (x >= 0 && x + width <= 1000 && y >= 0 && y + height <= 1000 && occupied.every(b => !overlaps(box, b))) return box
  }
  return null
}
