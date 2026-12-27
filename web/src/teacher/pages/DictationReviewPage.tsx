import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { api, call, type Schemas } from '../../lib/api'
import { errMessage, invalidateAll, useAction, useTeacherBase } from '../data'
import { completeMark, graded, paceLabel, scoreText, type Dictation, type Mark, type Verdict } from '../dictation'
import { fmtDue } from '../taskFormat'
import { fmtDateTime } from '../format'
import { Field, inputCls, LoadError, Modal, Notice, PageHeader, Panel, Spinner, TButton } from '../ui'

type Suggestion = Schemas['DictationSuggestion']

// A teacher may already have decided some fields. Never overwrite those or
// infer a meaning/part of speech for an ambiguous transcription.
function applyDraft(mark: Mark, item: Suggestion): Mark {
  if (item.unclear) return mark
  return {
    spelling: mark.spelling ?? item.spelling,
    meaning: mark.meaning ?? item.meaning,
    pos: mark.pos ?? item.wordClass,
  }
}

export function DictationReviewPage() {
  const { id } = useParams()
  // Never carry the previous student's photos or working marks across a change of URL.
  return <Review key={id} id={id!} />
}

function Review({ id }: { id: string }) {
  const base = useTeacherBase()
  const [work, setWork] = useState<Dictation>()
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    call(api.GET('/dictations/{id}', { params: { path: { id } }, signal: controller.signal })).then(
      (d) => { if (!controller.signal.aborted) setWork(d) },
      (e) => { if (!controller.signal.aborted) setError(errMessage(e)) },
    )
    return () => controller.abort()
  }, [id, version])

  return (
    <div className="[overflow-wrap:anywhere]">
      <Link to={`${base}/data`} className="mb-2 inline-flex min-h-11 items-center font-display text-ink-soft hover:underline">← 返回学情</Link>
      {error ? <LoadError message={error} onRetry={() => { setError(''); setVersion(version + 1) }} /> : !work ? <Spinner /> : (
        <Grading work={work} onPublished={(result) => setWork({ ...result, photos: work.photos })} />
      )}
    </div>
  )
}

