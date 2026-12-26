import { useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Pack } from '../../lib/content'
import { deleteStudentAssignment, errMessage, invalidate, updateStudent, useAction, useAllPacks, useContentIndex, useGroups, useRecordings, useStudentProgress, useStudentReport, useTeacherBase } from '../data'
import { BookSelect, GroupChips } from '../pickers'
import { fmtDate, fmtDateTime, fmtDuration, isPast, fmtRelative, fmtSeconds, fmtTime, zhLabel } from '../format'
import type { AttemptActivity, AttemptRecord, Recording, ReviewDay, Student, StudentAssignment, StudentProgressDetail, WordState } from '../types'
import { ConfirmDialog, Empty, LoadError, Notice, PageHeader, Panel, Spinner, StackBar, TButton, UnitStatusPill, WordStatusChip, tdCls, thCls } from '../ui'
import { fmtDue, unitLabel } from '../taskFormat'
import { BooksPanel } from './BooksPanel'

const ACTIVITY: Record<AttemptActivity, string> = {
  S1_view: '认识新词',
  S2_tap: '拼读拆分',
  S3_blank: '局部挖空',
  S4_assemble: '拼接',
  S5_spell: '整词拼写',
  S6_discriminate: '辨析',
  FLASHCARD_self: '闪卡自评',
  MC_listen_spelling: '听音选拼写',
  MC_meaning_word: '看意思选词',
  MC_word_meaning: '看词选意思',
  T1_find: '课文圈词',
  T2_view: '重点句讲解',
  T3_complete: '完成跟读',
  T4_order: '句子排序',
  T4_cloze: '课文填空',
  T4_roleplay: '角色扮演',
  BT_spell: '听写',
  D_spell: '拼写',
}

/** Where the answer was given: the same question type means different things in learning vs review. */
const CONTEXT: Record<AttemptRecord['context'], string> = {
  learn: '',
  group_quiz: '小测验：',
  unit_quiz: '单元小测：',
  review: '复习：',
  practice: '单词练习：',
  relearn: '再学一次：',
  book_test: '毕业测试：',
  dictation: '听写：',
}

function activityLabel(a: AttemptRecord): string {
  const ctx = CONTEXT[a.context] ?? ''
  // learning stages are self-explanatory; prefix quizzes / review / relearn so a miss is not read as a failed review
  return a.activity.startsWith('MC_') || a.activity.startsWith('FLASHCARD') || a.context === 'review' || a.context === 'relearn' || a.context === 'book_test' || a.context === 'dictation' ? ctx + ACTIVITY[a.activity] : ACTIVITY[a.activity]
}

const NO_SCORE: ReadonlySet<AttemptActivity> = new Set(['S1_view', 'T2_view', 'T3_complete'])

export function StudentDetailPage() {
  const { studentId } = useParams()
  const base = useTeacherBase()
  const { data: packs, error } = useAllPacks()
  const q = useStudentProgress(studentId)
  const detail = q.data
  const back = `${base}/students`

  if (!detail) {
    return q.error ? (
      <div>
        <Link to={back} className="mb-3 inline-flex min-h-11 items-center font-display text-ink-soft hover:text-ink">
          ← 返回学生列表
        </Link>
        <LoadError
          message={
            q.errorStatus === 404
              ? '找不到这个学生（可能已被删除）。'
              : q.errorStatus === 403
                ? '没有权限查看该学生档案。'
                : q.error
          }
        />
      </div>
    ) : (
      <Spinner />
    )
  }
  const { student } = detail

  return (
    <>
      <Link to={back} className="mb-2 inline-flex min-h-11 items-center font-display text-ink-soft hover:text-ink">
        ← 学生列表
      </Link>
      {q.error && (
        <Notice tone="warn" className="mb-3 flex items-center justify-between gap-2">
          <span>刷新失败（{q.error}），以下为上次数据</span>
          <TButton onClick={() => invalidate(`progress:${student.id}`)}>重试</TButton>
        </Notice>
      )}
      <PageHeader
        title={student.displayName}
        actions={<Link className="y-btn y-btn-primary" to={`${base}/assign?students=${student.id}`}>布置任务</Link>}
        subtitle={
          <>
            学号 <span className="font-word text-ink">{student.studentNumber}</span> · 最近活跃 {fmtRelative(student.lastActiveAt)}
          </>
        }
      />
      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <SettingsPanel student={detail.student} />
        <AssignmentsPanel student={detail.student} assignments={detail.assignments} />
      </div>
      {error ? <p className="text-[#c2410c]">内容加载失败：{error}</p> : !packs ? <Spinner /> : <Body detail={detail} packs={packs} />}
    </>
  )
}

