import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Schemas } from '../lib/api'
import { useTeacherAuth } from './auth'
import { Field, Modal, TButton, TextInput } from './ui'
import './ParentCard.css'

type Student = Schemas['DailyStudent']
type Props = { student: Student; day: string; onClose: () => void }
type Branding = { shop: string; message: string; qr: string }
type Preview = { file: File; url: string; pages: number; description: string }
const emptyBrand = { shop: '', message: '', qr: '' }

function readBrand(key: string): Branding {
  if (!key) return emptyBrand
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    return {
      shop: typeof value?.shop === 'string' ? value.shop.slice(0, 20) : '',
      message: typeof value?.message === 'string' ? value.message.slice(0, 40) : '',
      qr: typeof value?.qr === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(value.qr) ? value.qr : '',
    }
  } catch {
    return emptyBrand
  }
}

function loadImage(source: string) {
  const image = new Image()
  return new Promise<HTMLImageElement>((resolve, reject) => {
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = source
  })
}

// Re-encode locally, excluding metadata and keeping storage bounded even for camera photos.
async function prepareCode(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片。')
  if (file.size > 5 * 1024 * 1024) throw new Error('图片超过 5 MB，请裁剪到二维码周围再试。')
  const source = URL.createObjectURL(file)
  try {
    const image = await loadImage(source)
    const side = Math.max(image.naturalHeight, image.naturalWidth)
    if (!side) throw new Error()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 480 / side)
    canvas.width = Math.max(1, Math.round(scale * image.naturalWidth))
    canvas.height = Math.max(1, Math.round(scale * image.naturalHeight))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    throw new Error('图片无法打开，请换一张清晰的二维码图片。')
  } finally {
    URL.revokeObjectURL(source)
  }
}

const typeface = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
const wordFont = '400 44px Andika, sans-serif'
const ink = '#293a31'
const green = '#315648'
const soft = '#53695d'
const cream = '#fffdf8'
const sun = '#f5d583'
const contentWidth = 904

// Lay out chips using the actual export font. Keep phrases together and distribute
// rows across pages so the last image doesn't contain a single orphan row.
function wordPages(ctx: CanvasRenderingContext2D, words: string[]) {
  ctx.font = wordFont
  const rows: { word: string; width: number }[][] = [[]]
  let space = contentWidth
  for (const word of words) {
    const width = Math.min(contentWidth, Math.ceil(ctx.measureText(word).width) + 54)
    if (width > space) {
      rows.push([])
      space = contentWidth
    }
    rows.at(-1)!.push({ word, width })
    space -= width + 16
  }
  const length = Math.ceil(rows.length / Math.ceil(rows.length / 8))
  return Array.from({ length: Math.ceil(rows.length / length) }, (_, i) => rows.slice(i * length, (i + 1) * length))
}

function activity(student: Student) {
  const { studyMs, tasks } = student
  const duration = studyMs <= 0 ? '0 分钟' : studyMs < 60000 ? `约 ${Math.max(1, Math.round(studyMs / 1000))} 秒` : `约 ${Math.round(studyMs / 60000)} 分钟`
  const completed = tasks.filter(t => t.done).length
  const pending = tasks.filter(t => t.pendingReview).length
  const details = Object.entries({ review: '复习', unit: '单元', test: '测试', dictation: '听写' }).flatMap(([kind, label]) => {
    const items = tasks.filter(t => t.kind === kind)
    return items.length ? [`${label} ${items.filter(t => t.done).length}/${items.length}`] : []
  })
  if (pending) details.push(`${pending} 份待复核`)
  return {
    duration,
    completed: tasks.length ? `${completed} / ${tasks.length}` : '未布置',
    detail: details.join('   ·   ') || '今天没有布置任务，可以自由练习',
  }
}

