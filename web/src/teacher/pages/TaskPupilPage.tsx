import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { api, call, type Schemas } from '../../lib/api'
import { useTaskReport, useContentIndex, useTeacherBase } from '../data'
import { elapsed, hasAnyActivity, fmtDue, fmtPct, unitLabel } from '../taskFormat'
import { Modal } from '../ui'
import { Photos } from './DictationReviewPage'

function Part({ title, seconds, children }: { title: string; seconds: number; children: ReactNode }) {
  return <section className="y-card mt-4 p-4 sm:p-5">
    <h2 className="mb-3 flex items-center justify-between text-lg font-bold">{title}
      <span className="text-sm font-medium text-ink-soft">{seconds > 0 && elapsed(seconds)}</span>
    </h2>
    {children}
  </section>
}

const states = [
  ['tricky', '需加强', 'bg-[#fcece7] text-[#963f29]'],
  ['consolidating', '巩固中', 'bg-[#fff0ce] text-[#81510a]'],
  ['mastered', '已掌握', 'bg-[#e1efd4] text-[#315648]'],
  ['not_started', '未开始', 'bg-[#f3efe6] text-ink-soft'],
] as const

// Match the word bank across editions, keeping different meanings separate.
function wordKey(text: string, meaning: string) {
  const spelling = text.normalize('NFKC').trim().replace(/\s+/g, ' ').replace(/[’‘´`]/g, "'").toLowerCase().replace(/\.$/, '').trim()
  return JSON.stringify([spelling, meaning])
}

export function TaskPupilPage() {
  const { taskId, studentId } = useParams()
  const base = useTeacherBase()
  const q = useTaskReport(taskId, studentId)
  const idx = useContentIndex().data
  const t = q.data
  const pupil = t?.recipients.find(r => r.studentId === studentId)
  const s = pupil?.summary
  if (q.error) return <ErrorState message={q.error} />
  if (!t || q.loading) return <LoadingState rows={3} />
  if (!pupil || !s) return <ErrorState message="找不到该学生的任务" />
  const units = [...new Set(pupil.items.map(m => m.unitId))]
  const heading = t.weakWordCount ? '个性化听写' : unitLabel(idx, units[0]).title + (units.length > 1 ? ` 等 ${units.length} 单元` : '')
  const reading = pupil.items.filter(m => m.module === 'read')
  const learn = pupil.items.filter(m => m.module === 'learn')
  const papers = pupil.items.filter(m => m.module === 'dictate')
  const duration = (part: string) => s.activity?.filter(a => a.part === part).reduce((n, a) => n + a.seconds, 0) ?? 0
  const started = hasAnyActivity(pupil)
  const parts = [
    { label: '点读', items: reading }, { label: '单词', items: learn }, { label: '听写', items: papers },
  ].filter(part => part.items.length)
  const missing = parts.filter(part => part.items.some(item => !item.completedAt))
  const progress = parts.length - missing.length >= 2 && missing.length
    ? `进行中 · ${missing.map(part => part.label).join('、')}未完成` : '进行中'
  const status = t.cancelledAt ? '已撤回' : s.completedAt ? '已打卡' : started ? progress : '未开始'
  const dictationErrors = new Map<string, number>()
  for (const paper of papers) {
    for (const mistake of paper.stats.wrongWords) {
      const key = wordKey(mistake.word, mistake.meaning)
      dictationErrors.set(key, (dictationErrors.get(key) ?? 0) + mistake.errors)
    }
  }
  const paperIds = s.paperIds ?? []
  const originals = new Set(papers.flatMap(m => m.dictationIds))
  return <div className="mx-auto max-w-[1060px] [overflow-wrap:anywhere]">
    <Link to={`${base}/tasks/${taskId}`} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-[var(--brand)]"><Icon name="arrow-left" size={16} />返回任务</Link>
    <header className="flex items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{pupil.nickname}</h1>
      <Link className="y-btn y-btn-primary shrink-0" to={`${base}/reports/${taskId}?student=${studentId}`}>打卡报告</Link>
    </header>
    <p className="mt-1 text-sm text-ink-soft">{heading}　{fmtDue(t.dueAt).text}</p>
    <dl className="mt-4 flex flex-wrap gap-3 rounded-[20px] border border-[#d7e2cb] bg-[#edf2e2] p-4 text-sm text-ink-soft sm:p-5">
      <div className="flex-1 basis-full sm:basis-auto"><dt>任务状态</dt><dd className="mt-1 text-lg font-bold text-[var(--brand)]">{status}</dd></div>
      {!!s.seconds && <div className="flex-1"><dt>学习时间</dt><dd className="mt-1 text-base font-bold text-[var(--brand)]">{elapsed(s.seconds)}</dd></div>}
      {pupil.stats.accuracy != null && <div className="flex-1"><dt>正确率</dt><dd className="mt-1 text-lg font-bold text-[var(--brand)]">{fmtPct(pupil.stats.accuracy)}</dd></div>}
    </dl>
    {!!reading.length && <Part title="点读" seconds={duration('read')}>
      {reading.map(item => {
        const record = s.readings?.find(a => a.unitId === item.unitId)
        return <div key={item.unitId} className="flex flex-wrap items-center justify-between gap-2 py-1">
          {reading.length > 1 && <span>{unitLabel(idx, item.unitId).title}</span>}
          <strong className="text-[var(--brand)]">{record ? <>
            听了 {record.heard}/{record.total} 句
            {!!record.aloud && <span className="whitespace-nowrap"> · 跟读 {record.aloud} 句</span>}
            {!!record.manual && <span className="block whitespace-nowrap sm:inline"><span className="hidden sm:inline"> · </span>学生自己标记 {record.manual} 句</span>}
          </> : item.completedAt ? '已读完' : item.started || s.activity?.some(a => a.unitId === item.unitId && a.part === 'read') ? '进行中' : '未开始'}</strong>
          <div className="flex flex-wrap gap-2">{record?.pages.map(page => <span key={page.number} className="rounded-lg bg-[#e5f1d9] px-2.5 py-1 text-sm text-[#315648]">第 {page.number} 页　{page.heard} 句</span>)}</div>
        </div>
      })}
    </Part>}
    {!!learn.length && <Part title="单词" seconds={duration('learn')}>
      {!!s.wordDetails?.length && !duration('learn') && !learn.some(i => i.started || i.completedAt) &&
        !s.wordDetails.some(w => w.correct || w.wrong || w.status === 'not_started') && <p>未开始</p>}
      {!s.wordDetails?.length && <p>{learn.every(i => i.completedAt) ? '已完成' : learn.some(i => i.started) ? '进行中' : '未开始'}</p>}
      {states.map(([state, label, color]) => {
        const words = s.wordDetails?.filter(w => w.status === state).map(w => ({
          ...w, dictationWrong: dictationErrors.get(wordKey(w.text, w.meaning)) ?? 0,
        }))
        if (!words?.length) return null
        return <section key={state} className="mt-4">
          <h3 className="mb-2 text-sm font-bold">{label} · {words.length} 词</h3>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {words.map((w, i) => <li key={i} className="rounded-xl bg-[#f8f6ee] p-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <b className={`rounded-md px-1.5 py-0.5 font-word ${color}`}>{w.text}</b>
                <span className="text-sm text-ink-soft">{w.meaning}</span>
              </div>
              {!!(w.correct || w.wrong || w.dictationWrong) && <div className="mt-1 text-sm text-ink-soft">
                {!!(w.correct || w.wrong) && <>对 {w.correct}</>}
                {w.wrong > 0 && <span className="text-[#963f29]"> · 错 {w.wrong}</span>}
                {w.dictationWrong > 0 && <span className="text-[#963f29]">{(w.correct || w.wrong) ? ' · ' : ''}听写错 {w.dictationWrong}</span>}
              </div>}
            </li>)}
          </ul>
        </section>
      })}
    </Part>}
    {!!papers.length && <Part title="听写" seconds={duration('dictate')}>
      {!paperIds.length && <p>{papers.some(i => i.started) || duration('dictate') ? '进行中' : '未开始'}</p>}
      {paperIds.map((id, i) => <Paper key={id} id={id} label={originals.has(id) ? originals.size > 1 ? `第 ${i+1} 份` : '' : '再次听写'} />)}
    </Part>}
  </div>
}

function Paper({ id, label }: { id: string; label: string }) {
  const [paper, setPaper] = useState<Schemas['Dictation']>()
  const [failed, setFailed] = useState(false)
  const [photo, setPhoto] = useState<number>()
  useEffect(() => {
    const controller = new AbortController()
    call(api.GET('/dictations/{id}', { params: { path: { id } }, signal: controller.signal, cache: 'no-store' })).then(
      d => { if (!controller.signal.aborted) setPaper(d) },
      () => { if (!controller.signal.aborted) setFailed(true) },
    )
    return () => controller.abort()
  }, [id])
  if (failed) return <ErrorState message="听写暂时无法加载" />
  if (!paper) return <LoadingState rows={2} />
  const photos = paper.photos ?? []
  return <div className="mb-4 last:mb-0">
    {label && <h3 className="my-2 font-semibold">{label}</h3>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div>
        <div className="grid grid-cols-2 gap-3">
          {photos.map((src, i) => <button key={i} onClick={() => setPhoto(i)} className="aspect-[3/4] overflow-hidden rounded-lg border border-[#e4ddcc] bg-[#f8f6ee]">
            <img className="size-full object-contain" src={`data:image/jpeg;base64,${src}`} alt={`听写照片 ${i + 1}`} />
          </button>)}
        </div>
        {!photos.length && <p className="text-sm text-ink-soft">照片已过 90 天保存期</p>}
        {paper.comment && <p className="mt-3 whitespace-pre-wrap"><span className="block text-sm text-ink-soft">老师评语</span>{paper.comment}</p>}
      </div>
      {paper.status === 'submitted' ? <p>待复核</p> : <ul className="grid gap-x-5 lg:grid-cols-2">
        {paper.words.map((w,i) => {
          const v = paper.verdicts[i]
          const errors = v ? [v.spelling !== 'correct' && '拼写', v.meaning !== 'correct' && '释义', v.pos !== 'correct' && '词性'].filter(Boolean) : []
          return <li key={i} className="flex items-center justify-between gap-2 border-b border-[#e4ddcc] py-2.5">
            <span className="font-word">{w.text}</span>
            {!v ? '待复核' : errors.length ? <b className="rounded-md bg-[#fcece7] px-2 py-1 text-sm text-[#963f29]">{errors.join('、')}{v.meaning === 'close' && errors.length === 1 ? '接近' : '有误'}</b> : <span aria-label="正确" role="img" className="text-[#478043]"><Icon name="check" size={17} /></span>}
          </li>
        })}
      </ul>}
    </div>
    <Modal wide open={photo !== undefined} title="听写照片" onClose={() => setPhoto(undefined)}>
      {photo !== undefined && <Photos photos={photos} initial={photo} />}
    </Modal>
  </div>
}