function Body({ detail, packs }: { detail: StudentProgressDetail; packs: Pack[] }) {
  // the student's books only (decisions.md #75)
  const wordTotal = detail.books.reduce((n, b) => n + b.wordCounts.total, 0)
  const masteredN = detail.books.reduce((n, b) => n + b.wordCounts.mastered + b.wordCounts.graduated, 0)
  const grantedUnits = new Set(detail.units.map((u) => u.unitId))
  const bookPacks = packs.filter((p) => grantedUnits.has(p.unit.id))
  const ids = detail.books.map((b) => b.bookId)
  const currentBookId = detail.student.currentBookId && ids.includes(detail.student.currentBookId) ? detail.student.currentBookId : (ids[0] ?? null)
  // review days in the last 30 calendar days (incl. days the child never opened the app); today only counts once finished
  const reviewDays = detail.reviewHistory.filter((d) => d.status !== 'today')
  const doneDays = reviewDays.filter((d) => d.status === 'done').length
  const missedDays = reviewDays.length - doneDays
  const startedUnits = detail.units.filter((u) => u.status !== 'not_started').length
  // Gate 6: one single request for all units' recordings of this student profile
  const recordingsQ = useRecordings(detail.student.id)
  const recordingsByUnit = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of recordingsQ.data?.items ?? []) {
      m.set(r.unitId, [...(m.get(r.unitId) ?? []), r])
    }
    return m
  }, [recordingsQ.data])

  return (
    <div className="flex flex-col gap-6">
      <BooksPanel student={detail.student} books={detail.books} tests={detail.bookTests} currentBookId={currentBookId} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="累计学习用时" value={fmtDuration(detail.totalTimeSpentMs)} />
        <Stat label="已掌握单词" value={`${masteredN} / ${wordTotal}`} sub="开通的册" />
        <Stat
          label="按时复习（近 30 天）"
          value={reviewDays.length ? `${doneDays} / ${reviewDays.length} 天` : '—'}
          sub={reviewDays.length ? (missedDays ? `有 ${missedDays} 天未完成复习` : '该复习的日子都复习了') : '还没有到期要复习的词'}
        />
        <Stat label="学过的单元" value={`${startedUnits} 个`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="单元进度">
          {detail.units.filter((u) => u.status !== 'not_started').length === 0 ? (
            <Empty>还没有开始任何单元。</Empty>
          ) : (
            <ul>
              {detail.units.filter((u) => u.status !== 'not_started').map((u) => {
                const c = u.wordCounts
                return (
                  <li key={u.unitId} className="border-b border-ink/5 px-5 py-4 last:border-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-display text-lg">{u.unitTitle ?? u.unitId}</span>
                      <UnitStatusPill status={u.status} />
                    </div>
                    {c && (
                      <StackBar
                        className="mt-3"
                        parts={[
                          { value: c.graduated, color: 'var(--status-graduated)', label: '已毕业' },
                          { value: c.mastered, color: 'var(--status-mastered)', label: '已掌握' },
                          { value: c.learning, color: 'var(--status-learning)', label: '学习中' },
                          { value: c.dormant, color: 'var(--status-dormant)', label: '沉睡' },
                          { value: c.notStarted, color: 'var(--status-not-started)', label: '未学' },
                        ]}
                      />
                    )}
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
                      <span>开始 {fmtDate(u.startedAt)}</span>
                      <span>完成 {fmtDate(u.completedAt)}</span>
                      <span>用时 {fmtDuration(u.timeSpentMs)}</span>
                      {c && <span>已掌握 {c.mastered + c.graduated}/{c.total}</span>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
        <ReviewPanel days={detail.reviewHistory} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <WordStatusPanel packs={bookPacks} states={detail.wordStates} />
        <ActivityPanel attempts={detail.recentAttempts} packs={packs} />
      </div>

      {bookPacks.map((p) => (
        <RecordingsPanel
          key={p.unit.id}
          studentId={detail.student.id}
          pack={p}
          items={recordingsByUnit.get(p.unit.id) ?? []}
          loading={!recordingsQ.data && !recordingsQ.error}
          error={recordingsQ.error}
        />
      ))}
    </div>
  )
}

/** 当前册 + groups, saved as soon as they change. */
function SettingsPanel({ student }: { student: Student }) {
  const idx = useContentIndex().data
  const groups = useGroups().data?.items ?? []
  const { busy, error, run } = useAction()
  const [saved, setSaved] = useState<string | null>(null)
  const save = async (body: Parameters<typeof updateStudent>[1], msg: string) => {
    setSaved(null)
    if (await run(() => updateStudent(student, body))) setSaved(msg)
  }
  return (
    <Panel title="设置">
      <div className="flex flex-col gap-4 px-5 py-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">当前册</span>
          <BookSelect
            idx={idx}
            value={student.currentBookId ?? student.books[0]?.bookId ?? ''}
            className="max-w-xs"
            onChange={(v) => void save({ currentBookId: v }, '当前册已保存')}
          />
          <span className="text-xs text-ink-soft">学生首页的单元地图默认打开这一册（学生也可以在开通的册之间切换）。选择还没开通的册会同时开通它。</span>
        </label>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">分组</span>
          <GroupChips groups={groups} value={student.groupIds} onChange={(ids) => void save({ groupIds: ids }, '分组已保存')} />
        </div>
        <p className="min-h-5 text-sm" aria-live="polite">
          {busy ? <span className="text-ink-soft">保存中…</span> : error ? <span className="text-[#c2410c]">{error}</span> : saved ? <span className="text-[var(--status-graduated)]">✓ {saved}</span> : null}
        </p>
      </div>
    </Panel>
  )
}

function AssignmentsPanel({ student, assignments }: { student: Student; assignments: StudentAssignment[] }) {
  const base = useTeacherBase()
  const [removing, setRemoving] = useState<StudentAssignment | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const report = useStudentReport(student.id)
  const index = useContentIndex().data
  // Migrated individual assignments retain their original IDs and cancellation control.
  const legacyIds = new Set(assignments.map(a => a.id))
  const tasks = report.data?.tasks ?? []
  const cancelled = new Set(tasks.filter(t => t.cancelledAt).map(t => t.id))
  const legacy = assignments.filter(a => !cancelled.has(a.id))
  const rows = tasks.flatMap(task => {
    const pupil = task.recipients.find(r => r.studentId === student.id)
    if (!pupil || task.cancelledAt || legacyIds.has(task.id)) return []
    return [...new Set(pupil.items.map(i => i.unitId))].map(unitId => {
      const items = pupil.items.filter(i => i.unitId === unitId)
      return { task, unitId, items, assignedAt: pupil.assignedAt }
    })
  })
  const labels: Record<string, string> = { read: '点读预习', learn: '单词学习', dictate: '单词听写' }
  return (
    <Panel
      title="布置的单元"
      actions={
        <Link to={`${base}/assign?students=${student.id}`} className="y-btn y-btn-secondary y-btn-sm">
          + 布置任务
        </Link>
      }
    >
      {msg && <Notice className="mx-5 mt-4">{msg}</Notice>}
      {report.error && <LoadError message={report.error} />}
      {report.loading && !report.data && <Spinner />}
      {report.data && !report.error && legacy.length === 0 && rows.length === 0 ? (
        <Empty>还没有给这个学生布置单元。</Empty>
      ) : (
        <ul>
          {rows.map(({ task, unitId, items, assignedAt }) => (
            <li key={`${task.id}:${unitId}`} className="border-b border-ink/5 last:border-0">
              <Link to={`${base}/tasks/${task.id}?student=${student.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-bg-deep">
                <div className="min-w-40 flex-1">
                  <div className="font-display text-base">{unitLabel(index, unitId).title}</div>
                  <div className="text-xs text-ink-soft">{task.groupName ?? '指定学生'} · {items.map(i => labels[i.module] ?? i.module).join('、')}</div>
                  <div className="text-xs text-ink-soft">布置于 {fmtDate(assignedAt)} · {fmtDue(task.dueAt).text}</div>
                </div>
                <UnitStatusPill status={items.every(i => i.completedAt) ? 'completed' : items.some(i => i.done || i.quizDone || i.position || i.completedAt) ? 'in_progress' : 'not_started'} />
              </Link>
            </li>
          ))}
          {legacy.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 border-b border-ink/5 px-5 py-3 last:border-0">
              <div className="min-w-40 flex-1">
                <div className="font-display text-base">{a.unitTitle ?? a.unitId}</div>
                <div className="text-xs text-ink-soft">
                  布置于 {fmtDate(a.createdAt)} · {a.dueAt ? <span className={isPast(a.dueAt) && a.progressStatus !== 'completed' ? 'text-[#c2410c]' : ''}>截止 {fmtDateTime(a.dueAt)}</span> : '不设截止时间'}
                </div>
              </div>
              <UnitStatusPill status={a.progressStatus} />
              <TButton variant="quiet" className="hover:!text-[#c2410c]" onClick={() => setRemoving(a)}>
                取消布置
              </TButton>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!removing}
        danger
        title="取消布置"
        confirmLabel="取消布置"
        message={removing && <>不再把「{removing.unitTitle ?? removing.unitId}」布置给 {student.displayName}？学习进度和作答记录不受影响。</>}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const a = removing
          setRemoving(null)
          if (!a) return
          deleteStudentAssignment(student.id, a.unitId).then(
            () => setMsg(`已取消「${a.unitTitle ?? a.unitId}」。`),
            (e: unknown) => setMsg(`取消失败：${errMessage(e)}`),
          )
        }}
      />
    </Panel>
  )
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[18px] border-2 border-ink bg-card px-4 py-3 shadow-[0_3px_0_rgba(43,42,76,0.12)]">
      <div className="text-xs text-ink-soft">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold">{value}</div>
      {sub && <div className="text-xs text-ink-soft">{sub}</div>}
    </div>
  )
}

function WordStatusPanel({ packs, states }: { packs: Pack[]; states: WordState[] }) {
  const byId = new Map(states.map((s) => [s.wordId, s]))
  return (
    <Panel title="每个词的状态">
      <div className="max-h-[480px] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 border-b-2 border-ink/10 bg-card">
            <tr>
              <th className={thCls}>单词</th>
              <th className={thCls}>状态</th>
              <th className={thCls}>下次复习</th>
            </tr>
          </thead>
          <tbody>
            {packs.flatMap((p) =>
              p.words.map((w) => {
                const s = byId.get(w.id)
                const status = s?.status ?? 'not_started'
                const next = s?.nextReviewAt
                return (
                  <tr key={w.id} className="border-b border-ink/5 last:border-0">
                    <td className={tdCls}>
                      <span className="font-word text-base font-bold">{w.text}</span>
                      <span className="ml-2 text-xs text-ink-soft">{zhLabel(w.zh)}</span>
                    </td>
                    <td className={tdCls}>
                      <WordStatusChip status={status} long />
                    </td>
                    <td className={`${tdCls} text-ink-soft`}>
                      {status === 'graduated'
                        ? '不再自动复习'
                        : s?.needsRelearn || status === 'dormant'
                          ? '需要再学一次'
                          : next
                            ? `${fmtDate(next)}${isPast(next) ? '（已逾期）' : ''}`
                            : '—'}
                    </td>
                  </tr>
                )
              }),
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function ActivityPanel({ attempts, packs }: { attempts: AttemptRecord[]; packs: Pack[] }) {
  const wordById = useMemo(() => new Map(packs.flatMap((p) => p.words.map((w) => [w.id, w] as const))), [packs])
  // answers to meaning questions are stored as the chosen word's id: show what the child actually saw
  const answerText = (a: AttemptRecord) => {
    // …or as "opt:<text>" when it was one of the word's own options (a word from outside the unit)
    if (a.answer?.startsWith('opt:')) {
      const text = a.answer.slice(4)
      const d = (a.wordId ? wordById.get(a.wordId) : undefined)?.reviewDistractors
      const o = [...(d?.meaningOptions ?? []), ...(d?.wordOptions ?? [])].find((x) => x.text === text)
      return a.activity === 'MC_word_meaning' ? (o?.zh ?? text) : text
    }
    const w = a.answer ? wordById.get(a.answer) : undefined
    if (!w) return a.answer
    return a.activity === 'MC_word_meaning' ? w.zh : w.text
  }
  const groups = useMemo(() => {
    const m = new Map<string, AttemptRecord[]>()
    for (const a of attempts) {
      const k = fmtDate(a.clientTs)
      m.set(k, [...(m.get(k) ?? []), a])
    }
    return [...m.entries()]
  }, [attempts])
  return (
    <Panel title="最近的学习记录">
      {attempts.length === 0 ? (
        <Empty>还没有学习记录。</Empty>
      ) : (
        <div className="max-h-[480px] overflow-auto px-5 py-3">
          {groups.map(([day, list]) => (
            <div key={day} className="mb-3">
              <div className="sticky top-0 bg-card py-1 text-xs font-semibold text-ink-soft">{day}</div>
              <ul>
                {list.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 border-b border-ink/5 py-2 text-sm last:border-0">
                    <span className="w-11 shrink-0 text-xs text-ink-soft">{fmtTime(a.clientTs)}</span>
                    <span className="min-w-0 flex-1">
                      {activityLabel(a)}
                      {a.wordId && <span className="ml-2 font-word font-bold">{wordById.get(a.wordId)?.text ?? ''}</span>}
                      {!a.correct && a.answer && (
                        <span className="ml-2 text-xs text-ink-soft">
                          {a.activity === 'S5_spell' || a.activity === 'S3_blank' ? '写成' : '选了'} “{answerText(a)}”
                        </span>
                      )}
                    </span>
                    {a.responseMs ? <span className="hidden text-xs text-ink-soft sm:inline">{fmtSeconds(a.responseMs)}</span> : null}
                    {NO_SCORE.has(a.activity) ? (
                      <span className="w-14 text-right text-xs text-ink-soft">完成</span>
                    ) : a.correct ? (
                      <span className="w-14 text-right text-xs text-[var(--status-graduated)]">✓ 正确</span>
                    ) : (
                      <span className="w-14 text-right text-xs text-[#b45309]">{a.hintsUsed ? '用了提示' : '答错'}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}

const DAY_LABEL: Record<ReviewDay['status'], string> = { done: '完成', partial: '没做完', missed: '没打开', today: '今天（还没做完）' }

function ReviewPanel({ days }: { days: ReviewDay[] }) {
  const max = Math.max(1, ...days.map((d) => d.plannedCount))
  return (
    <Panel title="复习情况（近 30 天，有到期词的日子）">
      {days.length === 0 ? (
        <Empty>还没有到期要复习的词。</Empty>
      ) : (
        <div className="px-5 py-4">
          <div className="flex h-36 items-end gap-1.5">
            {days.map((d) => (
              <div
                key={d.date}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                title={`${Number(d.date.slice(5, 7))}月${Number(d.date.slice(8))}日：${DAY_LABEL[d.status]}，${d.completedCount}/${d.plannedCount} 个词`}
              >
                <div
                  className={`relative w-full max-w-7 rounded-md ${d.status === 'missed' ? 'bg-[#fecaca]' : 'bg-[var(--status-not-started)]'}`}
                  style={{ height: `${Math.max(8, (d.plannedCount / max) * 100)}%` }}
                >
                  <div className="absolute inset-x-0 bottom-0 rounded-md bg-[var(--status-mastered)]" style={{ height: `${(d.completedCount / Math.max(1, d.plannedCount)) * 100}%` }} />
                </div>
                <span className="text-[10px] leading-tight text-ink-soft">
                  {Number(d.date.slice(5, 7))}/{Number(d.date.slice(8))}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-ink-soft">
            <span className="flex items-center gap-1">
              <i className="inline-block h-3 w-3 rounded-sm bg-[var(--status-mastered)]" /> 复习完成的词
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-3 w-3 rounded-sm bg-[var(--status-not-started)]" /> 当天要复习、没做完的词
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-3 w-3 rounded-sm bg-[#fecaca]" /> 有词到期但没打开 App
            </span>
          </div>
        </div>
      )}
    </Panel>
  )
}

function RecordingsPanel({
  studentId,
  pack,
  items,
  loading,
  error,
}: {
  studentId: string
  pack: Pack
  items: Recording[]
  loading: boolean
  error: string | null
}) {
  const [playing, setPlaying] = useState<string | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const bySentence = useMemo(() => {
    const m = new Map<string, Recording[]>()
    for (const r of items) m.set(r.sentenceId, [...(m.get(r.sentenceId) ?? []), r])
    return m
  }, [items])

  const onPlay = (r: Recording) => {
    const el = audioRef.current
    if (!el || !r.playUrl) return
    setPlayError(null)
    if (playing === r.id) {
      el.pause()
      setPlaying(null)
      return
    }
    // Signed URLs expire; refetch the list first if this one is stale.
    if (r.playUrlExpiresAt && new Date(r.playUrlExpiresAt).getTime() < Date.now()) {
      invalidate(`recordings:${studentId}:all`)
      setPlayError('播放地址已过期，已刷新，请再点一次。')
      return
    }
    el.src = r.playUrl
    setPlaying(r.id)
    el.play().catch(() => {
      setPlaying(null)
      setPlayError('录音播放失败，请稍后再试。')
    })
  }

  return (
    <Panel title={`跟读录音 · ${pack.unit.title}`}>
      <audio ref={audioRef} preload="none" onEnded={() => setPlaying(null)} onError={() => playing && (setPlaying(null), setPlayError('录音播放失败，请稍后再试。'))} hidden />
      {playError && (
        <Notice tone="warn" className="mx-5 mt-4">
          {playError}
        </Notice>
      )}
      {error && items.length === 0 ? (
        <LoadError message={error} />
      ) : loading ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty>还没有跟读录音（学生完成课文「一起读」后会出现在这里）。</Empty>
      ) : (
        <div className="grid gap-4 p-5 lg:grid-cols-2">
          {pack.texts.map((t) => (
            <div key={t.id} className="rounded-2xl border-2 border-ink/10">
              <div className="border-b-2 border-ink/10 px-4 py-2 font-display">
                {t.title} <span className="text-xs text-ink-soft">{t.kind === 'dialogue' ? '对话' : '短文'}</span>
              </div>
              <ul>
                {t.sentences.map((s) => {
                  const recs = bySentence.get(s.id) ?? []
                  return (
                    <li key={s.id} className="border-b border-ink/5 px-4 py-2.5 last:border-0">
                      <div className="font-word text-[15px]">
                        {s.speaker && <span className="mr-1 text-xs font-sans text-ink-soft">{s.speaker}:</span>}
                        {s.text}
                      </div>
                      {recs.length === 0 ? (
                        <div className="mt-1 text-xs text-ink-soft">没有录音</div>
                      ) : (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {recs.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => onPlay(r)}
                              className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-3 text-sm ${playing === r.id ? 'border-ink bg-sky' : 'border-ink/20 bg-white hover:border-ink'}`}
                            >
                              <span aria-hidden>{playing === r.id ? '■' : '▶'}</span>
                              {r.activity === 'T3_readalong' ? '跟读' : '角色扮演'}
                              <span className="text-xs text-ink-soft">
                                {fmtSeconds(r.durationMs)} · {fmtDateTime(r.clientTs)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Panel>
  )
}
