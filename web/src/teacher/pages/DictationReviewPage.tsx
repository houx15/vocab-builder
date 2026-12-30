import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MarkedPhoto } from '../../dictation/MarkedPhoto'
import { api, ApiFailure, call } from '../../lib/api'
import { errMessage, invalidateAll, useTeacherBase, useMarkingQueue } from '../data'
import { type Dictation, type Verdict } from '../dictation'
import { LoadError, Modal, Spinner, TButton } from '../ui'

const right: Verdict = { spelling: 'correct', pos: 'correct', meaning: 'correct' }
function fillRemaining(v: Verdict): Verdict {
  if (v.spelling === 'wrong' || v.spelling === 'blank') return v
  return {
    spelling: 'correct',
    pos: v.pos === 'unclear' ? 'correct' : v.pos,
    meaning: v.meaning === 'unclear' ? 'correct' : v.meaning,
  }
}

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

  useEffect(() => {
    if (work?.marking !== 'working') return
    const timer = setTimeout(() => setVersion((v) => v + 1), 3500)
    return () => clearTimeout(timer)
  }, [work, version])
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
      {standalone && !work.photos?.length && (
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
  const { id, words, verdicts, photos = [] } = work
  const [tools,setTools] = useState<HTMLDivElement|null>(null)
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
  const queue = useMarkingQueue('submitted', !remaining)
  const nextPaper = queue.data?.items.find((item) => item.id !== id && item.marking !== 'working' && item.marking !== 'unreadable')
  const disabled = busy || stale

  async function save(next: Verdict[], resolve?: number) {
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      const data = await call(
        api.POST('/dictations/{id}/publish', {
          params,
          body: { revision: work.revision, comment, verdicts: next, resolve },
        }),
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
  if (work.status === 'assigned')
    return (
      <div className="flex flex-wrap items-center gap-2">
        未交卷
      </div>
    )
  if (work.marking === 'working')
    return (
      <div role="status">
        <Spinner />
        批改中
      </div>
    )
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
      <div className="paper-summary">
        {!!photos.length && <strong>{work.displayName}</strong>}
        <strong role="status" className="text-[var(--brand)]">
          {scored.length > 0 && `拼写 ${Math.round((100 * hits) / scored.length)}%（${hits}/${scored.length}）`}
          {!!remaining && `${work.automatic ? '待复核' : '待批改'} ${remaining} 词`}
        </strong>
        <div className="paper-controls" ref={setTools}/>
        <div className="flex flex-wrap gap-2">
          {!work.automatic && marks.some(
            (v) =>
              v.spelling === 'unclear' ||
              (v.spelling === 'correct' && (v.pos === 'unclear' || v.meaning === 'unclear')),
          ) && (
            <button
              disabled={disabled}
              className="y-btn y-btn-primary"
              style={{ minHeight: 44 }}
              onClick={() => void save(marks.map(fillRemaining))}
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
      <div className="min-w-0">
        {work.marking === 'waiting' && <p>本周自动批改已用完</p>}
        {work.marking === 'unreadable' && <p>照片看不清 · 待重拍</p>}
        {photos.length ? (
          <MarkedPhoto
            tools={tools} paper={work}
            disabled={disabled}
            onMark={(i, v, resolve) =>
              void save(
                marks.map((m, j) => (i === j ? v : m)),
                resolve ? i : undefined,
              )
            }
          />
        ) : (
          <>
            <p className="text-ink-soft">照片已过 90 天保存期</p>
            <div className="grid gap-2">
              {words.map((w, i) => (
                <div key={w.wordId}>{box(i)}</div>
              ))}
            </div>
          </>
        )}
        <div className="min-w-0">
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
