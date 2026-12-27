import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { api, ApiFailure, call } from '../../lib/api'
import { errMessage, invalidateAll, useTeacherBase } from '../data'
import { type Dictation, type Verdict } from '../dictation'
import { LoadError, Modal, Panel, Spinner, TButton } from '../ui'

const right: Verdict = { spelling: 'correct', pos: 'correct', meaning: 'correct' }
const waiting: Verdict = { spelling: 'unclear', pos: 'blank', meaning: 'blank' }

export function DictationReviewPage() {
  const { id } = useParams()
  const base = useTeacherBase()
  return <>
    <Link to={`${base}/data`} className="mb-2 inline-flex min-h-11 items-center font-display text-ink-soft hover:underline">← 返回学情</Link>
    <Paper key={id} id={id!} standalone />
  </>
}

export function Paper({ id, label, standalone }: { id: string; label?: string; standalone?: boolean }) {
  const [work, setWork] = useState<Dictation>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    call(api.GET('/dictations/{id}', { params: { path: { id } }, signal: controller.signal, cache: 'no-store' })).then(
      d => { if (!controller.signal.aborted) setWork(d) },
      e => { if (!controller.signal.aborted) setError(errMessage(e)) },
    )
    return () => controller.abort()
  }, [id, version])

  if (error) return <LoadError message={error} onRetry={() => { setError(''); setVersion(version + 1) }} />
  if (!work) return <Spinner />
  return <section className="mb-5 min-w-0 [overflow-wrap:anywhere]">
    {standalone && <h1 className="mb-4 text-xl font-bold">{work.displayName} · {work.title}</h1>}
    {label && <h3 className="my-2 font-semibold">{label}</h3>}
    <Grading key={version} work={work} onSaved={d => setWork({ ...d, photos: work.photos })} reload={() => { setWork(undefined); setVersion(v => v+1) }} />
  </section>
}

const fields = [['spelling', '拼写'], ['pos', '词性'], ['meaning', '释义']] as const

function Grading({ work, onSaved, reload }: { work: Dictation; onSaved: (d: Dictation) => void; reload: () => void }) {
  const base = useTeacherBase()
  const { id, words, verdicts, photos = [], boxes = {} } = work
  const [comment, setComment] = useState(work.comment)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [active, setActive] = useState<number>()
  const [redo, setRedo] = useState<Dictation>()
  const [confirm, setConfirm] = useState(false)
  const params = { path: { id } }
  const marks = words.map((_,i) => verdicts[i] ?? waiting)
  const scored = marks.filter(v => v.spelling !== 'unclear')
  const hits = scored.filter(v => v.spelling === 'correct').length
  const remaining = words.length - scored.length
  const disabled = busy || stale

  async function save(next: Verdict[]) {
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      const data = await call(api.POST('/dictations/{id}/publish', { params, body: { revision: work.revision, comment, verdicts: next } }))
      onSaved(data)
      invalidateAll()
    } catch (e) {
      setError(errMessage(e))
      if (e instanceof ApiFailure && e.status === 409) setStale(true)
    } finally { setBusy(false) }
  }
  async function issueRedo() {
    setBusy(true)
    try {
      setRedo(await call(api.POST('/dictations/{id}/redo', { params })))
      setConfirm(false)
      invalidateAll()
    } catch (e) { setError(errMessage(e)); setConfirm(false) }
    finally { setBusy(false) }
  }
  if (work.status === 'assigned') return <p>未交卷</p>
  function box(i: number) {
    const w = words[i]
    const mark = marks[i]
    const pending = mark.spelling === 'unclear'
    const change = (v: Verdict) => void save(marks.map((m,j) => j === i ? v : m))
    return <div className="rounded-2xl border border-[#e4ddcc] bg-[#fffdf8] p-2.5 text-ink">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-word font-semibold">{i+1}. {w.text}</span>
        {pending && <span className="shrink-0 text-xs text-[#825415]">{work.automatic ? '待复核' : '待批改'}</span>}
        <button className="y-btn y-btn-secondary shrink-0 px-3" style={{ minHeight: 44 }} disabled={disabled} onClick={() => change(right)} aria-label={`第 ${i+1} 题全对`}>全对</button>
      </div>
      <p className="mb-2 text-sm text-ink-soft">{w.pos} {w.zh}</p>
      <div className="grid grid-cols-3 gap-1.5">{fields.map(([field,name]) => {
        const unknown = pending || mark[field] === 'unclear'
        const wrong = !unknown && mark[field] !== 'correct'
        return <button key={field} disabled={disabled} aria-pressed={wrong} aria-label={`第 ${i+1} 题${name}`}
          className={`min-h-11 rounded-xl text-sm font-semibold ${unknown ? 'bg-[#f3efe6]' : wrong ? 'bg-[#fce2dc] text-[#963f29]' : 'bg-[#e9f3e3] text-[#356046]'}`}
          onClick={() => change({ ...(pending ? right : mark), [field]: wrong ? 'correct' : 'wrong' })}>
          {unknown ? '' : wrong ? mark[field] === 'close' ? '≈ ' : '× ' : '✓ '}{name}
        </button>
      })}</div>
    </div>
  }
  const feedback = error && <div role="alert" className="my-2 text-[#963f29]">{error} {stale && <TButton onClick={reload}>重新加载</TButton>}</div>
  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <strong role="status" className="text-[var(--brand)]">
        {scored.length > 0 && `拼写 ${Math.round(100*hits/scored.length)}%（${hits}/${scored.length}）`}
        {!!remaining && `${work.automatic ? '待复核' : '待批改'} ${remaining} 词`}
      </strong>
      {remaining > 0 && <button disabled={disabled} className="y-btn y-btn-primary" style={{ minHeight: 44 }} onClick={() => void save(marks.map(v => v.spelling === 'unclear' ? right : v))}>{scored.length ? '其余全对' : '整卷全对'}</button>}
    </div>
    {feedback}
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      {photos.length ? <Photos photos={photos} overlay={page => Object.entries(boxes).map(([key,b]) =>
        b.page === page && words[+key] && <button key={key} onPointerDown={e => e.stopPropagation()}
          className="absolute rounded-md border-2 border-[#38694e] bg-[#c3e6b6]/25 text-left"
          style={{ left:b.x/10+'%', top:b.y/10+'%', width:b.width/10+'%', height:b.height/10+'%' }}
          aria-label={`批改第 ${+key+1} 题`} onClick={() => setActive(+key)}>
          <span className="absolute top-0 left-0 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-[#315648] text-white">{+key+1}</span>
        </button>)} /> : <p className="text-ink-soft">照片已过 90 天保存期</p>}
      <div className="min-w-0">
        <ol className="grid max-h-[42vh] lg:max-h-[65vh] gap-2 overflow-auto overscroll-contain pr-1">{words.map((_,i) => <li key={i}>{box(i)}</li>)}</ol>
        <label className="mt-4 block font-semibold">老师评语
          <textarea maxLength={300} disabled={disabled} value={comment} className="mt-2 block w-full rounded-xl border border-[#ded8c7] bg-white p-3 font-normal" onChange={e => setComment(e.target.value)} onBlur={() => { if (comment !== work.comment) void save(marks) }} />
        </label>
        {redo ? <Link className="y-btn y-btn-secondary mt-3" to={`${base}/dictation/review/${redo.id}`}>查看错词听写</Link> :
          !remaining && hits < scored.length && <TButton disabled={disabled} onClick={() => setConfirm(true)}>错词再听写</TButton>}
      </div>
    </div>
    <Modal open={active !== undefined} title="批改听写" onClose={() => setActive(undefined)}>
      {active !== undefined && <>
        <div className="mb-3 overflow-hidden rounded-xl">
          <img src={`data:image/jpeg;base64,${photos[boxes[active].page]}`} alt={`第 ${active+1} 题原图`} className="max-h-[38vh] w-full object-contain" />
        </div>
        {box(active)}{feedback}
      </>}
    </Modal>
    <Modal open={confirm} title="错词再听写" onClose={() => setConfirm(false)}>
      <p className="mb-3">{work.displayName} · {scored.length-hits} 个错词</p>
      <TButton disabled={disabled} onClick={() => void issueRedo()}>确认布置</TButton>
    </Modal>
  </>
}