function Grading({ work, onPublished }: { work: Dictation; onPublished: (result: Dictation) => void }) {
  const base = useTeacherBase()
  const { id, words, status, displayName, studentNumber, photos = [] } = work
  const [marks, setMarks] = useState<Mark[]>(() => words.map((_, i) => work.verdicts[i] ?? {}))
  const [undo, setUndo] = useState<Mark[]>()
  const [comment, setComment] = useState(work.comment)
  const [confirm, setConfirm] = useState<'publish' | 'redo' | 'suggest'>()
  const [anonymous, setAnonymous] = useState(false)
  const [draft, setDraft] = useState<Suggestion[]>()
  const [redo, setRedo] = useState<Dictation>()
  const { busy, error, run, setError } = useAction()
  const editing = status === 'submitted' && photos.length > 0
  const published = status === 'published'
  const decisions = published ? work.verdicts : marks
  const completed = decisions.filter(graded)
  const pending = words.length - completed.length
  const questions = useRef<HTMLOListElement>(null)
  const feedback = useRef<HTMLTextAreaElement>(null)
  const focusPending = () => {
    const next = questions.current?.querySelector<HTMLSelectElement>('select[data-pending]')
    next?.focus({ preventScroll: true })
    next?.scrollIntoView?.({ block: 'center' })
  }
  const missed = words.filter((_, i) => work.verdicts[i]?.spelling !== 'correct')
  const dirty = editing && (!!comment || marks.some((m) => m.spelling || m.pos || m.meaning))

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    const confirmNavigation = (e: MouseEvent) => {
      // React Router handles internal links without dispatching beforeunload.
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = e.target instanceof Element ? e.target.closest('a') : null
      if (link && !link.target && !window.confirm('复核结果还没有发布。离开后将丢失本次修改，确定离开吗？')) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', confirmNavigation, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', confirmNavigation, true)
    }
  }, [dirty])

  const close = () => {
    if (busy) return
    setConfirm(undefined)
    setAnonymous(false)
    setError(null)
  }
  const submit = async () => {
    if (busy) return
    const params = { path: { id } }
    if (confirm === 'suggest') {
      if (!editing || !anonymous || !work.suggestionsEnabled || draft) return
      const result = await run(() => call(api.POST('/dictations/{id}/suggest', { params, body: { anonymousConfirmed: true } })))
      if (!result) return
      if (result.items.length !== words.length) {
        setError('建议和听写的题数不一致，请对照照片直接复核。')
        return
      }
      setDraft(result.items)
      setMarks((current) => current.map((m, i) => applyDraft(m, result.items[i])))
      setUndo(undefined)
    } else if (confirm === 'publish' && editing && !pending) {
      const body = { verdicts: completed, comment: comment.trim() }
      const result = await run(() => call(api.POST('/dictations/{id}/publish', { params, body })))
      if (!result) return
      invalidateAll()
      onPublished(result)
    } else if (confirm === 'redo' && published && !redo) {
      const result = await run(() => call(api.POST('/dictations/{id}/redo', { params })))
      if (!result) return
      invalidateAll()
      setRedo(result)
    }
    close()
    window.scrollTo({ top: 0 })
  }

  return (
    <>
      <PageHeader
        title={<span className="text-balance">{displayName} · {work.title}</span>}
        subtitle={`学号 ${studentNumber} · ${words.length} 个词 · 速度${paceLabel[work.pace]} · ${fmtDateTime(work.createdAt)} 布置${work.dueAt ? ' · ' + fmtDue(work.dueAt).text : ''}`}
        actions={published && !!missed.length && !redo && <TButton onClick={() => setConfirm('redo')}>错词再听写</TButton>}
      />
      {status === 'assigned' && <Notice className="mb-4">待交卷。学生提交照片后就可以复核。</Notice>}
      {editing && work.suggestionsEnabled && !draft && pending > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-grass/20 bg-grass/10 p-4">
          <div className="min-w-48 flex-1">
            <h2 className="mb-1 font-display font-semibold">AI 辅助复核</h2>
            <p className="text-sm text-ink-soft">可将匿名作业照片发给阿里云百炼识别。建议只填入草稿，保留你已选的判断。也可以直接对照照片复核。</p>
          </div>
          <TButton variant="primary" onClick={() => setConfirm('suggest')}><Icon name="sparkle" size={16} />生成复核建议</TButton>
        </div>
      )}
      {status !== 'assigned' && !photos.length && (
        <Notice className="mb-4" tone="warn">作业照片保存 90 天。这份作业已没有可查看的照片。{!published && '如需重新听写，请另行布置。'}</Notice>
      )}
      {published && (
        <div role="status" className="mb-4">
          <Notice tone="success">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
              <span className="font-display text-lg">{scoreText(work.verdicts)}</span>
              <span>中文写对 {completed.filter((m) => m.meaning === 'correct').length} 个 · 词性写对 {completed.filter((m) => m.pos === 'correct').length} 个</span>
              <strong>已发布给学生</strong>
            </div>
            {redo && <p className="mt-2">已布置错词听写，共 {redo.words.length} 个词。<Link className="underline" to={`${base}/dictation/review/${redo.id}`}>查看新词表</Link></p>}
          </Notice>
        </div>
      )}
      <div className={!photos.length ? '' : 'grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]'}>
        {photos.length > 0 && <Photos photos={photos} />}
        <Panel
          title={editing ? (pending ? `待复核 ${pending} / ${words.length} 题` : draft ? '建议已填好，请核对' : '已完成复核') : published ? '复核结果' : '听写词表'}
          actions={editing && !draft && (
            <>
              {undo && <TButton variant="quiet" onClick={() => { setMarks(undo); setUndo(undefined) }}>撤销补全</TButton>}
              <TButton size="sm" disabled={!pending} onClick={() => { setUndo(marks); setMarks(marks.map(completeMark)) }}>其余全对</TButton>
            </>
          )}
        >
          {editing && (
            <div className="space-y-2 border-b border-ink/10 bg-bg/60 px-4 py-3 text-sm text-ink-soft">
              {draft && <p role="status" className="font-semibold text-ink">AI 草稿 · 请对照原图核对识别内容，修改有误的判断。</p>}
              <p>只计拼写分。{!pending ? '请核对分数，在下方写评语并发布。'
                : draft ? '请逐题核对待复核项。看清原图后，可以一次确认本题剩余项。'
                : '先标出错题和空题，再确认其余全对。'}离开后草稿不会保存。</p>
              <div role="progressbar" aria-label="已填写题数" aria-valuenow={completed.length} aria-valuemax={words.length}
                className="h-1.5 overflow-hidden rounded-full bg-ink/10">
                <div className="h-full rounded-full bg-grass" style={{ width: `${completed.length / words.length * 100}%` }} />
              </div>
              {pending ? <TButton size="sm" onClick={focusPending}>跳到待复核处</TButton> :
                <TButton size="sm" onClick={() => feedback.current?.focus()}>前往评语和发布</TButton>}
            </div>
          )}
          <ol ref={questions} className="divide-y divide-ink/10">
            {words.map((word, i) => (
              <li key={i} className="px-4 py-3">
                <div className="flex items-baseline gap-3">
                  <span className="min-w-7 rounded-lg bg-bg px-1 py-1 text-center text-sm font-semibold">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <span className="mr-2 font-word text-lg font-bold">{word.text}</span>
                    <span className="text-sm text-ink-soft">{word.pos} {word.zh}</span>
                  </div>
                  {editing && !graded(marks[i]) && <span className="shrink-0 rounded-full bg-sun/50 px-2 py-1 text-xs">待复核</span>}
                </div>
                {editing && draft && <Transcription item={draft[i]} />}
                {editing && draft && !graded(marks[i]) && (
                  <button type="button" className="mt-1 min-h-11 font-semibold text-sm text-grass underline cursor-pointer"
                    aria-label={`第 ${i + 1} 题未填项都对`}
                    onClick={() => setMarks(current => current.map((mark, j) => i === j ? completeMark(mark) : mark))}>
                    已核对，本题未填项都对
                  </button>
                )}
                {(editing || published) && (
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(['spelling', 'meaning', 'pos'] as const).map((field) => (
                      <Decision key={field} field={field} n={i + 1} mark={decisions[i]} readOnly={published} onChange={(m) => {
                        setUndo(undefined)
                        setMarks(marks.map((old, j) => j === i ? m : old))
                      }} />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {editing && (
            <div className="space-y-3 border-t border-ink/10 p-4">
              <Field label="给学生的评语" hint={`可选，已写 ${comment.length} / 300 字`}>
                {(id) => <textarea ref={feedback} id={id} rows={3} maxLength={300} className={`${inputCls} h-auto py-2`} value={comment} onChange={(e) => setComment(e.target.value)} />}
              </Field>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong role="status">{pending ? `还有 ${pending} 题待复核` : scoreText(completed)}</strong>
                {!!pending && <TButton size="sm" onClick={focusPending}>返回未填项</TButton>}
                <TButton variant="primary" disabled={!!pending || !photos.length || busy} onClick={() => setConfirm('publish')}>发布结果</TButton>
              </div>
            </div>
          )}
          {published && work.comment && <div className="border-t border-ink/10 p-4"><h3 className="font-semibold">给学生的评语</h3><p className="mt-2 whitespace-pre-wrap">{work.comment}</p></div>}
        </Panel>
      </div>
      {confirm && (
        <Modal open title={confirm === 'suggest' ? '确认发送匿名照片' : confirm === 'publish' ? '发布复核结果' : '错词再听写'}
          onClose={close}
          footer={
            <>
              <TButton data-autofocus disabled={busy} onClick={close}>取消</TButton>
              <TButton variant="primary" disabled={busy || (confirm === 'suggest' && !anonymous)} onClick={() => void submit()}>
                {confirm === 'suggest' ? busy ? '正在识别…' : '确认发送并生成' : busy ? '提交中…' : confirm === 'publish' ? '确认发布' : '确认布置'}
              </TButton>
            </>
          }
        >
          {confirm !== 'suggest' && <p className="font-semibold">{displayName} · {studentNumber}</p>}
          {confirm === 'suggest' ? (
            <>
              <p>将这份作业的 {photos.length} 张照片发送至阿里云百炼识别手写内容。系统不附带学生资料或答案，也无法遮挡照片中的个人信息。</p>
              <label className="my-3 flex cursor-pointer items-start gap-2 rounded-xl bg-sun/25 p-3">
                <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={anonymous} disabled={busy} onChange={(e) => setAnonymous(e.target.checked)} />
                我已核对每张照片，确认不含姓名、学号、人脸等个人信息。
              </label>
              <p className="text-sm text-ink-soft">若照片含个人信息，请取消并直接复核。建议仅供老师参考，不会自动发布。</p>
            </>
          ) : confirm === 'publish' ? (
            <>
              <p className="my-3 font-display text-xl">{scoreText(completed)}</p>
              <p>{draft && '请确认已对照原图核对所有建议。'}发布后学生会看到结果和评语，无法再修改。</p>
            </>
          ) : (
            <>
              <p className="my-3">将拼写有误或没写的 {missed.length} 个词布置为一次新听写。若已布置，直接查看原任务。</p>
              <p className="font-word">{missed.map((w) => w.text).join(', ')}</p>
            </>
          )}
          {error && <p className="mt-3 text-[#a33511]" role="alert">{error}</p>}
        </Modal>
      )}
    </>
  )
}

function Transcription({ item }: { item: Suggestion }) {
  if (item.unclear) {
    return <p className="mt-2 rounded-lg bg-sun/20 px-2 py-1 text-sm">题号有疑问或字迹不清，请对照原图。</p>
  }
  return (
    <p className="mt-2 rounded-lg bg-bg px-2 py-1 text-sm text-ink-soft">
      识别到 <span className="font-word whitespace-pre-wrap text-ink">{item.en || '（空）'}</span> · {item.zh || '（空）'} · {item.pos || '（空）'}
    </p>
  )
}

const fields = { spelling: '拼写', meaning: '中文', pos: '词性' }
const labels = { correct: '对', wrong: '错', close: '接近', blank: '没写' }

function Decision({ field, n, mark, readOnly, onChange }: {
  field: keyof Verdict; n: number; mark: Mark; readOnly: boolean; onChange: (mark: Mark) => void
}) {
  const value = mark[field]
  const color = !value ? 'bg-white' : value === 'correct' ? 'bg-grass/10' : value === 'close' ? 'bg-sun/30' : 'bg-coral/15'
  if (readOnly) return <span className={`rounded-lg px-1.5 py-2 text-center text-sm ${color}`}>{fields[field]} · {value && labels[value]}</span>
  return (
    <label className="text-xs text-ink-soft">
      {fields[field]}
      <select
        data-pending={!value || undefined}
        aria-label={`第 ${n} 题${fields[field]}`}
        className={`mt-1 block h-11 w-full min-w-0 rounded-xl border border-ink/20 px-1 text-sm text-ink ${color}`}
        value={value ?? ''}
        onChange={(e) => onChange({ ...mark, [field]: e.target.value || undefined })}
      >
        <option value="">待复核</option>
        <option value="correct">对</option>
        {field === 'meaning' && <option value="close">接近</option>}
        <option value="wrong">错</option>
        <option value="blank">没写</option>
      </select>
    </label>
  )
}

export function Photos({ photos, initial = 0 }: { photos: string[]; initial?: number }) {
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
          <TButton size="sm" disabled={!index} onClick={() => change(index - 1)}>上一张</TButton>
          <TButton size="sm" disabled={index + 1 >= photos.length} onClick={() => change(index + 1)}>下一张</TButton>
        </>
      )}
    >
      {!photos.length || failed ? <LoadError message="作业照片暂时无法显示，请刷新页面重试。" /> : (
        <>
          <div key={index} className="max-h-[55vh] cursor-grab overflow-auto bg-ink/5 active:cursor-grabbing" tabIndex={0} role="region" aria-label="照片查看区"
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
