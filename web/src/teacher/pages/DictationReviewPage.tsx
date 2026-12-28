import { SheetPrint } from '../SheetPrint'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { findSheet, type Layout } from '../sheetGeometry'
import { Icon } from '../../components/Icon'
import { api, ApiFailure, call } from '../../lib/api'
import { errMessage, invalidateAll, useTeacherBase, useMarkingQueue } from '../data'
import { type Dictation, type Verdict } from '../dictation'
import { LoadError, Modal, Panel, Spinner, TButton } from '../ui'

const right: Verdict = { spelling: 'correct', pos: 'correct', meaning: 'correct' }
const waiting: Verdict = { spelling: 'unclear', pos: 'unclear', meaning: 'unclear' }

export function DictationReviewPage() {
  const { id } = useParams()
  const base = useTeacherBase()
  return (
    <>
      <Link
        to={`${base}/data`}
        className="mb-2 inline-flex min-h-11 items-center font-display text-ink-soft hover:underline"
      >
        ← 返回学情
      </Link>
      <Paper key={id} id={id!} standalone />
    </>
  )
}

export function Paper({ id, label, standalone }: { id: string; label?: string; standalone?: boolean }) {
  const [work, setWork] = useState<Dictation>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    call(api.GET('/dictations/{id}', { params: { path: { id } }, signal: controller.signal, cache: 'no-store' })).then(
      (d) => {
        if (!controller.signal.aborted) setWork(d)
      },
      (e) => {
        if (!controller.signal.aborted) setError(errMessage(e))
      },
    )
    return () => controller.abort()
  }, [id, version])

  if (error)
    return (
      <LoadError
        message={error}
        onRetry={() => {
          setError('')
          setVersion(version + 1)
        }}
      />
    )
  if (!work) return <Spinner />
  return (
    <section className="mb-5 min-w-0 [overflow-wrap:anywhere]">
      {standalone && (
        <h1 className="mb-4 text-xl font-bold">
          {work.displayName} · {work.title}
        </h1>
      )}
      {label && <h3 className="my-2 font-semibold">{label}</h3>}
      <Grading
        key={version}
        work={work}
        onSaved={(d) => setWork({ ...d, photos: work.photos })}
        reload={() => {
          setWork(undefined)
          setVersion((v) => v + 1)
        }}
      />
    </section>
  )
}

const fields = [
  ['spelling', '拼写'],
  ['pos', '词性'],
  ['meaning', '释义'],
] as const

