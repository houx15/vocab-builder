import type { Schemas } from '../lib/api'

type Box = Schemas['PaperBox']
export type Layout = { unnumbered: boolean; angle: number; cells: [number, Box][] }

// Coordinates are measured in thousandths after rotating around the image centre.
// Use only full, regularly ruled sheets. An arbitrary notebook, a cropped grid or
// multiple unnumbered pages don't establish which item belongs in the first cell.
export function findSheet(image: HTMLImageElement, count: number): Layout | undefined {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 720 / Math.max(image.naturalWidth, image.naturalHeight))
  const w = (canvas.width = Math.round(image.naturalWidth * scale))
  const h = (canvas.height = Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx || Math.min(w, h) < 120) return
  ctx.drawImage(image, 0, 0, w, h)
  const pixels = ctx.getImageData(0, 0, w, h).data
  const gray = new Uint8Array(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = pixels[4 * i + 1]
  return ruledSheet(gray, w, h, count)
}

export function ruledSheet(gray: Uint8Array, w: number, h: number, count: number): Layout | undefined {
  const forward = upright(gray, w, h, count)
  if (forward) return forward
  const backward = upright(gray.slice().reverse(), w, h, count)
  if (backward) return { ...backward, angle: backward.angle + 180 }
}

function upright(gray: Uint8Array, w: number, h: number, count: number): Layout | undefined {
  const rows = Math.ceil(count / 3)
  if (rows < 1) return
  // A thin dark ridge has lighter paper on either side. Project these pixels
  // onto both axes, choosing the angle that concentrates them into straight lines.
  const vertical: number[] = [],
    horizontal: number[] = []
  for (let y = 9; y < h - 9; y++)
    for (let x = 9; x < w - 9; x++) {
      const i = y * w + x,
        limit = gray[i] + Math.max(6, gray[i] * 0.055)
      if (gray[i - 9] > limit && gray[i + 9] > limit) vertical.push(x - w / 2, y - h / 2)
      if (gray[i - 9 * w] > limit && gray[i + 9 * w] > limit) horizontal.push(x - w / 2, y - h / 2)
    }
  if (vertical.length < h * 2 || horizontal.length < w * 2 || vertical.length + horizontal.length > w * h) return
  function project(points: number[], length: number, a: number, b: number) {
    const bins = new Uint16Array(length)
    for (let i = 0; i < points.length; i += 2) {
      const pos = Math.round(length / 2 + a * points[i] + b * points[i + 1])
      if (pos >= 0 && pos < length) bins[pos]++
    }
    return bins
  }
  let best = 0,
    angle = 0
  for (let t = -24; t <= 24; t++) {
    const rad = (t * Math.PI) / 360,
      c = Math.cos(rad),
      s = Math.sin(rad)
    let score = 0
    for (const bins of [project(vertical, w, c, -s), project(horizontal, h, s, c)]) {
      for (const n of bins) score += n * n
    }
    if (score > best) {
      best = score
      angle = t / 2
    }
  }
  const rad = (angle * Math.PI) / 180,
    c = Math.cos(rad),
    s = Math.sin(rad)
  const xs = project(vertical, w, c, -s),
    ys = project(horizontal, h, s, c)
  const x = edges(xs, 3, h * 0.31) ?? edges(xs, 3, h * 0.24)
  if (!x) return
  // The app prints 16px fiducials in a 22px margin. Their centres are
  // 14px outside the grid. Verify all four, plus each internal row line,
  // so dashed writing guides cannot be mistaken for separate questions.
  const margin = ((x[3] - x[0]) * 14) / 716
  function corner(px: number, py: number) {
    let n = 0,
      centre = false
    for (const dx of [-0.4, 0, 0.4])
      for (const dy of [-0.4, 0, 0.4]) {
        const u = px - w / 2 + dx * margin,
          v = py - h / 2 + dy * margin
        const a = Math.round(w / 2 + c * u + s * v),
          b = Math.round(h / 2 + c * v - s * u)
        if (a >= 0 && a < w && b >= 0 && b < h && gray[b * w + a] < 100) {
          n++
          if (dx === 0 && dy === 0) centre = true
        }
      }
    return centre && n >= 5 ? 1 : !centre && n >= 5 ? 2 : 0
  }
  const bounds: number[] = []
  for (let i = 1; i < h; i++) {
    if (ys[i] > w * 0.18 && (bounds.length === 0 || i - bounds[bounds.length - 1] > 5)) bounds.push(i)
  }
  const top = bounds.find((i) => corner(x[0] - margin, i - margin) && corner(x[3] + margin, i - margin))
  const bottom = bounds.find((i) => corner(x[0] - margin, i + margin) && corner(x[3] + margin, i + margin))
  const hollow = top !== undefined && corner(x[0] - margin, top - margin) === 2
  if ((top === undefined) !== (bottom === undefined)) return
  if (bottom !== undefined && corner(x[3] + margin, bottom + margin) === 2) return
  let y = edges(ys, rows, w * 0.39)
  if (top !== undefined && bottom !== undefined && bottom > top) {
    const step = (bottom - top) / rows
    if (step < 12) return
    y = Array.from({ length: rows + 1 }, (_, i) => top + i * step)
    const expected = y
    if (expected.some((edge) => !bounds.some((p) => Math.abs(p - edge) < 4))) return
    for (let i = top + 4; i < bottom - 4; i++) {
      if (ys[i] > 0.39 * w && !expected.some((edge) => Math.abs(i - edge) < 4)) {
        // Dashed writing guides can have a high projection as well. Only
        // continuous ink crossing the gutters is a full extra border.
        let solid = 0
        for (let j = x[0]; j < x[3]; j++) {
          const u = j - w / 2,
            v = i - h / 2
          const idx = Math.round(h / 2 + c * v - s * u) * w + Math.round(w / 2 + c * u + s * v)
          if (gray[idx] + 24 < Math.max(gray[idx - 6 * w], gray[idx + 6 * w])) solid++
        }
        if (solid > 0.8 * (x[3] - x[0])) return
      }
    }
  }
  if (!y || (rows === 1 && top === undefined)) return
  const topMarker = top !== undefined
  const cells: Layout['cells'] = []
  let numbered = 0,
    inverted = 0
  for (let i = 0; i < count; i++) {
    const col = i % 3,
      row = Math.floor(i / 3)
    const left = x[col],
      top = y[row],
      right = x[col + 1],
      bottom = y[row + 1]
    // Each mapped corner must still be in the original photo.
    for (const px of [left, right])
      for (const py of [top, bottom]) {
        if (
          Math.abs(c * (px - w / 2) + s * (py - h / 2)) > w / 2 ||
          Math.abs(c * (py - h / 2) - s * (px - w / 2)) > h / 2
        )
          return
      }
    // Legacy prints have four identical marks. Require repeated ink in the
    // number corners and a clear majority over the opposite orientation.
    function numberInk(reverse: boolean) {
      let low = 255,
        high = 0
      for (let j = 7; j < (bottom - top) * 0.22; j++)
        for (let k = 7; k < (right - left) * (topMarker ? 0.055 : 0.07); k++) {
          const u = (reverse ? right - k : left + k) - w / 2,
            v = (reverse ? bottom - j : top + j) - h / 2
          const sample = gray[Math.round(h / 2 + c * v - s * u) * w + Math.round(w / 2 + c * u + s * v)]
          low = Math.min(low, sample)
          high = Math.max(high, sample)
        }
      return high - low > high * 0.18
    }
    if (numberInk(false)) numbered++
    if (numberInk(true)) inverted++
    cells.push([
      i,
      {
        page: 0,
        x: (left * 1000) / w,
        y: (top * 1000) / h,
        width: ((right - left) * 1000) / w,
        height: ((bottom - top) * 1000) / h,
      },
    ])
  }
  if (!hollow && (numbered < count * 0.65 || numbered - inverted < count * 0.3)) return
  return { angle, cells, unnumbered: false }
}

// Anchor at the outer frame, then verify every expected boundary. Never infer
// a layout from the aspect ratio alone. Paired cell borders form one peak.
function edges(bins: Uint16Array, divisions: number, threshold: number) {
  const peaks: number[] = []
  for (let i = 1; i < bins.length - 1; i++) {
    if (bins[i] < threshold) continue
    const start = i
    while (i + 1 < bins.length && bins[i + 1] >= threshold) i++
    const centre = (start + i) / 2
    if (peaks.length && centre - peaks[peaks.length - 1] < 11)
      peaks[peaks.length - 1] = (peaks[peaks.length - 1] + centre) / 2
    else peaks.push(centre)
  }
  if (peaks.length !== divisions + 1) return
  const step = (peaks[divisions] - peaks[0]) / divisions
  if (step < 12 || step * divisions < bins.length * 0.35) return
  if (peaks.some((p, i) => Math.abs(p - peaks[0] - step * i) > Math.max(3, step * 0.06))) return
  return peaks
}
