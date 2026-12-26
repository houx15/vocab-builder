import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Icon, type IconName } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { clearIndexCache, loadIndex } from '../lib/content'
import { prefetchReview } from '../lib/prefetch'
import { collectionStore, useSession } from '../lib/session'
import {
  consumeJustPlanted,
  effectiveMood,
  isSproutKind,
  readGardenSnapshot,
  stageFromLeaves,
  writeGardenSnapshot,
} from '../lib/sprout'
import { hasTextbookPreview } from '../preview/available'
import { dateInTz } from '../teacher/taskFormat'
import {
  startOrResumeUnitDictation,
  usePupilHomeData,
  useUnitRanking,
  type DictationItem,
  type LearningTask,
  type TaskRanking,
} from './pupilData'
import { SproutHabitat, type HabitatMoment } from './SproutHabitat'
import { StudentShell } from './StudentShell'

type ModuleKey = 'read' | 'learn' | 'dictate'

const MODULE_LABELS: Record<ModuleKey, string> = {
  read: '点读',
  learn: '单词',
  dictate: '听写',
}

function formatDueBadge(dueAt: string | null | undefined, tz: string): { label: string; tone: 'urgent' | 'overdue' | 'normal' } | null {
  if (!dueAt) return null
  const endMs = Date.parse(dueAt)
  const inclusive = new Date(endMs - 60_000)
  const todayYmd = dateInTz(new Date(), tz)
  const dueYmd = dateInTz(inclusive, tz)
  const [ty, tm, td] = todayYmd.split('-').map(Number)
  const [dy, dm, dd] = dueYmd.split('-').map(Number)
  const diff = Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / 86_400_000)
  if (endMs <= Date.now()) return { label: `已过 ${dm}月${dd}日 · 仍可完成`, tone: 'overdue' }
  if (diff === 0) return { label: '今天截止', tone: 'urgent' }
  if (diff === 1) return { label: '明天截止', tone: 'urgent' }
  return { label: `${dm}月${dd}日`, tone: 'normal' }
}

function unitMetaOf(idx: ContentIndex | null, unitId: string): { title: string; bookId: string; bookName: string; wordCount: number } {
  const hit = idx?.units.find((u) => u.unit.id === unitId)
  if (!hit) return { title: unitId, bookId: '', bookName: '', wordCount: 0 }
  return { title: hit.unit.title, bookId: hit.book.id, bookName: hit.book.name, wordCount: hit.wordCount }
}

function moduleChipState(
  item: LearningTask['recipients'][number]['items'][number],
  unitWordCount: number,
): { state: 'done' | 'prog' | 'empty'; icon: IconName; label: string } {
  const mod = item.module as ModuleKey
  const base = MODULE_LABELS[mod] ?? item.module
  if (item.completedAt) {
    if (mod === 'dictate') {
      return {
        state: 'done',
        icon: 'check-circle',
        label: item.marked ? '听写 · 已批改' : '听写 · 已交卷',
      }
    }
    return { state: 'done', icon: 'check-circle', label: base }
  }
  if (item.done > 0 && item.total > 0) {
    if (mod === 'learn') {
      // Server counts S5_spell + unit_quiz = 2 * wordCount; only show real words of this unit.
      const wordsTotal = unitWordCount > 0 ? unitWordCount : item.total % 2 === 0 ? item.total / 2 : item.total
      if (item.done < wordsTotal) {
        return { state: 'prog', icon: 'prog-circle', label: `${base} ${item.done}/${wordsTotal}` }
      }
      return { state: 'prog', icon: 'prog-circle', label: `${base} · 待小测` }
    }
    return { state: 'prog', icon: 'prog-circle', label: `${base} ${item.done}/${item.total}` }
  }
  return { state: 'empty', icon: 'empty-circle', label: base }
}