async function drawCard(student: Student, day: string, name: string, brand: Branding, page: number) {
  const [mascot, code] = await Promise.all([
    loadImage('/art/mascots/peach/wave.webp').catch(() => null),
    brand.qr ? loadImage(brand.qr) : null,
    document.fonts?.load(wordFont, 'apple').catch(() => undefined),
    document.fonts?.load('600 64px Fredoka', '123').catch(() => undefined),
  ])
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const pages = wordPages(ctx, student.words)
  const rows = pages[page - 1]
  const bottom = 712 + Math.max(2, rows.length) * 94
  canvas.width = 1080
  canvas.height = bottom + 314
  ctx.textBaseline = 'middle'
  function box(color: string, x: number, y: number, w: number, h: number, r: number) {
    ctx.fillStyle = color
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r)
    else ctx.rect(x, y, w, h)
    ctx.fill()
  }
  function label(text: string, x: number, y: number, size: number, maxWidth: number, color = ink, weight = 600, align: CanvasTextAlign = 'left') {
    ctx.textAlign = align
    ctx.fillStyle = color
    ctx.font = `${weight} ${size}px Fredoka, ${typeface}`
    ctx.fillText(text, x, y, maxWidth)
  }

  const title = name ? `${name}的学习日报` : '学习日报'
  const [year, month, date] = day.split('-')
  const summary = activity(student)
  box('#dceade', 0, 0, 1080, canvas.height, 0)
  box(sun, 72, 56, 357, 62, 31)
  label(`${year} 年 ${Number(month)} 月 ${Number(date)} 日`, 250, 88, 34, 317, green, 600, 'center')
  ctx.font = `600 80px Fredoka, ${typeface}`
  if (ctx.measureText(title).width <= 790) {
    label(title, 72, 190, 80, 660, green)
  } else {
    label('学习日报', 462, 88, 49, 260, green)
    label(name, 72, 190, 70, 660, green)
  }
  if (mascot) {
    box('#f8f4dc', 764, 31, 250, 250, 125)
    ctx.drawImage(mascot, 729, -7, 320, 320)
  }

  box(green, 36, 285, 1008, canvas.height - 325, 55)
  box(cream, 36, 262, 1008, bottom - 222, 55)
  const totals = [
    ['有效学习', summary.duration],
    ['练习单词', `${student.words.length} 个`],
    ['完成任务', summary.completed],
  ]
  totals.forEach(([key, value], i) => {
    const x = 222 + i * 318
    label(key, x, 345, 37, 280, soft, 500, 'center')
    label(value, x, 423, 60, 270, green, 600, 'center')
    if (i) box('#e3e6da', x - 159, 332, 3, 108, 1)
  })
  box('#f4efdf', 88, 498, contentWidth, 85, 26)
  label(summary.detail, 540, 542, 37, 855, green, 500, 'center')

  box(sun, 88, 639, 12, 46, 6)
  label('今日词单', 119, 664, 44, 350)
  const pagination = pages.length > 1 ? `第 ${page} / ${pages.length} 页` : ''
  label(pagination, 992, 664, 36, 450, soft, 500, 'right')
  if (!student.words.length) {
    label('今天还没有单词练习记录', 540, 791, 42, 870, soft, 500, 'center')
    label('一起挑几个喜欢的单词，读给家人听吧！', 540, 855, 36, 870, soft, 500, 'center')
  }
  rows.forEach((row, i) => {
    let x = 88
    for (const { word, width } of row) {
      const y = 722 + i * 94
      box('#ebf2ea', x, y, width, 77, 25)
      ctx.fillStyle = green
      ctx.font = wordFont
      ctx.textAlign = 'center'
      ctx.fillText(word, x + width / 2, y + 38, width - 50)
      x += width + 16
    }
  })

  const shop = brand.shop.trim() || '芽芽单词'
  const message = brand.message.trim() || (code ? '扫码咨询，和我们一起学单词' : '每天一点点，陪孩子看见自己的进步')
  const width = code ? 646 : contentWidth
  // Prefer a natural pause close to the middle of longer recruitment messages.
  ctx.font = `500 36px Fredoka, ${typeface}`
  const letters = Array.from(message)
  const middle = Math.ceil(letters.length / 2)
  const breaks = letters.flatMap((letter, i) => /[，、。！？,!? ]/.test(letter) && Math.abs(i + 1 - middle) <= 4 ? [i + 1] : [])
  const split = breaks.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle
  if (ctx.measureText(message).width <= width) {
    label(shop, 88, bottom + 125, 46, width, sun)
    label(message, 88, bottom + 198, 36, width, cream, 500)
  } else {
    label(shop, 88, bottom + 100, 46, width, sun)
    label(letters.slice(0, split).join(''), 88, bottom + 160, 36, width, cream, 500)
    label(letters.slice(split).join(''), 88, bottom + 213, 36, width, cream, 500)
  }
  if (code) {
    const scale = 182 / Math.max(code.naturalHeight, code.naturalWidth)
    const w = code.naturalWidth * scale
    const h = code.naturalHeight * scale
    box('#fff', 784, bottom + 51, 212, 212, 20)
    ctx.drawImage(code, 890 - w / 2, bottom + 157 - h / 2, w, h)
  }
  const png = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(), 'image/png')
  })
  const file = new File([png], `学习日报-${day}-${page}.png`, { type: 'image/png' })
  const description = [title, day, ...totals.map(pair => pair.join(' ')), summary.detail, pagination,
    rows.flat().map(item => item.word).join('、'), shop, message].join('。')
  return { file, pages: pages.length, description }
}

