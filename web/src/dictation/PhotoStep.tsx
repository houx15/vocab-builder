import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button } from '../components/ui'
import { ApiFailure } from '../lib/api'
import { sfx } from '../lib/audio'
import { submitPhotos } from './assignment'
import type { Assignment } from './practice'
import { MAX_PHOTOS, photoBase64, preparePhoto, type PreparedPhoto } from './photo'

export function PhotoStep({ d, onLater, onSubmitted }: {
  d: Assignment
  onLater: () => void
  onSubmitted: (result: Assignment) => void
}) {
  const [photos, setPhotos] = useState<PreparedPhoto[]>([])
  const [busy, setBusy] = useState<'processing' | 'sending' | null>(null)
  const [warning, setWarning] = useState('')
  const [error, setError] = useState('')
  const preview = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<PreparedPhoto>()
  const camera = useRef<HTMLInputElement>(null)
  const album = useRef<HTMLInputElement>(null)
  const urls = useRef(new Set<string>())
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    const current = urls.current
    return () => {
      active.current = false
      current.forEach((url) => URL.revokeObjectURL(url))
      current.clear()
    }
  }, [])

  const add = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (busy || !files.length) return
    setBusy('processing')
    setError('')
    setWarning('')
    // Decode one at a time. Six full-resolution camera bitmaps can exhaust a tablet.
    const ready: PreparedPhoto[] = []
    let unreadable = false
    let tooMany = false
    for (const file of files) {
      if (photos.length + ready.length >= MAX_PHOTOS) { tooMany = true; break }
      try {
        const photo = await preparePhoto(file)
        if (!active.current) { URL.revokeObjectURL(photo.url); return }
        urls.current.add(photo.url)
        ready.push(photo)
      } catch { unreadable = true }
      if (!active.current) return
    }
    setWarning([unreadable && '有照片打不开，请重新拍照或选择其他图片。', tooMany && `最多提交 ${MAX_PHOTOS} 张，请检查是否拍全了。`].filter(Boolean).join(''))
    setPhotos((p) => [...p, ...ready])
    if (ready.length) sfx('pop')
    setBusy(null)
  }

  const remove = (photo: PreparedPhoto) => {
    URL.revokeObjectURL(photo.url)
    urls.current.delete(photo.url)
    setPhotos((p) => p.filter((x) => x.id !== photo.id))
    setWarning('')
    setError('')
  }

  const submit = async () => {
    if (busy || !photos.length) return
    setBusy('sending')
    setWarning('')
    setError('')
    try {
      const encoded = await Promise.all(photos.map((p) => photoBase64(p.blob)))
      if (!active.current) return
      const result = await submitPhotos(d.id, encoded)
      if (result.id !== d.id || result.studentId !== d.studentId || result.status === 'assigned') throw new Error()
      if (!active.current) return
      sfx('good')
      onSubmitted(result)
    } catch (err) {
      if (!active.current) return
      setError(err instanceof ApiFailure ? err.message : '提交没有成功，请检查网络后再试。')
      setBusy(null)
    }
  }

  return (
    <section className="sticker dictation-card">
      <div className="flex items-start gap-4">
        <Mascot size={82} mood="happy" />
        <div>
          <h1 className="font-display text-3xl font-semibold">拍下你的听写纸</h1>
          <p className="mt-1 text-lg text-ink-soft">把 {d.words.length} 个词都拍进去。一张拍不下，可以按顺序拍，最多 {MAX_PHOTOS} 张。</p>
        </div>
      </div>
      <ul className="photo-tips">
        <li>纸放平，光线亮一点</li>
        <li>拍清每个编号和字</li>
        <li>只拍作业，避开人脸</li>
      </ul>
      <div className="photo-grid">
        {photos.map((p, i) => (
          <figure key={p.id} className="photo-thumb">
            <button type="button" className="photo-open" aria-label={`放大第 ${i + 1} 张照片`} onClick={() => {
              setSelected(p)
              preview.current?.showModal()
            }}>
              <img src={p.url} alt={`第 ${i + 1} 张照片`} />
              <span><Icon name="search" size={18} />第 {i + 1} 张</span>
            </button>
            <button type="button" className="photo-remove" disabled={!!busy} aria-label={`删除第 ${i + 1} 张`} onClick={() => remove(p)}>×</button>
            {p.problem && <figcaption className="photo-problem">{p.problem === 'dark' ? '照片有点暗，最好再拍一张' : '照片有点模糊，最好再拍一张'}</figcaption>}
          </figure>
        ))}
        {photos.length < MAX_PHOTOS && (
          <div className="photo-add">
            <button type="button" className="btn bg-white" disabled={!!busy} onClick={() => camera.current?.click()}><Icon name="camera" size={22} /> 拍照</button>
            <button type="button" className="entry-link" disabled={!!busy} onClick={() => album.current?.click()}>从相册选</button>
          </div>
        )}
      </div>
      <dialog ref={preview} className="photo-preview" aria-label="检查照片" onClose={() => setSelected(undefined)}>
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="font-display text-lg">字都拍清楚了吗？</h2>
          <button type="button" className="btn bg-white px-4" onClick={() => preview.current?.close()}>关闭</button>
        </div>
        {selected && <img src={selected.url} alt="放大的听写纸" />}
      </dialog>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void add(e)} />
      <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e)} />
      <p className="text-ink-soft">提交后老师会核对听写结果，照片保存 90 天。离开页面后，没提交的照片要重新选择。</p>
      {warning && <p role="alert" className="entry-error">{warning}</p>}
      {error && <p role="alert" className="entry-error">{error} 照片还在这里，可以重新提交。</p>}
      <div className="dictation-start-actions" aria-live="polite">
        <Button tone="white" disabled={!!busy} onClick={onLater}>等会儿再拍</Button>
        <Button tone="grass" size="lg" disabled={!photos.length || !!busy} onClick={() => void submit()}>
          {busy === 'processing' ? '处理照片…' : busy === 'sending' ? '正在提交…' : error ? '重新提交' : photos.length ? `提交给老师（${photos.length} 张）` : '提交给老师'}
        </Button>
      </div>
    </section>
  )
}
