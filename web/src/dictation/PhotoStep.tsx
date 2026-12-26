import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button } from '../components/ui'
import { ApiFailure } from '../lib/api'
import { sfx } from '../lib/audio'
import { clearPhotoDraft, enqueueDictationPhotos, loadPhotoDraft, savePhotoDraft } from '../lib/outbox'
import { submitPhotos } from './assignment'
import type { Assignment } from './practice'
import { MAX_PHOTOS, photoBase64, preparePhoto, type PreparedPhoto } from './photo'

export function PhotoStep({
  d,
  onLater,
  onSubmitted,
  onQueuedOffline,
}: {
  d: Assignment
  onLater: () => void
  onSubmitted: (result: Assignment) => void
  onQueuedOffline?: () => void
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
    // Restore any photos previously taken on this device for this dictation (Codex 4)
    void loadPhotoDraft(d.studentId, d.id).then((saved) => {
      if (!active.current || saved.length === 0) return
      const restored: PreparedPhoto[] = saved.map((s) => {
        const url = URL.createObjectURL(s.blob)
        current.add(url)
        return { ...s, url }
      })
      setPhotos(restored)
    })
    return () => {
      active.current = false
      current.forEach((url) => URL.revokeObjectURL(url))
      current.clear()
    }
  }, [d.studentId, d.id])

  const persistDraft = async (next: PreparedPhoto[]) => {
    const ok = await savePhotoDraft(
      d.studentId,
      d.id,
      next.map(({ id, blob, width, height, problem }) => ({ id, blob, width, height, problem })),
    )
    if (!ok && active.current) {
      setWarning('照片总大小超出本机暂存上限，请删除模糊的再提交。')
    }
  }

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
      if (photos.length + ready.length >= MAX_PHOTOS) {
        tooMany = true
        break
      }
      try {
        const photo = await preparePhoto(file)
        if (!active.current) {
          URL.revokeObjectURL(photo.url)
          return
        }
        urls.current.add(photo.url)
        ready.push(photo)
      } catch {
        unreadable = true
      }
      if (!active.current) return
    }
    setWarning(
      [
        unreadable && '有照片打不开，请重新拍照或选择其他图片。',
        tooMany && `最多提交 ${MAX_PHOTOS} 张，请检查是否拍全了。`,
      ]
        .filter(Boolean)
        .join(''),
    )
    const next = [...photos, ...ready]
    setPhotos(next)
    if (ready.length) {
      sfx('pop')
      void persistDraft(next)
    }
    setBusy(null)
  }

  const remove = (photo: PreparedPhoto) => {
    URL.revokeObjectURL(photo.url)
    urls.current.delete(photo.url)
    const next = photos.filter((x) => x.id !== photo.id)
    setPhotos(next)
    setWarning('')
    setError('')
    void persistDraft(next)
  }

  const submit = async () => {
    if (busy || !photos.length) return
    setBusy('sending')
    setWarning('')
    setError('')
    try {
      const encoded = await Promise.all(photos.map((p) => photoBase64(p.blob)))
      if (!active.current) return
      try {
        const result = await submitPhotos(d.id, encoded)
        if (result.id !== d.id || result.studentId !== d.studentId || result.status === 'assigned') throw new Error()
        await clearPhotoDraft(d.studentId, d.id)
        if (!active.current) return
        sfx('good')
        onSubmitted(result)
      } catch (err) {
        // Offline / transient 5xx / 401: hand off to persistent outbox so photos are never lost!
        if (
          !(err instanceof ApiFailure) ||
          err.status === 0 ||
          err.status === 401 ||
          err.status >= 500
        ) {
          await enqueueDictationPhotos(d.id, encoded)
          await clearPhotoDraft(d.studentId, d.id)
          if (!active.current) return
          sfx('pop')
          if (onQueuedOffline) onQueuedOffline()
          else setError('已保存在本机，联网后会自动交给老师。')
          setBusy(null)
          return
        }
        throw err
      }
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
          <p className="mt-1 text-lg text-ink-soft">
            把 {d.words.length} 个词都拍进去。一张拍不下，可以按顺序拍，最多 {MAX_PHOTOS} 张。
          </p>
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
            <button
              type="button"
              className="photo-open"
              aria-label={`放大第 ${i + 1} 张照片`}
              onClick={() => {
                setSelected(p)
                preview.current?.showModal()
              }}
            >
              <img src={p.url} alt={`第 ${i + 1} 张照片`} />
              <span>
                <Icon name="search" size={18} />第 {i + 1} 张
              </span>
            </button>
            <button
              type="button"
              className="photo-remove"
              disabled={!!busy}
              aria-label={`删除第 ${i + 1} 张`}
              onClick={() => remove(p)}
            >
              ×
            </button>
            {p.problem && (
              <figcaption className="photo-problem">
                {p.problem === 'dark' ? '照片有点暗，最好再拍一张' : '照片有点模糊，最好再拍一张'}
              </figcaption>
            )}
          </figure>
        ))}
        {photos.length < MAX_PHOTOS && (
          <div className="photo-add">
            <button type="button" className="btn bg-white" disabled={!!busy} onClick={() => camera.current?.click()}>
              <Icon name="camera" size={22} /> 拍照
            </button>
            <button type="button" className="entry-link" disabled={!!busy} onClick={() => album.current?.click()}>
              从相册选
            </button>
          </div>
        )}
      </div>
      <dialog ref={preview} className="photo-preview" aria-label="检查照片" onClose={() => setSelected(undefined)}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg">字都拍清楚了吗？</h2>
          <button type="button" className="btn bg-white px-4" onClick={() => preview.current?.close()}>
            关闭
          </button>
        </div>
        {selected && <img src={selected.url} alt="放大的听写纸" />}
      </dialog>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void add(e)} />
      <input ref={album} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e)} />
      <p className="text-ink-soft">已拍照片会自动暂存在本机，离开也不会丢；提交后老师会核对听写结果，照片保存 90 天。</p>
      {warning && (
        <p role="alert" className="entry-error">
          {warning}
        </p>
      )}
      {error && (
        <p role="alert" className="entry-error">
          {error} 照片还在这里，可以重新提交。
        </p>
      )}
      <div className="dictation-start-actions" aria-live="polite">
        <Button tone="white" disabled={!!busy} onClick={onLater}>
          等会儿再拍
        </Button>
        <Button tone="grass" size="lg" disabled={!photos.length || !!busy} onClick={() => void submit()}>
          {busy === 'processing'
            ? '处理照片…'
            : busy === 'sending'
              ? '正在提交…'
              : error
                ? '重新提交'
                : photos.length
                  ? `提交给老师（${photos.length} 张）`
                  : '提交给老师'}
        </Button>
      </div>
    </section>
  )
}
