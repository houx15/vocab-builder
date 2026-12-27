import { uuid } from '../lib/rng'
/**
 * Photo preparation on the device (design §4.3): shrink to ≤ 1600 px on the long side, re-encode as
 * JPEG (which also drops EXIF / location), and a quick brightness + sharpness check so a child is
 * asked to retake a dark or blurry photo before anything is uploaded.
 */

export const MAX_EDGE = 1600
export const MAX_PHOTOS = 6
export const MAX_STORED_BYTES = 500 * 1024 // keep offline IndexedDB photo drafts compact on tablets
export const MAX_BYTES = 2 * 1024 * 1024

export interface PreparedPhoto {
  id: string
  blob: Blob
  url: string
  width: number
  height: number
  problem: 'dark' | 'blurry' | null
}

export async function preparePhoto(file: Blob, trim = 0): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const top = Math.floor(bitmap.height * trim / 100)
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round((bitmap.height - top) * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')!
  try {
    g.fillStyle = '#fff'
    g.fillRect(0, 0, width, height)
    g.drawImage(bitmap, 0, top, bitmap.width, bitmap.height - top, 0, 0, width, height)
  } finally {
    bitmap.close()
  }
  const problem = checkQuality(g, width, height)
  // Prefer <= 500 KB for reliable offline IndexedDB storage; fall back to <= 2 MB if dense handwriting.
  let best: Blob | null = null
  for (const quality of [0.82, 0.68, 0.54, 0.42]) {
    const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('encode'))), 'image/jpeg', quality))
    if (blob.type === 'image/jpeg' && blob.size <= MAX_BYTES) {
      best = blob
      if (blob.size <= MAX_STORED_BYTES) {
        return { id: uuid(), blob, url: URL.createObjectURL(blob), width, height, problem }
      }
    }
  }
  if (best) {
    return { id: uuid(), blob: best, url: URL.createObjectURL(best), width, height, problem }
  }
  throw new Error('照片太大，请重新拍照。')
}

export function photoBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (blob.type !== 'image/jpeg' || !blob.size || blob.size > MAX_BYTES) return reject(new Error('照片格式或大小不合适。'))
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Mean luminance and the variance of a Laplacian on a 320 px grey copy. Thresholds are first guesses, tuned with real photos. */
export function checkQuality(g: CanvasRenderingContext2D, w: number, h: number): PreparedPhoto['problem'] {
  const s = Math.min(1, 320 / Math.max(w, h))
  const sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s))
  const c = document.createElement('canvas')
  c.width = sw
  c.height = sh
  const cg = c.getContext('2d')!
  cg.drawImage(g.canvas, 0, 0, sw, sh)
  const px = cg.getImageData(0, 0, sw, sh).data
  const grey = new Float32Array(sw * sh)
  let sum = 0
  for (let i = 0; i < grey.length; i++) {
    const v = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]
    grey[i] = v
    sum += v
  }
  const mean = sum / grey.length
  if (mean < 70) return 'dark'
  let lsum = 0, lsq = 0, n = 0
  for (let y = 1; y < sh - 1; y++) {
    for (let x = 1; x < sw - 1; x++) {
      const i = y * sw + x
      const lap = grey[i - 1] + grey[i + 1] + grey[i - sw] + grey[i + sw] - 4 * grey[i]
      lsum += lap
      lsq += lap * lap
      n++
    }
  }
  const variance = n ? lsq / n - (lsum / n) ** 2 : 0
  return variance < 40 ? 'blurry' : null
}