export function Photos({ photos, initial = 0, overlay }: { photos: string[]; initial?: number; overlay?: (page:number) => ReactNode }) {
  const [index, setIndex] = useState(initial)
  const [turns, rotate] = useState(0)
  const [ratio, setRatio] = useState(1)
  const drag = useRef<{x: number; y: number} | null>(null)
  const sideways = turns % 2 === 1
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState(false)
  const change = (i: number) => { setIndex(i); rotate(0); setZoom(1); setFailed(false) }
  return (
    <Panel className="min-w-0 lg:sticky lg:top-4" title={`作业照片 ${index + 1} / ${photos.length}`}
      actions={photos.length > 1 && (
        <>
          <TButton className="min-h-11" disabled={!index} onClick={() => change(index - 1)}>上一张</TButton>
          <TButton className="min-h-11" disabled={index + 1 >= photos.length} onClick={() => change(index + 1)}>下一张</TButton>
        </>
      )}
    >
      {!photos.length || failed ? <LoadError message="作业照片暂时无法显示，请刷新页面重试。" /> : (
        <>
          <div key={index} className="max-h-[36vh] lg:max-h-[55vh] scroll-mt-16 cursor-grab overflow-auto bg-ink/5 active:cursor-grabbing" tabIndex={0} role="region" aria-label="照片查看区"
            onPointerDown={e => {
              if (e.pointerType !== 'mouse') return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop }
            }}
            onPointerMove={e => {
              if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
              e.currentTarget.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY)
            }}
            onLostPointerCapture={() => { drag.current = null }}>
            <div className="relative" style={{ width: `${zoom * 100}%`, aspectRatio: sideways ? 1 / ratio : ratio }}>
              <img src={`data:image/jpeg;base64,${photos[index]}`} alt={`作业照片 ${index + 1}`} draggable={false}
                onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
                className="absolute top-1/2 left-1/2 max-w-none" style={{ width: sideways ? `${ratio * 100}%` : '100%', transform: `translate(-50%, -50%) rotate(${turns * 90}deg)` }} onError={() => setFailed(true)} />
              {turns === 0 && overlay?.(index)}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2">
            <TButton size="sm" onClick={() => rotate(v => (v + 1) % 4)}>旋转</TButton>
            <TButton size="sm" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>缩小</TButton>
            <TButton variant="quiet" disabled={zoom === 1} onClick={() => setZoom(1)}>{zoom === 1 ? '100%' : '还原'}</TButton>
            <TButton size="sm" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.5)}><Icon name="search" size={16} />放大</TButton>
          </div>
        </>
      )}
    </Panel>
  )
}
