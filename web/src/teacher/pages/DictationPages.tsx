import '../../dictation/dictation.css'
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { scoreDictation } from '../../dictation/grade'
import { fakeComment, fakeGrade, loadDemoDictation, PACE_LABEL, scoreOf, type GradedItem, type MeaningVerdict, type Pace, type PosVerdict, type SpellingVerdict } from '../../dictation/mock'
import { play } from '../../lib/audio'
import type { Pack, Word } from '../../lib/content'
import { bookName, useAllPacks, useContentIndex, useGroups, useStudents, useTeacherBase } from '../data'
import { todayInputValue } from '../format'
import type { Student } from '../types'
import { Field, inputCls, Modal, Notice, PageHeader, Panel, Spinner, tdCls, TButton, thCls } from '../ui'

/**
 * 听写, teacher side (docs/dictation-design.md §5). LAYOUT ROUND: lists, statuses and marks are
 * mock data; publishing does not save anything yet. Real students and real words are used so the
 * screens look like they will.
 */

type AttemptStatus = 'assigned' | 'listening' | 'listened' | 'grading' | 'review' | 'done' | 'failed'
const STATUS: Record<AttemptStatus, { label: string; cls: string }> = {
  assigned: { label: '未开始', cls: 'bg-[var(--status-not-started)]' },
  listening: { label: '听写中', cls: 'bg-sky' },
  listened: { label: '待拍照', cls: 'bg-sky' },
  grading: { label: '批改中', cls: 'bg-sky' },
  review: { label: '待确认', cls: 'bg-sun' },
  done: { label: '已完成', cls: 'bg-grass/20' },
  failed: { label: '批改失败', cls: 'bg-coral/20' },
}
const DEMO_STATUSES: AttemptStatus[] = ['review', 'done', 'listened', 'done', 'assigned', 'grading', 'listening', 'failed']

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

function gradeText(correct: number, total: number): string {
  const g = scoreDictation([...Array(correct).fill('correct'), ...Array(total - correct).fill('wrong')]).grade
  return g ? `${g.letter} ${g.label}`.trim() : '—'
}

// ------------------------------------------------------------------ list page