export function PupilHomePage() {
  const student = useSession((s) => s.student)!
  const home = useSession((s) => s.home)
  const garden = useSession((s) => s.garden)
  const logout = useSession((s) => s.logout)
  const navigate = useNavigate()
  const location = useLocation()

  const { tasksState, dictState, allReady, anyLoading, anyError, refresh: refreshHomeData } = usePupilHomeData(student.id)
  const board = tasksState.data
  const dictations = dictState.data

  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [startingId, setStartingId] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [moment, setMoment] = useState<HabitatMoment>(null)

  useEffect(() => {
    void useSession.getState().loadHome()
    void useSession.getState().loadGarden()
  }, [])

  const grantedKey = home?.books.map((b) => b.bookId).sort().join(',')
  useEffect(() => {
    let live = true
    async function load() {
      let cat = await loadIndex()
      if (!live) return
      const catKey = [...new Set(cat.units.map((u) => u.book.id))].sort().join(',')
      if (grantedKey !== undefined && catKey !== grantedKey) {
        clearIndexCache()
        cat = await loadIndex()
      }
      if (live) setIndex(cat)
    }
    void load().catch(() => undefined)
    return () => {
      live = false
    }
  }, [grantedKey])

  // Prefetch review packs softly in background when words are due
  const dueCount = home?.review.dueCount ?? 0
  const relearnCount = home?.relearnCount ?? 0
  useEffect(() => {
    if (dueCount > 0 || relearnCount > 0) void prefetchReview()
  }, [dueCount, relearnCount])

  // Dev-only query hook (?moment=planting|leaf|evolve|recover) for motion-strip verification
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const q = new URLSearchParams(location.search).get('moment')
    if (q === 'planting') setMoment({ type: 'planting' })
    else if (q === 'leaf') setMoment({ type: 'leaf', gained: 3 })
    else if (q === 'evolve') setMoment({ type: 'evolve', fromStage: 1, toStage: 2 })
    else if (q === 'recover') setMoment({ type: 'recover' })
  }, [location.search])

  // Trigger each living moment ONCE when garden advances (never repeats on reload!)
  useEffect(() => {
    if (!garden || !student?.id) return
    const currentStage = stageFromLeaves(garden.leaves)
    const currentMood = effectiveMood(garden)
    const kind = isSproutKind(garden.sproutKind) ? garden.sproutKind : null
    const prev = readGardenSnapshot(student.id)
    const justPlanted = consumeJustPlanted(student.id)

    let nextMoment: HabitatMoment = null
    if (justPlanted) {
      nextMoment = { type: 'planting' }
    } else if (prev) {
      if (prev.mood === 'wilting' && currentMood === 'well') {
        nextMoment = { type: 'recover' }
      } else if (currentStage > prev.stage) {
        nextMoment = { type: 'evolve', fromStage: prev.stage, toStage: currentStage }
      } else if (garden.leaves > prev.leaves) {
        nextMoment = { type: 'leaf', gained: garden.leaves - prev.leaves }
      }
    }

    writeGardenSnapshot(student.id, {
      leaves: garden.leaves,
      stage: currentStage,
      mood: currentMood,
      sproutKind: kind,
    })

    if (nextMoment) {
      setMoment(nextMoment)
      const timer = window.setTimeout(() => setMoment(null), 2400)
      return () => window.clearTimeout(timer)
    }
  }, [garden, student?.id])

  const tz = board?.timezone ?? 'Asia/Shanghai'

  // Active tasks sorted: unfinished first, then earliest due date first
  const tasks = useMemo(() => {
    const raw = (board?.tasks ?? []).filter((t) => !t.cancelledAt)
    return [...raw].sort((a, b) => {
      const aRec = a.recipients[0]
      const bRec = b.recipients[0]
      const aDone = !!aRec && aRec.items.length > 0 && aRec.items.every((it) => !!it.completedAt)
      const bDone = !!bRec && bRec.items.length > 0 && bRec.items.every((it) => !!it.completedAt)
      if (aDone !== bDone) return aDone ? 1 : -1
      const at = a.dueAt ? Date.parse(a.dueAt) : Number.MAX_SAFE_INTEGER
      const bt = b.dueAt ? Date.parse(b.dueAt) : Number.MAX_SAFE_INTEGER
      return at - bt
    })
  }, [board])

  // Track which dictation IDs are already represented inside LearningTask cards
  const taskDictationIds = useMemo(() => {
    const set = new Set<string>()
    for (const t of tasks) {
      for (const r of t.recipients) {
        for (const it of r.items) {
          for (const did of it.dictationIds ?? []) set.add(did)
        }
      }
    }
    return set
  }, [tasks])

  const standaloneDictations = useMemo(() => {
    return (dictations ?? []).filter((d) => !taskDictationIds.has(d.id) && !d.selfCheck)
  }, [dictations, taskDictationIds])

  const openBookTests = useMemo(() => (home?.bookTests ?? []).filter((t) => t.status !== 'completed'), [home])

  // Choose ranking target: first rank-enabled task unit
  const rankTarget = useMemo(() => {
    for (const t of tasks) {
      if (!t.rankEnabled) continue
      const firstUnit = t.recipients[0]?.items[0]?.unitId
      if (firstUnit) return { taskId: t.id, unitId: firstUnit }
    }
    return null
  }, [tasks])

  const ranking = useUnitRanking(rankTarget?.taskId ?? null, rankTarget?.unitId ?? null)

  const stickerCount = useMemo(() => {
    const set = new Set<string>([
      ...collectionStore.load().stickers,
      ...(home?.units.filter((u) => u.status === 'completed').map((u) => u.unitId) ?? []),
    ])
    return set.size
  }, [home])

  const reviewCount = Math.max(board?.reviewCount ?? 0, (home?.review.remainingCount ?? 0) + relearnCount)
  const reviewMinutes = Math.max(1, home?.review.estimatedMinutes ?? Math.ceil(reviewCount / 4))

  const hasBooks = (home?.books.length ?? 0) > 0
  const totalTaskNotes = tasks.length + openBookTests.length + standaloneDictations.length

  const openTaskModule = async (task: LearningTask, explicitItem?: LearningTask['recipients'][number]['items'][number]) => {
    setActionErr(null)
    const items = task.recipients[0]?.items ?? []
    const target = explicitItem ?? items.find((it) => !it.completedAt) ?? items[0]
    if (!target) return

    const mod = target.module as ModuleKey
    if (mod === 'read') {
      const meta = unitMetaOf(index, target.unitId)
      if (meta.bookId && hasTextbookPreview(meta.bookId)) {
        navigate(`/books/${meta.bookId}/preview?unit=${encodeURIComponent(target.unitId)}&from=home`)
      } else {
        navigate(`/read/${encodeURIComponent(target.unitId)}?from=home`)
      }
      return
    }
    if (mod === 'learn') {
      navigate(`/unit/${encodeURIComponent(target.unitId)}?from=home`)
      return
    }
    if (mod === 'dictate') {
      // If paper already exists (submitted/published/in-progress), open it directly; otherwise start/resume
      const existingId = target.dictationIds?.[0]
      if (existingId) {
        navigate(`/dictation/${existingId}?from=home`)
        return
      }
      setStartingId(task.id)
      try {
        const paper = await startOrResumeUnitDictation(target.unitId)
        if (paper) navigate(`/dictation/${paper.id}?from=home`)
        else setActionErr('这份听写暂时打不开，请再试一次。')
      } catch (e) {
        setActionErr(e instanceof Error ? e.message : '这份听写暂时打不开，请再试一次。')
      } finally {
        setStartingId(null)
      }
    }
  }

  const rankUnitTitle = rankTarget ? unitMetaOf(index, rankTarget.unitId).title : ''

  return (
    <StudentShell>
      <main className="pupil-home" aria-label="学习首页">
        <div className="pupil-home-grid">
          {/* Left column (tablet/desktop): Solo Sprout Habitat + Desktop Ranking */}
          <div className="pupil-home-left">
            <SproutHabitat garden={garden} stickerCount={stickerCount} moment={moment} />

            {/* Tablet / Desktop ranking sits directly below habitat */}
            {ranking?.visible && (
              <div className="hidden md:block">
                <UnitRankingCard
                  ranking={ranking}
                  unitTitle={rankUnitTitle}
                  displayName={student.displayName}
                />
              </div>
            )}
          </div>

          {/* Right column: Teacher's tasks (notes) + Sprout's daily review */}
          <div className="pupil-home-right">
            <section aria-labelledby="pupil-tasks-heading">
              <div className="pupil-tasks-head">
                <h1 id="pupil-tasks-heading" className="text-[16px] font-bold text-ink">
                  老师布置的
                </h1>
                {totalTaskNotes > 0 && (
                  <span className="text-xs text-[var(--ink-muted)] tabular-nums">{totalTaskNotes} 项</span>
                )}
              </div>

              {actionErr && (
                <p role="alert" className="mb-2.5 rounded-xl bg-[var(--terra-soft)] px-3.5 py-2 text-xs font-medium text-[var(--terra-ink)]">
                  {actionErr}
                </p>
              )}

              {anyError && (
                <div role="alert" className="pupil-note-card mb-2.5 flex items-center justify-between gap-2">
                  <span className="text-sm text-[var(--terra-ink)]">
                    {tasksState.status === 'error' && dictState.status === 'error'
                      ? '任务和听写暂时没加载出来，检查网络后再试试。'
                      : dictState.status === 'error'
                        ? '听写任务暂时没加载出来，先看看其他内容。'
                        : '部分任务暂时没加载出来，先看看其他内容。'}
                  </span>
                  <button type="button" onClick={() => void refreshHomeData()} className="pupil-note-btn secondary">
                    再试一次
                  </button>
                </div>
              )}

              {anyLoading && totalTaskNotes === 0 && !anyError && (
                <p role="status" className="py-5 text-sm text-[var(--ink-soft)]">
                  正在查看老师布置的任务…
                </p>
              )}

              <div className="pupil-note-list">
                {/* 1. LearningTask note cards */}
                {tasks.map((task) => {
                  const rec = task.recipients[0]
                  const items = rec?.items ?? []
                  const unitIds = [...new Set(items.map((it) => it.unitId))]
                  const firstMeta = unitIds[0] ? unitMetaOf(index, unitIds[0]) : { title: '学习任务', bookId: '', bookName: '', wordCount: 0 }
                  const title = unitIds.length > 1 ? `${firstMeta.title} 等 ${unitIds.length} 单元` : firstMeta.title
                  const allDone = items.length > 0 && items.every((it) => !!it.completedAt)
                  const anyStarted = items.some((it) => !!it.completedAt || it.done > 0)
                  const due = !allDone ? formatDueBadge(task.dueAt, tz) : null
                  const onlyDictateDone = allDone && items.every((it) => it.module === 'dictate')
                  const ctaLabel =
                    startingId === task.id
                      ? '打开中…'
                      : onlyDictateDone
                        ? '看卷面'
                        : allDone
                          ? '已完成'
                          : anyStarted
                            ? '继续'
                            : '开始'

                  return (
                    <article
                      key={task.id}
                      data-task-id={task.id}
                      className={`pupil-note-card ${allDone ? 'done' : ''} ${due?.tone === 'urgent' ? 'urgent' : ''}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="truncate text-[15px] font-bold text-ink">{title}</h2>
                          {due && (
                            <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {items.map((it) => {
                            const itemWordCount =
                              home?.units.find((u) => u.unitId === it.unitId)?.wordCounts?.total ??
                              unitMetaOf(index, it.unitId).wordCount
                            const chip = moduleChipState(it, itemWordCount)
                            return (
                              <button
                                key={`${it.unitId}-${it.module}`}
                                type="button"
                                onClick={() => void openTaskModule(task, it)}
                                className={`pupil-mod-chip ${chip.state}`}
                              >
                                <Icon name={chip.icon} size={13} />
                                <span>{chip.label}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={startingId === task.id}
                        onClick={() => void openTaskModule(task)}
                        className={`pupil-note-btn ${allDone ? 'secondary' : 'primary'}`}
                      >
                        {ctaLabel}
                      </button>
                    </article>
                  )
                })}

                {/* 2. Standalone / redo dictations */}
                {standaloneDictations.map((d) => (
                  <StandaloneDictationNote key={d.id} item={d} tz={tz} />
                ))}

                {/* 3. Open graduation book tests */}
                {openBookTests.map((t) => {
                  const due = formatDueBadge(t.dueAt, tz)
                  return (
                    <article key={t.id} className="pupil-note-card" data-test-id={t.id}>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="truncate text-[15px] font-bold text-ink">《{t.bookName}》毕业测试</h2>
                          {due && <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>}
                        </div>
                        <div className="mt-1 text-xs text-[var(--ink-soft)]">
                          {t.wordCount} 词 · {t.status === 'in_progress' ? `进行到第 ${t.position} 词` : '未开始'}
                        </div>
                      </div>
                      <Link to={`/test/${t.id}`} className="pupil-note-btn primary">
                        {t.status === 'in_progress' ? '继续' : '开始'}
                      </Link>
                    </article>
                  )
                })}

                {/* 4. Empty state ONLY when BOTH tasks AND dictations succeeded and are empty */}
                {allReady && totalTaskNotes === 0 && (
                  <div className="pupil-empty-note">
                    {hasBooks ? (
                      <>
                        <div>
                          <div className="text-[14.5px] font-bold text-ink">老师今天没有布置新任务</div>
                          <div className="mt-0.5 text-xs text-[var(--ink-soft)]">去自学挑一个单元，给小芽多攒几片叶子吧。</div>
                        </div>
                        <Link to="/books" className="pupil-note-btn primary shrink-0">
                          去自学
                        </Link>
                      </>
                    ) : (
                      <div>
                        <div className="text-[14.5px] font-bold text-ink">还没有开通教材</div>
                        <div className="mt-0.5 text-xs text-[var(--ink-soft)]">请老师为你开通教材后，任务和自学内容就会出现在这里。</div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sprout's own daily review line — separated clearly below teacher's tasks */}
              {reviewCount > 0 && (
                <div className="pupil-review-line mt-3">
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold text-ink">芽芽的今日复习 · {reviewCount} 词</div>
                    <div className="text-xs text-[var(--ink-soft)]">约 {reviewMinutes} 分钟</div>
                  </div>
                  <Link to="/review" className="pupil-note-btn soft shrink-0">
                    去浇水
                  </Link>
                </div>
              )}
            </section>

            {/* Phone ranking stands UNDER the tasks (never pushing first task below the fold!) */}
            {ranking?.visible && (
              <div className="mt-3 md:hidden">
                <UnitRankingCard
                  ranking={ranking}
                  unitTitle={rankUnitTitle}
                  displayName={student.displayName}
                />
              </div>
            )}

            {/* Quiet phone account footer at the bottom of scroll (zero chrome above fold) */}
            <div className="mt-5 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--ink-muted)] md:hidden">
              <span>
                {student.displayName} · 学号 {student.studentNumber}
              </span>
              <button
                type="button"
                onClick={() => void logout().then(() => navigate('/login'))}
                className="font-semibold text-[var(--ink-soft)] hover:text-ink"
              >
                退出登录
              </button>
            </div>
          </div>
        </div>
      </main>
    </StudentShell>
  )
}

function StandaloneDictationNote({ item, tz }: { item: DictationItem; tz: string }) {
  const done = item.status === 'submitted' || item.status === 'published'
  const due = !done ? formatDueBadge(item.dueAt, tz) : null
  return (
    <article className={`pupil-note-card ${done ? 'done' : ''}`} data-dictation-id={item.id}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="truncate text-[15px] font-bold text-ink">{item.title}</h2>
          {due && <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className={`pupil-mod-chip ${done ? 'done' : 'empty'}`}>
            <Icon name={done ? 'check-circle' : 'mod-dictate'} size={13} />
            <span>
              {item.status === 'published'
                ? '听写 · 已批改'
                : item.status === 'submitted'
                  ? '听写 · 已交卷'
                  : `听写 · ${item.words.length} 词`}
            </span>
          </span>
        </div>
      </div>
      <Link to={`/dictation/${item.id}?from=home`} className={`pupil-note-btn ${done ? 'secondary' : 'primary'}`}>
        {done ? '看卷面' : '开始'}
      </Link>
    </article>
  )
}

function UnitRankingCard({
  ranking,
  unitTitle,
  displayName,
}: {
  ranking: TaskRanking
  unitTitle: string
  displayName: string
}) {
  if (!ranking.visible) return null
  const inTop = ranking.place != null && ranking.top.some((t) => t.place === ranking.place && t.nickname === displayName)
  const shortUnit = unitTitle.split(/\s+/).slice(0, 2).join(' ')

  return (
    <section className="ranking-card" aria-label="单元正确率榜">
      <div className="ranking-head">
        <span className="inline-flex items-center gap-1.5 font-bold text-ink">
          <Icon name="laurel" size={16} className="text-[var(--brand)]" />
          单元正确率榜
        </span>
        {shortUnit && <span className="text-xs text-[var(--ink-muted)]">{shortUnit}</span>}
      </div>

      <ol className="ranking-list">
        {ranking.top.slice(0, 3).map((row) => {
          const isMe = ranking.place === row.place && row.nickname === displayName
          return (
            <li key={`${row.place}-${row.nickname}`} className={`ranking-row ${isMe ? 'me' : ''}`}>
              <span className={`ranking-medal place-${row.place}`}>{row.place}</span>
              <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                {isMe ? `你（${row.nickname}）` : row.nickname}
              </span>
              {isMe && ranking.change != null && ranking.change > 0 && (
                <span className="text-xs font-bold text-[var(--brand)] tabular-nums">+{Math.round(ranking.change)}%</span>
              )}
              <span className="font-bold text-ink tabular-nums">{Math.round(row.accuracy)}%</span>
            </li>
          )
        })}
      </ol>

      {!inTop && ranking.place != null && ranking.accuracy != null && (
        <div className="ranking-me-row">
          <span className="ranking-medal place-me">{ranking.place}</span>
          <span className="min-w-0 flex-1 truncate font-bold text-ink">你（{displayName}）</span>
          {ranking.change != null && ranking.change > 0 && (
            <span className="text-xs font-bold text-[var(--brand)] tabular-nums">+{Math.round(ranking.change)}%</span>
          )}
          <span className="font-bold text-ink tabular-nums">{Math.round(ranking.accuracy)}%</span>
        </div>
      )}
    </section>
  )
}