function Grading({ work, onSaved, reload }: { work: Dictation; onSaved: (d: Dictation) => void; reload: () => void }) {
  const base = useTeacherBase()
  const { id, words, verdicts, photos = [], boxes = {} } = work
  const [comment, setComment] = useState(work.comment)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [redo, setRedo] = useState<Dictation>()
  const [confirm, setConfirm] = useState(false)
  const params = { path: { id } }
  const marks = words.map((_, i) => verdicts[i] ?? waiting)
  const scored = marks.filter((v) => v.spelling !== 'unclear')
  const hits = scored.filter((v) => v.spelling === 'correct').length
  const remaining = words.length - scored.length
  const [mapped, setMapped] = useState(false)
  const [list, setList] = useState(false)
  const queue = useMarkingQueue('submitted', !remaining)
  const nextPaper = queue.data?.items.find((item) => item.id !== id)
  const disabled = busy || stale

  async function save(next: Verdict[]) {
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      const data = await call(
        api.POST('/dictations/{id}/publish', { params, body: { revision: work.revision, comment, verdicts: next } }),
      )
      onSaved(data)
      invalidateAll()
    } catch (e) {
      setError(errMessage(e))
      if (e instanceof ApiFailure && e.status === 409) setStale(true)
    } finally {
      setBusy(false)
    }
  }
  async function issueRedo() {
    setBusy(true)
    try {
      setRedo(await call(api.POST('/dictations/{id}/redo', { params })))
      setConfirm(false)
      invalidateAll()
    } catch (e) {
      setError(errMessage(e))
      setConfirm(false)
    } finally {
      setBusy(false)
    }
  }
  if (work.status === 'assigned') return <div className="flex flex-wrap items-center gap-2">未交卷 <SheetPrint count={words.length} /></div>
  function toggle(i: number, field: keyof Verdict) {
    const current = marks[i][field]
    const value = current === 'unclear' || current === 'correct' ? 'wrong' : 'correct'
    void save(marks.map((m, j) => (j === i ? { ...m, [field]: value } : m)))
  }
  function box(i: number) {
    const w = words[i]
    const mark = marks[i]
    const pending = mark.spelling === 'unclear'
    const change = (v: Verdict) => void save(marks.map((m, j) => (j === i ? v : m)))
    return (
      <div className="rounded-2xl border border-[#e4ddcc] bg-[#fffdf8] p-2.5 text-ink">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 font-word font-semibold">
            {i + 1}. {w.text}
          </span>
          {pending && <span className="shrink-0 text-xs text-[#825415]">{work.automatic ? '待复核' : '待批改'}</span>}
          <button
            className="y-btn y-btn-secondary shrink-0 px-3"
            style={{ minHeight: 44 }}
            disabled={disabled}
            onClick={() => change(right)}
            aria-label={`第 ${i + 1} 题全对`}
          >
            全对
          </button>
        </div>
        <p className="mb-2 text-sm text-ink-soft">
          {w.pos} {w.zh}
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {fields.map(([field, name]) => {
            const unknown = mark[field] === 'unclear'
            const wrong = !unknown && mark[field] !== 'correct'
            return (
              <button
                key={field}
                disabled={disabled}
                aria-pressed={wrong}
                aria-label={`第 ${i + 1} 题${name}`}
                className={`min-h-11 rounded-xl text-sm font-semibold ${unknown ? 'bg-[#f3efe6]' : wrong ? 'bg-[#fce2dc] text-[#963f29]' : 'bg-[#e9f3e3] text-[#356046]'}`}
                onClick={() => toggle(i, field)}
              >
                {unknown ? '' : wrong ? (mark[field] === 'close' ? '≈ ' : '× ') : '✓ '}
                {name}
              </button>
            )
          })}
        </div>
      </div>
    )
  }
  const feedback = error && (
    <div role="alert" className="my-2 text-[#963f29]">
      {error} {stale && <TButton onClick={reload}>重新加载</TButton>}
    </div>
  )
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <strong role="status" className="text-[var(--brand)]">
          {scored.length > 0 && `拼写 ${Math.round((100 * hits) / scored.length)}%（${hits}/${scored.length}）`}
          {!!remaining && `${work.automatic ? '待复核' : '待批改'} ${remaining} 词`}
        </strong>
        <div className="flex flex-wrap gap-2">
          <SheetPrint count={words.length} />
          {marks.some((v) => v.spelling === 'unclear' || v.pos === 'unclear' || v.meaning === 'unclear') && (
            <button
              disabled={disabled}
              className="y-btn y-btn-primary"
              style={{ minHeight: 44 }}
              onClick={() =>
                void save(
                  marks.map((v) => ({
                    spelling: v.spelling === 'unclear' ? 'correct' : v.spelling,
                    pos: v.pos === 'unclear' ? 'correct' : v.pos,
                    meaning: v.meaning === 'unclear' ? 'correct' : v.meaning,
                  })),
                )
              }
            >
              {scored.length ? '其余全对' : '整卷全对'}
            </button>
          )}
          {!remaining && !busy && nextPaper && (
            <Link className="y-btn y-btn-primary min-h-11" to={`${base}/dictation/review/${nextPaper.id}`}>
              下一份
            </Link>
          )}
        </div>
      </div>
      {feedback}
      <div className={`grid min-w-0 items-start gap-4 ${mapped ? '' : 'lg:grid-cols-2'}`}>
        {photos.length ? (
          <Photos
            words={words}
            onLayout={setMapped}
            photos={photos}
            boxes={boxes}
            marks={marks}
            disabled={disabled}
            toggle={toggle}
          />
        ) : (
          <p className="text-ink-soft">照片已过 90 天保存期</p>
        )}
        <div className="min-w-0">
          {mapped && (
            <TButton variant="quiet" aria-expanded={list} onClick={() => setList(!list)}>
              {list ? '收起列表' : '查看列表'}
            </TButton>
          )}
          <ol
            className={`${mapped && !list ? 'hidden' : 'grid'} lg:max-h-[65vh] gap-2 lg:overflow-auto lg:overscroll-contain pr-1`}
          >
            {words.map((_, i) => (
              <li key={i}>{box(i)}</li>
            ))}
          </ol>
          <label className="mt-4 block font-semibold">
            老师评语
            <textarea
              maxLength={300}
              disabled={disabled}
              value={comment}
              className="mt-2 block w-full rounded-xl border border-[#ded8c7] bg-white p-3 font-normal"
              onChange={(e) => setComment(e.target.value)}
              onBlur={() => {
                if (comment !== work.comment) void save(marks)
              }}
            />
          </label>
          {redo ? (
            <Link className="y-btn y-btn-secondary mt-3" to={`${base}/dictation/review/${redo.id}`}>
              查看错词听写
            </Link>
          ) : (
            !remaining &&
            hits < scored.length && (
              <TButton disabled={disabled} onClick={() => setConfirm(true)}>
                错词再听写
              </TButton>
            )
          )}
        </div>
      </div>
      <Modal open={confirm} title="错词再听写" onClose={() => setConfirm(false)}>
        <p className="mb-3">
          {work.displayName} · {scored.length - hits} 个错词
        </p>
        <TButton disabled={disabled} onClick={() => void issueRedo()}>
          确认布置
        </TButton>
      </Modal>
    </>
  )
}