export function DictationListPage() {
  const base = useTeacherBase()
  const students = useStudents().data?.items
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const rows = (students ?? []).slice(0, 8).map((s, i) => {
    const status = DEMO_STATUSES[i % DEMO_STATUSES.length]
    const total = 20
    const spelling = 13 + (hash(s.id) % 7)
    return { s, status, total, spelling, flags: status === 'review' ? 2 : 0 }
  })

  return (
    <div>
      <PageHeader
        title="听写"
        subtitle="系统按每个学生学过的词，挑出最需要检查的词；学生听写后拍照上传，自动批改。"
        actions={<TButton variant="primary" onClick={() => setOpen(true)}>布置听写</TButton>}
      />
      <Notice tone="warn" className="mb-4">试用版：这一页的数据都是示例，布置不会保存。请看看布局和流程是否合适。</Notice>
      {msg && <Notice tone="success" className="mb-4">{msg}</Notice>}
      <Panel title={<>12月10日 听写 <span className="ml-2 text-sm font-normal text-ink-soft">每人 20 个词 · 速度中 · 截止 12月14日</span></>}>
        {!students ? <Spinner /> : rows.length === 0 ? (
          <p className="px-5 py-8 text-center text-ink-soft">还没有学生。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b-2 border-ink/10"><th className={thCls}>学生</th><th className={thCls}>状态</th><th className={thCls}>拼写</th><th className={thCls}>等级</th><th className={thCls}>中文 · 词性 写对</th><th className={thCls} /></tr></thead>
              <tbody>
                {rows.map(({ s, status, total, spelling, flags }) => {
                  const graded = status === 'review' || status === 'done'
                  return (
                    <tr key={s.id} className="border-b border-ink/5 last:border-0">
                      <td className={tdCls}><span className="font-display">{s.displayName}</span><span className="ml-2 font-word text-xs text-ink-soft">{s.studentNumber}</span></td>
                      <td className={tdCls}><span className={`inline-flex rounded-full border-2 border-ink/15 px-2.5 py-0.5 font-display ${STATUS[status].cls}`}>{STATUS[status].label}{flags ? ` ${flags}` : ''}</span></td>
                      <td className={tdCls}>{graded ? <strong className="font-display text-base">{spelling} / {total}</strong> : '—'}</td>
                      <td className={tdCls}>{status === 'done' ? gradeText(spelling, total) : status === 'review' ? <span className="text-ink-soft">待确认</span> : '—'}</td>
                      <td className={tdCls}>{graded ? `${Math.min(total, spelling + 4)} · ${Math.min(total, spelling + 2)}` : '—'}</td>
                      <td className={`${tdCls} text-right`}>
                        {graded || status === 'failed' ? <Link className="font-display underline underline-offset-4" to={`${base}/dictation/review/${s.id}`}>{status === 'review' ? '去确认' : status === 'failed' ? '查看' : '查看'}</Link> : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {open && <DictationAssignDialog onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); setMsg(m) }} />}
    </div>
  )
}

// ------------------------------------------------------------------ assign dialog

type Reason = '要再学' | '快忘了' | '还没掌握' | '常写错' | '刚学的' | '到期复习'
interface Pick { word: Word; unitTitle: string; reason: Reason }
const REASONS: Reason[] = ['要再学', '快忘了', '还没掌握', '常写错', '刚学的', '到期复习']
const REASON_CLS: Record<Reason, string> = { 要再学: 'bg-coral/15', 快忘了: 'bg-[var(--status-dormant)]/40', 还没掌握: 'bg-sun/40', 常写错: 'bg-coral/10', 刚学的: 'bg-sky', 到期复习: 'bg-grass/15' }

/** Mock of design §2.2: words of the units up to the student's book, in a per-student order, with a reason. */
function recommend(student: Student, packs: Pack[], n: number, firstBook: string | undefined): Pick[] {
  packs = packs.filter((p) => p.textbook.id === student.textbookId) // only the current textbook
  const book = student.currentBookId ?? firstBook
  const bookIdx = packs.findIndex((p) => p.book.id === book)
  const pool = packs.slice(0, Math.max(1, packs.findIndex((p, i) => i > bookIdx && p.book.id !== book)) || packs.length)
  const seen = new Set<string>()
  const words: Pick[] = []
  for (const p of pool) for (const w of p.words) {
    if (seen.has(w.text.toLowerCase())) continue
    seen.add(w.text.toLowerCase())
    words.push({ word: w, unitTitle: p.unit.title, reason: REASONS[0] })
  }
  const h = hash(student.id)
  return words
    .map((x, i) => ({ x, k: hash(`${h}:${x.word.id}`) + i }))
    .sort((a, b) => a.k - b.k)
    .slice(0, n)
    .map(({ x }, i) => ({ ...x, reason: REASONS[Math.min(REASONS.length - 1, Math.floor((i / n) * REASONS.length))] }))
}

export function DictationAssignDialog({ initialStudentIds, onClose, onDone }: { initialStudentIds?: string[]; onClose: () => void; onDone: (msg: string) => void }) {
  const idx = useContentIndex().data
  const packsQ = useAllPacks()
  const packs = packsQ.data
  const students = useStudents().data?.items
  const groups = useGroups().data?.items ?? []
  const [sel, setSel] = useState<Set<string>>(() => new Set(initialStudentIds ?? []))
  const [count, setCount] = useState(20)
  const [due, setDue] = useState('')
  const [more, setMore] = useState(false)
  const [pace, setPace] = useState<Pace>('normal')
  const [replay, setReplay] = useState<'unlimited' | 'once' | 'off'>('unlimited')
  const [scope, setScope] = useState<string[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [edits, setEdits] = useState<Record<string, Pick[]>>({})
  const firstBook = idx?.units[0]?.book.id

  const scoped = useMemo(() => (packs ?? []).filter((p) => scope.length === 0 || scope.includes(p.unit.id)), [packs, scope])
  const listOf = (s: Student) => edits[s.id] ?? recommend(s, scoped, count, firstBook)
  const toggle = (id: string) => setSel((x) => (x.has(id) ? new Set([...x].filter((y) => y !== id)) : new Set([...x, id])))
  const chosen = (students ?? []).filter((s) => sel.has(s.id))

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="布置听写"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={sel.size === 0} onClick={() => onDone(`（试用版，未保存）已给 ${sel.size} 名学生布置听写，每人最多 ${count} 个词。`)}>
            {sel.size ? `布置给 ${sel.size} 名学生` : '请选择学生'}
          </TButton>
        </>
      }
    >
      {!students || !packs ? (
        packsQ.error ? <p className="text-[#c2410c]">单元内容加载失败：{packsQ.error}</p> : <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold">学生</span>
              <span className="text-ink-soft">快速选择：</span>
              {groups.map((g) => (
                <TButton key={g.id} size="sm" onClick={() => setSel((x) => new Set([...x, ...students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)]))}>{g.name}</TButton>
              ))}
              <TButton size="sm" onClick={() => setSel(new Set(students.map((s) => s.id)))}>全选</TButton>
              {sel.size > 0 && <TButton size="sm" variant="ghost" onClick={() => setSel(new Set())}>清空</TButton>}
            </div>
            <ul className="grid max-h-[28vh] gap-1.5 overflow-y-auto rounded-xl border-2 border-ink/10 p-2 sm:grid-cols-2">
              {students.map((s) => (
                <li key={s.id}>
                  <label className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5 ${sel.has(s.id) ? 'bg-sun/30' : 'hover:bg-ink/5'}`}>
                    <input type="checkbox" className="h-5 w-5 accent-[var(--ink)]" checked={sel.has(s.id)} onChange={() => toggle(s.id)} aria-label={s.displayName} />
                    <span className="min-w-0 flex-1"><span className="font-display">{s.displayName}</span><span className="block text-xs text-ink-soft">当前册：{bookName(idx, s.currentBookId)}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="每人最多几个词" hint="系统从每个学生当前教材里学过的词中，挑最需要检查的；学过的词不够时会少一些">
              {(id) => (
                <div className="flex items-center gap-2">
                  <TButton aria-label="少 5 个" onClick={() => setCount((c) => Math.max(5, c - 5))}>−</TButton>
                  <input id={id} type="number" min={1} max={50} className={`${inputCls} w-24 text-center`} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
                  <TButton aria-label="多 5 个" onClick={() => setCount((c) => Math.min(50, c + 5))}>+</TButton>
                  <span className="text-sm text-ink-soft">约 {Math.round((count * 16) / 60)} 分钟</span>
                </div>
              )}
            </Field>
            <Field label="截止日期（可选）" hint="截止时间为当天 23:59">
              {(id) => <input id={id} type="date" min={todayInputValue()} className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />}
            </Field>
          </div>

          <div>
            <button type="button" className="font-display text-sm text-ink-soft underline underline-offset-4" onClick={() => setMore((m) => !m)}>{more ? '收起更多设置' : '更多设置'}（范围、速度、再听一遍）</button>
            {more && (
              <div className="mt-3 grid gap-4 rounded-xl bg-bg p-4 sm:grid-cols-3">
                <Field label="只从这些单元里出">
                  {(id) => (
                    <select id={id} multiple className={`${inputCls} h-28`} value={scope} onChange={(e) => setScope(Array.from(e.target.selectedOptions, (o) => o.value))}>
                      {packs.map((p) => <option key={p.unit.id} value={p.unit.id}>{p.book.name} · {p.unit.title}</option>)}
                    </select>
                  )}
                </Field>
                <Field label="速度（每个词之后等多久）">
                  {(id) => (
                    <select id={id} className={inputCls} value={pace} onChange={(e) => setPace(e.target.value as Pace)}>
                      <option value="slow">{PACE_LABEL.slow}（15 秒）</option>
                      <option value="normal">{PACE_LABEL.normal}（10 秒）</option>
                      <option value="fast">{PACE_LABEL.fast}（6 秒）</option>
                    </select>
                  )}
                </Field>
                <Field label="再听一遍">
                  {(id) => (
                    <select id={id} className={inputCls} value={replay} onChange={(e) => setReplay(e.target.value as typeof replay)}>
                      <option value="unlimited">不限次数</option>
                      <option value="once">每个词 1 次</option>
                      <option value="off">不允许</option>
                    </select>
                  )}
                </Field>
                <p className="text-xs text-ink-soft sm:col-span-3">不选单元 = 从学生当前教材里学过的所有单元出。学生在听写时也可以把速度调慢或调快。</p>
              </div>
            )}
          </div>

          {chosen.length > 0 && (
            <div>
              <div className="mb-2 text-sm font-semibold">每个学生的词（系统推荐）</div>
              <ul className="flex flex-col gap-1.5">
                {chosen.map((s) => {
                  const list = listOf(s)
                  return (
                    <li key={s.id} className="rounded-xl border-2 border-ink/10 px-3 py-2">
                      <div className="flex items-center gap-3">
                        <span className="w-20 shrink-0 font-display">{s.displayName}</span>
                        <span className="min-w-0 flex-1 truncate text-sm text-ink-soft"><strong className="text-ink">{list.length} 个词</strong>：<span className="font-word">{list.slice(0, 8).map((x) => x.word.text).join(', ')}{list.length > 8 ? ' …' : ''}</span></span>
                        <TButton variant="quiet" onClick={() => setEditing(editing === s.id ? null : s.id)}>{editing === s.id ? '收起' : '调整'}</TButton>
                      </div>
                      {editing === s.id && (
                        <WordListEditor list={list} packs={packs} onChange={(next) => setEdits((e) => ({ ...e, [s.id]: next }))} onReset={edits[s.id] ? () => setEdits((e) => { const n = { ...e }; delete n[s.id]; return n }) : undefined} />
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

function WordListEditor({ list, packs, onChange, onReset }: { list: Pick[]; packs: Pack[]; onChange: (l: Pick[]) => void; onReset?: () => void }) {
  const [q, setQ] = useState('')
  const hits = q.trim().length < 1 ? [] : packs.flatMap((p) => p.words.filter((w) => w.text.toLowerCase().startsWith(q.trim().toLowerCase()) && !list.some((x) => x.word.text === w.text)).map((w) => ({ w, p }))).slice(0, 6)
  return (
    <div className="mt-2 border-t-2 border-ink/10 pt-2">
      <ul className="grid gap-1 sm:grid-cols-2">
        {list.map((x, i) => (
          <li key={x.word.id} className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-ink/5">
            <span className="w-6 text-right text-xs text-ink-soft">{i + 1}</span>
            <span className="font-word">{x.word.text}</span>
            <span className="truncate text-xs text-ink-soft">{x.word.zh}</span>
            <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs ${REASON_CLS[x.reason]}`}>{x.reason}</span>
            <button type="button" aria-label={`去掉 ${x.word.text}`} className="h-8 w-8 shrink-0 rounded-full text-ink-soft hover:bg-coral/15" onClick={() => onChange(list.filter((_, j) => j !== i))}>×</button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input className={`${inputCls} max-w-56`} placeholder="加词：输入英文" value={q} onChange={(e) => setQ(e.target.value)} />
        {hits.map(({ w, p }) => (
          <TButton key={w.id} size="sm" disabled={list.length >= 50} onClick={() => { onChange([...list, { word: w, unitTitle: p.unit.title, reason: '刚学的' }]); setQ('') }}>+ {w.text} <span className="text-xs text-ink-soft">{p.unit.title}</span></TButton>
        ))}
        {onReset && <TButton variant="quiet" onClick={onReset}>恢复推荐</TButton>}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ review page

const SPELL_LABEL: Record<SpellingVerdict, string> = { correct: '✓ 对', wrong: '✗ 错', blank: '没写', unclear: '看不清' }
const MEAN_LABEL: Record<MeaningVerdict, string> = { correct: '对', close: '接近（圈）', wrong: '不对（圈）', blank: '没写（圈）' }
const POS_LABEL: Record<PosVerdict, string> = { correct: '对', wrong: '不对（圈）', blank: '没写（圈）' }

export function DictationReviewPage() {
  const base = useTeacherBase()
  const { studentId } = useParams()
  const student = useStudents().data?.items.find((s) => s.id === studentId)
  const [items, setItems] = useState<GradedItem[] | null>(null)
  const [published, setPublished] = useState(false)
  useEffect(() => { void loadDemoDictation().then((d) => setItems(fakeGrade(d.words))) }, [])
  if (!items) return <Spinner />
  const flagged = items.filter((x) => x.flag || x.spelling === 'unclear')
  const ordered = [...flagged, ...items.filter((x) => !flagged.includes(x))]
  const s = scoreOf(items)
  const gradeLabel = s.grade ? `${s.grade.letter} ${s.grade.label}`.trim() : '等级待确认'
  const setItem = (n: number, patch: Partial<GradedItem>) => setItems((list) => list!.map((x) => (x.n === n ? { ...x, ...patch, decidedBy: 'teacher', flag: patch.spelling && patch.spelling !== 'unclear' ? null : x.flag } : x)))
  const pending = items.filter((x) => x.spelling === 'unclear').length

  return (
    <div>
      <PageHeader
        title={<>{student?.displayName ?? '学生'} · 12月10日 听写</>}
        subtitle={<>拼写 <strong>{s.correct} / {s.total}</strong>{pending ? `（${pending} 个待确认）` : ''} · <strong>{gradeLabel}</strong> · 中文写对 {s.meaningRight} · 词性写对 {s.posRight} · 2 张照片 · 批改用时 34 秒</>}
        actions={
          <>
            <Link to={`${base}/dictation`}><TButton variant="quiet">返回</TButton></Link>
            <TButton>错词再听写</TButton>
            <TButton variant="primary" disabled={pending > 0 || published} onClick={() => setPublished(true)}>{published ? '已发布给学生' : pending ? `还有 ${pending} 个要确认` : '确认并发布'}</TButton>
          </>
        }
      />
      <Notice tone="warn" className="mb-4">试用版：照片和批改结果都是示例。点击任何一个判断都可以改。分数和等级只看拼写；中文、词性不是"对"的，学生那边只会圈出来，不算错。</Notice>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Panel title="照片">
          <div className="p-4"><MockSheetPhoto items={items} /></div>
          <p className="px-4 pb-4 text-xs text-ink-soft">点击照片可以放大。照片保存 90 天后自动删除。</p>
        </Panel>
        <Panel title={<>批改结果 {flagged.length > 0 && <span className="ml-2 rounded-full bg-sun px-2 py-0.5 text-sm">{flagged.length} 个需要你看一下</span>}</>}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b-2 border-ink/10"><th className={thCls}>#</th><th className={thCls}>听写的词</th><th className={thCls}>读到的</th><th className={thCls}>拼写</th><th className={thCls}>中文</th><th className={thCls}>词性</th></tr></thead>
              <tbody>
                {ordered.map((x) => (
                  <tr key={x.n} className={`border-b border-ink/5 last:border-0 ${x.flag || x.spelling === 'unclear' ? 'bg-sun/15' : ''}`}>
                    <td className={`${tdCls} text-ink-soft`}>{x.n}</td>
                    <td className={tdCls}>
                      <button type="button" className="font-word text-base underline-offset-4 hover:underline" onClick={() => void play(x.audio)}>{x.text}</button>
                      <span className="block text-xs text-ink-soft">{x.zh} {x.posKey}</span>
                    </td>
                    <td className={tdCls}>
                      <span className="font-word text-base">{x.readEn || <span className="text-ink-soft">（空）</span>}</span>
                      {x.readEnB && x.readEnB !== x.readEn && <span className="block text-xs text-ink-soft">另一次读到：<span className="font-word">{x.readEnB}</span></span>}
                      {x.flag && <span className="block text-xs text-[#8a5a00]">{x.flag}</span>}
                      <span className="block text-xs text-ink-soft">{x.readZh} {x.readPos}{x.replays ? ` · 重听 ${x.replays} 次` : ''}</span>
                    </td>
                    <td className={tdCls}><Verdict value={x.spelling} options={['correct', 'wrong', 'blank']} labels={SPELL_LABEL} onChange={(v) => setItem(x.n, { spelling: v })} strong /></td>
                    <td className={tdCls}><Verdict value={x.meaning} options={['correct', 'close', 'wrong', 'blank']} labels={MEAN_LABEL} onChange={(v) => setItem(x.n, { meaning: v })} /></td>
                    <td className={tdCls}><Verdict value={x.pos} options={['correct', 'wrong', 'blank']} labels={POS_LABEL} onChange={(v) => setItem(x.n, { pos: v })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t-2 border-ink/10 px-5 py-3 text-sm">
            <div className="mb-1 font-semibold">给学生的评语</div>
            <p className="text-ink-soft">{fakeComment(items)}</p>
          </div>
        </Panel>
      </div>
    </div>
  )
}

function Verdict<T extends string>({ value, options, labels, onChange, strong }: { value: T; options: T[]; labels: Record<T, string>; onChange: (v: T) => void; strong?: boolean }) {
  const tone = (v: string) => (v === 'correct' ? 'bg-grass/20' : v === 'close' ? 'bg-sun/40' : v === 'unclear' ? 'bg-sun' : 'bg-coral/20')
  return (
    <select
      aria-label="判断"
      className={`min-h-9 cursor-pointer rounded-lg border border-ink/15 px-2 font-display ${strong ? 'text-base' : 'text-sm'} ${tone(value)}`}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {value === 'unclear' && <option value="unclear">看不清</option>}
      {options.map((o) => <option key={o} value={o}>{labels[o]}</option>)}
    </select>
  )
}

/** Stand-in for the child's photo: a lined sheet in a handwriting-like font with what was "read". */
function MockSheetPhoto({ items }: { items: GradedItem[] }) {
  return (
    <div className="sample-sheet" style={{ transform: 'rotate(-1deg)', fontSize: '1.1rem' }}>
      {items.map((x) => (
        <div key={x.n} className="sample-row" style={{ height: 38 }}>
          <span className="sample-n">{x.n}.</span>
          <span className="sample-en">{x.spelling === 'unclear' ? <span style={{ filter: 'blur(1.2px)' }}>{x.readEn}</span> : x.readEn}</span>
          <span className="sample-zh">{x.readZh}</span>
          <span className="sample-pos">{x.readPos}</span>
        </div>
      ))}
    </div>
  )
}