export function ParentCard(props: Props) {
  const teacherId = useTeacherAuth(s => s.session?.user.id)
  const storageKey = teacherId ? `vb:parent-card:${teacherId}` : ''
  return <CardEditor key={`${storageKey}/${props.student.studentId}/${props.day}`} {...props} storageKey={storageKey} />
}

function CardEditor({ student, day, onClose, storageKey }: Props & { storageKey: string }) {
  const [brand, setBrand] = useState(() => readBrand(storageKey))
  const [saved, setSaved] = useState(true)
  const nicknameId = useId()
  const [nickname, setNickname] = useState(student.displayName.trim() === student.studentNumber ? '' : student.displayName)
  const [hidden, setHidden] = useState(false)
  const [page, setPage] = useState(1)
  const [shareError, setShareError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [sharing, setSharing] = useState(false)
  const upload = useRef<HTMLInputElement>(null)
  const name = hidden || nickname.trim() === student.studentNumber ? '' : nickname.trim()

  // The file must be ready before the click to preserve Web Share user activation.
  // Never offer a stale file while a nickname or QR change is rendering.
  const input = useMemo(() => [student, day, name, brand, page] as const, [student, day, name, brand, page])
  const [rendered, setRendered] = useState<{ input: typeof input; image: Preview | null }>()
  const loading = rendered?.input !== input
  const hidePreview = loading && !name && rendered?.input[2]
  const preview = rendered?.image
  useEffect(() => {
    let stale = false
    drawCard(...input).then(result => {
      if (!stale) setRendered({ input, image: { ...result, url: URL.createObjectURL(result.file) } })
    }).catch(() => {
      if (!stale) setRendered({ input, image: null })
    })
    return () => { stale = true }
  }, [input])
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url)
  }, [preview])

  function changeBrand(next: Branding) {
    setBrand(next)
    try {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next))
      setSaved(Boolean(storageKey))
    } catch {
      setSaved(false)
    }
  }

  async function selectFile(file: File) {
    setUploading(true)
    setUploadError('')
    try {
      changeBrand({ ...brand, qr: await prepareCode(file) })
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '请换一张二维码图片再试。')
    } finally {
      setUploading(false)
    }
  }

  async function share(file: File) {
    setSharing(true)
    setShareError('')
    try {
      await navigator.share({ files: [file] })
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setShareError('分享失败，请先保存图片，再发给家长。')
    } finally {
      setSharing(false)
    }
  }

  const multiple = (preview?.pages ?? 0) > 1
  const disabled = loading || !preview || uploading || sharing
  const canShare = preview && typeof navigator.share === 'function' && navigator.canShare?.({ files: [preview.file] })
  return (
    <Modal open wide onClose={onClose} title="家长日报卡片" footer={
      <>
        {multiple && preview && (
          <div className="parent-card-pages">
            <TButton size="sm" disabled={disabled || page === 1} onClick={() => setPage(page - 1)}>上一页</TButton>
            <span aria-live="polite">{page} / {preview.pages}</span>
            <TButton size="sm" disabled={disabled || page === preview.pages} onClick={() => setPage(page + 1)}>下一页</TButton>
          </div>
        )}
        {canShare && <TButton size="sm" disabled={disabled} onClick={() => share(preview.file)}>分享图片</TButton>}
        <TButton variant="primary" disabled={disabled} onClick={() => {
          if (!preview) return
          const a = document.createElement('a')
          a.href = preview.url
          a.download = preview.file.name
          a.click()
        }}>{multiple ? '保存本页' : '保存图片'}</TButton>
      </>
    }>
      <div className="parent-card">
        <div className="parent-card-preview" aria-busy={loading}>
          {preview ? (
            <img alt={loading ? '' : `日报预览。${preview.description}`} className={hidePreview ? 'invisible' : ''} src={preview.url} />
          ) : loading ? <span role="status">正在生成图片…</span>
            : <p role="alert">图片生成失败，请检查二维码或重新打开日报。</p>}
        </div>
        <div className="parent-card-fields">
          <div>
            <div className="flex items-center justify-between text-sm">
              <label className="font-semibold" htmlFor={nicknameId}>学生昵称</label>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" className="size-5 accent-grass" checked={hidden} onChange={e => setHidden(e.target.checked)} />
                隐藏昵称
              </label>
            </div>
            <TextInput id={nicknameId} value={hidden ? '' : nickname} disabled={hidden} maxLength={16}
              placeholder={hidden ? '已隐藏' : '留空不显示'} onChange={e => setNickname(e.target.value)} />
          </div>
          <div className="parent-card-brand">
            <h3 className="font-semibold">店铺信息 <span className="text-sm font-normal text-ink-soft">选填</span></h3>
            <p className="text-sm text-ink-soft">仅为当前教师保存在本机，下次自动使用。</p>
            <Field label="店名">{id => <TextInput id={id} value={brand.shop} disabled={uploading} maxLength={20}
              placeholder="芽芽单词" onChange={e => changeBrand({ ...brand, shop: e.target.value })} />}</Field>
            <Field label="招生文案">{id => <TextInput id={id} value={brand.message} disabled={uploading} maxLength={40}
              placeholder="例如，扫码预约免费体验课" onChange={e => changeBrand({ ...brand, message: e.target.value })} />}</Field>
            <input hidden type="file" aria-label="报名二维码" ref={upload} accept="image/png,image/jpeg,image/webp"
              onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void selectFile(file)
              }} />
            <div className="flex flex-wrap items-center gap-1">
              <TButton size="sm" disabled={uploading} onClick={() => upload.current?.click()}>
                {uploading ? '正在处理…' : brand.qr ? '更换二维码' : '添加报名二维码'}
              </TButton>
              {brand.qr && <TButton variant="quiet" disabled={uploading} onClick={() => {
                changeBrand({ ...brand, qr: '' })
                setUploadError('')
              }}>移除二维码</TButton>}
            </div>
            {brand.qr && <p className="text-sm text-ink-soft">发送前，请先扫码确认可以打开。</p>}
            {uploadError && <p role="alert" className="text-sm text-coral">{uploadError}</p>}
            {!saved && <p role="alert" className="text-sm text-coral">本机保存失败，本次仍可生成图片。</p>}
          </div>
          <p className="text-sm text-ink-soft">有效学习时间按作答用时估算。{multiple && '词单共分多页，请逐页保存或分享。'}</p>
          {shareError && <p role="alert" className="text-sm text-coral">{shareError}</p>}
        </div>
      </div>
    </Modal>
  )
}