function Photos({
  words,
  onLayout,
  photos,
  boxes,
  marks,
  disabled,
  toggle,
}: {
  words: Dictation['words']
  onLayout: (value: boolean) => void
  photos: string[]
  boxes: NonNullable<Dictation['boxes']>
  marks: Verdict[]
  disabled: boolean
  toggle: (i: number, field: keyof Verdict) => void
}) {
  const [index, setIndex] = useState(0)
  const [detected, setDetected] = useState<Layout>()
  const [original, setOriginal] = useState(false)
  const src = 'data:image/jpeg;base64,' + photos[index]
  useEffect(() => {
    if (photos.length !== 1) return
    const img = new Image()
    img.onload = () => setDetected(findSheet(img, marks.length))
    img.src = src
    return () => {
      img.onload = null
    }
  }, [src, photos.length, marks.length])
  const cells = Object.entries(boxes)
    .filter(([key, b]) => marks[+key] && b.page === index)
    .map(([key, b]) => [+key, b] as Layout['cells'][number])
  const layout = detected ?? { angle: 0, cells, unnumbered: false }
  const mapped = layout.cells.length > 0
  const showGrid = mapped && !original
  useEffect(() => {
    onLayout(showGrid)
  }, [onLayout, showGrid])
  const gesture = useRef({ x: 0, y: 0, moved: false })
  const [turns, rotate] = useState(0)
  const [ratio, setRatio] = useState(1)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const sideways = turns % 2 === 1
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const change = (i: number) => {
    setIndex(i)
    rotate(0)
    setZoom(1)
    setFailed(false)
  }
  const imageLoaded = (image: HTMLImageElement) => setRatio(image.naturalWidth / image.naturalHeight)
  return (
    <Panel
      className={showGrid ? 'min-w-0' : 'min-w-0 lg:sticky lg:top-4'}
      title={`作业照片 ${index + 1} / ${photos.length}`}
      actions={
        photos.length > 1 && (
          <>
            <TButton className="min-h-11" disabled={!index} onClick={() => change(index - 1)}>
              上一张
            </TButton>
            <TButton className="min-h-11" disabled={index + 1 >= photos.length} onClick={() => change(index + 1)}>
              下一张
            </TButton>
          </>
        )
      }
    >
      {!photos.length || failed ? (
        <LoadError message="作业照片暂时无法显示，请刷新页面重试。" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-center gap-1 py-2">
            {mapped && (
              <TButton
                className="min-h-11"
                size="sm"
                onClick={() => {
                  setOriginal(!original)
                  setZoom(1)
                }}
              >
                {original ? '批改' : '原图'}
              </TButton>
            )}
            <TButton className="min-h-11" size="sm" onClick={() => rotate((v) => (v + 1) % 4)}>
              旋转
            </TButton>
            <TButton className="min-h-11" size="sm" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>
              缩小
            </TButton>
            <TButton variant="quiet" disabled={zoom === 1} onClick={() => setZoom(1)}>
              {zoom === 1 ? '100%' : '还原'}
            </TButton>
            <TButton className="min-h-11" size="sm" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.5)}>
              <Icon name="search" size={16} />
              放大
            </TButton>
          </div>
          <div
            key={index}
            className={`${showGrid ? '' : 'lg:max-h-[55vh]'} scroll-mt-16 overflow-auto [contain:paint] bg-ink/5`}
            onPointerDownCapture={(e) => {
              gesture.current = { x: e.clientX, y: e.clientY, moved: !e.isPrimary && e.pointerType === 'touch' }
            }}
            onPointerMoveCapture={(e) => {
              const g = gesture.current
              if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 7) g.moved = true
            }}
            onPointerCancelCapture={() => {
              gesture.current.moved = true
            }}
            onClickCapture={(e) => {
              if (e.detail && gesture.current.moved) {
                e.preventDefault()
                e.stopPropagation()
              }
            }}
            tabIndex={0}
            role="region"
            aria-label="照片查看区"
            onPointerDown={(e) => {
              if (e.pointerType !== 'mouse' || showGrid) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop }
            }}
            onPointerMove={(e) => {
              if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY)
            }}
            onLostPointerCapture={() => {
              drag.current = null
            }}
          >
            {showGrid ? (
              <div
                className="grid gap-1 lg:gap-3"
                style={{
                  gridTemplateColumns: `repeat(${sideways ? Math.ceil(layout.cells.length / 3) : 3},minmax(0,1fr))`,
                  width: zoom * 100 + '%',
                  minWidth: sideways ? Math.ceil(layout.cells.length / 3) * 112 : 278,
                }}
              >
                {layout.cells.map(([i, b], position) => {
                  const row = Math.floor(position / 3),
                    col = position % 3,
                    rows = Math.ceil(layout.cells.length / 3)
                  const [gridRow, gridColumn] = [
                    [row + 1, col + 1],
                    [col + 1, rows - row],
                    [rows - row, 3 - col],
                    [3 - col, row + 1],
                  ][turns]
                  const aspect = (ratio * b.width) / b.height
                  const w = words[i]
                  const mark = marks[i]
                  function sign(field: keyof Verdict) {
                    return mark[field] === 'correct' ? '✓' : mark[field] === 'unclear' ? '' : '×'
                  }
                  function tint(field: keyof Verdict) {
                    return mark[field] === 'correct'
                      ? 'bg-[#ebf5e7] text-[#306046]'
                      : mark[field] === 'unclear'
                        ? 'bg-[#fffdf8] text-ink-soft'
                        : 'bg-[#fee4df] text-[#9f3428]'
                  }
                  return (
                    <div
                      key={i}
                      style={{ gridRow, gridColumn }}
                      className="min-w-0 overflow-hidden rounded-lg border border-[#c4cdbf] bg-white"
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        className={'block w-full min-h-11 ' + tint('spelling')}
                        aria-label={`图中第 ${i + 1} 题拼写`}
                        onClick={() => toggle(i, 'spelling')}
                      >
                        <span
                          className="relative block overflow-hidden"
                          style={{ aspectRatio: sideways ? 1 / aspect : aspect }}
                        >
                          <span
                            className="absolute left-1/2 top-1/2 overflow-hidden"
                            style={{
                              width: sideways ? aspect * 100 + '%' : '100%',
                              height: sideways ? 100 / aspect + '%' : '100%',
                              transform: `translate(-50%,-50%) rotate(${turns * 90}deg)`,
                            }}
                          >
                            <img
                              alt=""
                              draggable={false}
                              src={src}
                              onLoad={(e) => imageLoaded(e.currentTarget)}
                              className="pointer-events-none absolute max-w-none"
                              style={{
                                width: 100000 / b.width + '%',
                                left: (-100 * b.x) / b.width + '%',
                                top: (-100 * b.y) / b.height + '%',
                                transform: `rotate(${layout.angle}deg)`,
                              }}
                            />
                          </span>
                        </span>
                        <span className="block px-1 py-1 text-xs lg:text-sm font-semibold">
                          {sign('spelling')} <span lang="en">{w.text}</span>{' '}
                          <span className="font-normal">
                            {w.pos} {w.zh}
                          </span>
                        </span>
                        <span className="sr-only">
                          {layout.unnumbered && `${i + 1}. `}
                          {sign('spelling')} 拼写
                        </span>
                      </button>
                      <div className="flex border-t border-[#ded8c7]">
                        {(['meaning', 'pos'] as const).map((field) => (
                          <button
                            type="button"
                            disabled={disabled}
                            key={field}
                            aria-label={`图中第 ${i + 1} 题${field === 'meaning' ? '中文' : '词性'}`}
                            className={
                              'min-h-11 flex-1 whitespace-nowrap text-xs first:border-r border-[#ded8c7] ' + tint(field)
                            }
                            onClick={() => toggle(i, field)}
                          >
                            {sign(field)}
                            {field === 'meaning' ? '中文' : '词性'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="relative" style={{ width: `${zoom * 100}%`, aspectRatio: sideways ? 1 / ratio : ratio }}>
                <img
                  src={`data:image/jpeg;base64,${photos[index]}`}
                  alt={`作业照片 ${index + 1}`}
                  draggable={false}
                  onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
                  className="absolute top-1/2 left-1/2 max-w-none"
                  style={{
                    width: sideways ? `${ratio * 100}%` : '100%',
                    transform: `translate(-50%, -50%) rotate(${turns * 90}deg)`,
                  }}
                  onError={() => setFailed(true)}
                />
              </div>
            )}
          </div>
        </>
      )}
    </Panel>
  )
}
