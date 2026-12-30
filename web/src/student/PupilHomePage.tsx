import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Icon, type IconName } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { clearIndexCache, loadIndex } from '../lib/content'
import { useOutboxSummary } from '../lib/outbox'
import { prefetchReview } from '../lib/prefetch'
import { progressStore, collectionStore, useSession, type StudentHome } from '../lib/session'
import {
  consumeJustPlanted,
  effectiveMood,
  isSproutKind,
  readGardenSnapshot,
  stageFromLeaves,
  writeGardenSnapshot,
} from '../lib/sprout'
import { claimWateringOnce, consumePendingHomeWatering, WATERING_DURATION_MS } from '../lib/watering'
import { hasTextbookPreview } from '../preview/available'
import { useChinaToday } from '../lib/chinaDay'
import { dateInTz } from '../teacher/taskFormat'
import {
  startOrResumeUnitDictation,
  usePupilHomeData,
  useUnitRanking,
  type DictationItem,
  type LearningTask,
} from './pupilData'
import { ClassRankingCard } from './ClassRankingCard'
import { SproutHabitat, type HabitatMoment } from './SproutHabitat'
import { TaskBoards, type Board } from './TaskBoards'
import { loadPreview } from '../preview/content'
import { matchingUnit } from '../preview/intro'
import { StudentShell } from './StudentShell'

type ModuleKey = 'read' | 'learn' | 'dictate'
type BookTestItem = StudentHome['bookTests'][number]

const MODULE_LABELS: Record<ModuleKey, string> = {
  read: '点读',
  learn: '单词',
  dictate: '听写',
}

export function formatDueBadge(
  dueAt: string | null | undefined,
  tz = 'Asia/Shanghai',
): { label: string; tone: 'urgent' | 'overdue' | 'normal' } | null {
  if (!dueAt) return null
  const endMs = Date.parse(dueAt)
  if (Number.isNaN(endMs)) return null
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
): { state: 'done' | 'prog' | 'empty'; icon: IconName; label: string } {
  const mod = item.module as ModuleKey
  const base = MODULE_LABELS[mod] ?? item.module
  if (item.completedAt) {
    if (mod === 'dictate') {
      return {
        state: 'done',
        icon: 'check-circle',
        label: item.accuracy != null ? `听写 · ${Math.round(item.accuracy)}%` : item.marked ? '听写 · 已批改' : '听写 · 已交卷',
      }
    }
    return { state: 'done', icon: 'check-circle', label: base }
  }
  if (mod === 'learn') {
    const missingSpell = item.missingSpellWords?.length ?? 0
    const missingQuiz = item.missingQuizWords?.length ?? 0
    const spellDone = item.spellDone ?? item.done
    const quizDone = item.quizDone ?? 0
    const total = item.total
    // Codex 6: quiz already finished for this round, only spelling is missing — never claim 待小测
    if (total > 0 && missingSpell > 0 && quizDone >= total && spellDone < total) {
      return { state: 'prog', icon: 'prog-circle', label: `${base} · 差拼写 ${missingSpell} 词` }
    }
    if (total > 0 && spellDone >= total && (missingQuiz > 0 || !item.completedAt)) {
      return { state: 'prog', icon: 'prog-circle', label: `${base} · 待小测` }
    }
    if (spellDone > 0 && total > 0) {
      return { state: 'prog', icon: 'prog-circle', label: `${base} ${spellDone}/${total}` }
    }
    return { state: 'empty', icon: 'empty-circle', label: base }
  }
  if (item.done > 0 && item.total > 0) {
    return { state: 'prog', icon: 'prog-circle', label: `${base} ${item.done}/${item.total}` }
  }
  return { state: 'empty', icon: 'empty-circle', label: base }
}

type HomeEntry =
  | { kind: 'task'; id: string; dueMs: number; done: boolean; task: LearningTask }
  | { kind: 'dictation'; id: string; dueMs: number; done: boolean; item: DictationItem }
  | { kind: 'bookTest'; id: string; dueMs: number; done: boolean; test: BookTestItem }

function dueSortMs(dueAt: string | null | undefined): number {
  if (!dueAt) return Number.MAX_SAFE_INTEGER
  const t = Date.parse(dueAt)
  return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t
}

export function PupilHomePage() {
  const student = useSession((s) => s.student)!
  const home = useSession((s) => s.home)
  const garden = useSession((s) => s.garden)
  const gardenError = useSession((s) => s.gardenError)
  const logout = useSession((s) => s.logout)
  const navigate = useNavigate()
  const location = useLocation()

  const {
    tasksState,
    dictState,
    bundleRanking,
    weeklyRanking,
    usedSplitFallback,
    pollTick,
    allReady,
    anyLoading,
    anyError,
    refresh: refreshHomeData,
  } = usePupilHomeData(student.id)
  const outbox = useOutboxSummary(student.id)
  const board = tasksState.data
  const dictations = dictState.data

  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [startingId, setStartingId] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [moment, setMoment] = useState<HabitatMoment>(null)
  // Subscribe to China midnight rollover so 今天截止/明天截止/已过 update while the page stays open.
  useChinaToday()

  // Note: usePupilHomeData loads home + garden + tasks + dictations + ranking in ONE request (/me/pupil-home).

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
    const pendingHome = consumePendingHomeWatering(student.id)

    let nextMoment: HabitatMoment = null
    if (justPlanted && claimWateringOnce(student.id, `home:planted:${garden.sproutKind ?? 's2'}`)) {
      nextMoment = { type: 'planting' }
    } else if (pendingHome && claimWateringOnce(student.id, pendingHome.eventKey)) {
      nextMoment =
        pendingHome.prevMood === 'wilting'
          ? { type: 'recover' }
          : { type: 'leaf', gained: pendingHome.gained }
    } else if (prev) {
      if (prev.mood === 'wilting' && currentMood === 'well' && claimWateringOnce(student.id, `home:recover:${garden.lastDay ?? garden.days}:${garden.leaves}`)) {
        nextMoment = { type: 'recover' }
      } else if (currentStage > prev.stage && claimWateringOnce(student.id, `home:evolve:${currentStage}`)) {
        nextMoment = { type: 'evolve', fromStage: prev.stage, toStage: currentStage }
      } else if (garden.leaves > prev.leaves && claimWateringOnce(student.id, `home:leaf:${garden.leaves}`)) {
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
      const timer = window.setTimeout(() => setMoment(null), WATERING_DURATION_MS + 150)
      return () => window.clearTimeout(timer)
    }
  }, [garden, student?.id])

  const tz = board?.timezone ?? 'Asia/Shanghai'

  const activeTasks = useMemo(() => (board?.tasks ?? []).filter((t) => !t.cancelledAt), [board])

  // Track which dictation IDs are already represented inside LearningTask cards
  const taskDictationIds = useMemo(() => {
    const set = new Set<string>()
    for (const t of activeTasks) {
      for (const r of t.recipients) {
        for (const it of r.items) {
          for (const did of it.dictationIds ?? []) set.add(did)
        }
      }
    }
    return set
  }, [activeTasks])

  // Walk 3 + Codex 9: unify ALL open items sorted by due date first, and fold ALL finished items into one quiet row
  const { openEntries, doneEntries } = useMemo(() => {
    const open: HomeEntry[] = []
    const done: HomeEntry[] = []

    for (const t of activeTasks) {
      const items = t.recipients[0]?.items ?? []
      const isDone = items.length > 0 && items.every((it) => !!it.completedAt)
      const entry: HomeEntry = { kind: 'task', id: t.id, dueMs: dueSortMs(t.dueAt), done: isDone, task: t }
      if (isDone) done.push(entry)
      else open.push(entry)
    }

    for (const d of dictations ?? []) {
      if ((taskDictationIds.has(d.id) && d.marking !== 'unreadable') || d.selfCheck) continue
      const isDone = d.marking !== 'unreadable' && (d.status === 'submitted' || d.status === 'published')
      const entry: HomeEntry = { kind: 'dictation', id: d.id, dueMs: dueSortMs(d.dueAt), done: isDone, item: d }
      if (isDone) done.push(entry)
      else open.push(entry)
    }

    for (const bt of home?.bookTests ?? []) {
      const isDone = bt.status === 'completed'
      const entry: HomeEntry = { kind: 'bookTest', id: bt.id, dueMs: dueSortMs(bt.dueAt), done: isDone, test: bt }
      if (isDone) done.push(entry)
      else open.push(entry)
    }

    open.sort((a, b) => a.dueMs - b.dueMs)
    done.sort((a, b) => b.dueMs - a.dueMs)
    return { openEntries: open, doneEntries: done }
  }, [activeTasks, dictations, taskDictationIds, home?.bookTests])

  // Choose ranking target: first rank-enabled task unit (unfinished preferred, else latest finished)
  const rankTarget = useMemo(() => {
    const ordered = [...activeTasks].sort((a, b) => {
      const aDone = (a.recipients[0]?.items ?? []).every((it) => !!it.completedAt)
      const bDone = (b.recipients[0]?.items ?? []).every((it) => !!it.completedAt)
      if (aDone !== bDone) return aDone ? 1 : -1
      return dueSortMs(a.dueAt) - dueSortMs(b.dueAt)
    })
    for (const t of ordered) {
      if (!t.rankEnabled) continue
      const firstUnit = t.recipients[0]?.items.find((it) => it.module === 'learn')?.unitId
      if (firstUnit) return { taskId: t.id, unitId: firstUnit }
    }
    return null
  }, [activeTasks])

  const ranking = useUnitRanking(
    rankTarget?.taskId ?? null,
    rankTarget?.unitId ?? null,
    bundleRanking,
    pollTick,
    usedSplitFallback,
  )

  const stickerCount = useMemo(() => {
    const set = new Set<string>([
      ...collectionStore.load().stickers,
      ...(home?.units.filter((u) => u.status === 'completed').map((u) => u.unitId) ?? []),
    ])
    return set.size
  }, [home])

  const reviewCount = Math.max(board?.reviewCount ?? 0, (home?.review.remainingCount ?? 0) + relearnCount)

  const hasBooks = (home?.books.length ?? 0) > 0
  const totalTaskNotes = openEntries.length + doneEntries.length

  const openTaskModule = async (task: LearningTask, explicitItem?: LearningTask['recipients'][number]['items'][number]) => {
    setActionErr(null)
    const items = task.recipients[0]?.items ?? []
    const target = explicitItem ?? items.find((it) => !it.completedAt) ?? items[0]
    if (!target) return

    const mod = target.module as ModuleKey
    if (mod === 'read') {
      const meta = unitMetaOf(index, target.unitId)
      if (meta.bookId && hasTextbookPreview(meta.bookId)) {
        navigate(`/books/${meta.bookId}/preview?unit=${encodeURIComponent(target.unitId)}&task=${encodeURIComponent(task.id)}&return=%2Fhome`, { state: { from: '/home' } })
      } else {
        navigate(`/read/${encodeURIComponent(target.unitId)}?task=${encodeURIComponent(task.id)}&return=%2Fhome`, { state: { from: '/home' } })
      }
      return
    }
    if (mod === 'learn') {
      navigate(`/unit/${encodeURIComponent(target.unitId)}?task=${encodeURIComponent(task.id)}&return=%2Fhome`, { state: { from: '/home' } })
      return
    }
    if (mod === 'dictate') {
      // Codex 5: always open the first unsubmitted paper (nextDictationId) for multi-part dictations!
      const dictById = new Map((dictations ?? []).map((d) => [d.id, d]))
      const fallbackUnsubmitted = target.dictationIds?.find((id) => dictById.get(id)?.status === 'assigned')
      const paperId =
        target.nextDictationId ??
        fallbackUnsubmitted ??
        target.dictationIds?.[target.dictationIds.length - 1]
      if (paperId) {
        navigate(`/dictation/${paperId}?task=${task.id}&return=%2Fhome`, { state: { from: '/home' } })
        return
      }
      setStartingId(task.id)
      try {
        const paper = await startOrResumeUnitDictation(target.unitId)
        if (paper) navigate(`/dictation/${paper.id}?task=${task.id}&return=%2Fhome`, { state: { from: '/home' } })
        else setActionErr('这份听写暂时打不开，请再试一次。')
      } catch (e) {
        setActionErr(e instanceof Error ? e.message : '这份听写暂时打不开，请再试一次。')
      } finally {
        setStartingId(null)
      }
    }
  }

  const rankUnitTitle = rankTarget ? unitMetaOf(index, rankTarget.unitId).title : ''
  const sproutKind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
  const showRanking = Boolean(
    (ranking && (ranking.rankEnabled ?? ranking.visible)) ||
      (weeklyRanking && (weeklyRanking.rankEnabled ?? weeklyRanking.visible)),
  )
  const rankTaskObj = rankTarget ? activeTasks.find((t) => t.id === rankTarget.taskId) : undefined
  const openRankUnit = rankTaskObj && rankTarget
    ? () => {
        const it = rankTaskObj.recipients[0]?.items.find((x) => x.unitId === rankTarget.unitId && x.module === 'learn')
        void openTaskModule(rankTaskObj, it)
      }
    : undefined

  const featured = openEntries[0] ?? (allReady ? doneEntries[0] : undefined)
  const finished = doneEntries.filter(e => e !== featured)
  const task = featured?.kind === 'task' ? featured.task : undefined
  const items = task?.recipients[0]?.items ?? []
  const firstUnit = items.find(it => !it.completedAt)?.unitId ?? items[0]?.unitId
  const focus = items.filter(it => it.unitId === firstUnit)
  const meta = unitMetaOf(index, firstUnit ?? '')
  const [pages, setPages] = useState<{ id: string; count: number }>()
  const wantsPages = focus.some(it => it.module === 'read' && !it.completedAt && !it.heard)
  useEffect(() => {
    if (!firstUnit || !wantsPages || !hasTextbookPreview(meta.bookId)) return
    const controller = new AbortController()
    void loadPreview(meta.bookId, controller.signal).then(({book}) => {
      const unit = matchingUnit(book, meta.bookId, firstUnit, meta.title)
      if (!unit || controller.signal.aborted) return
      setPages({id:firstUnit, count:new Set(unit.sections.flatMap(s => s.sentences.map(x => x.pdfPage))).size})
    }).catch(() => { /* page count is optional offline */ })
    return () => controller.abort()
  }, [firstUnit, wantsPages, meta.bookId, meta.title])

  const study = index?.units.filter(u => home?.books.some(b => b.bookId === u.book.id)).map(u => {
    const state = home?.units.find(x => x.unitId === u.unit.id)
    const local = progressStore.load(u.unit.id)
    const counts = state?.wordCounts
    const mastered = (counts?.mastered ?? 0) + (counts?.graduated ?? 0)
    const at = Date.parse(local?.updatedAt || String(state?.position?.updatedAt ?? state?.startedAt ?? '')) || 0
    return { u, at, state, mastered, started: Boolean(local || at || mastered || state?.status === 'in_progress') }
  }).filter(x => x.state?.status !== 'completed')
    .sort((a,b) => Number(b.started) - Number(a.started) || b.at - a.at ||
      Number(b.u.book.id === home?.currentBookId) - Number(a.u.book.id === home?.currentBookId))[0]

  const boards: Board[] = focus.map(it => {
    const part = it.module as ModuleKey
    const chip = moduleChipState(it)
    const done = !!it.completedAt
    const submission = outbox.entries.find(e =>
      ('dictationId' in e && it.dictationIds?.includes(e.dictationId)) ||
      (e.kind === 'progress' && e.unitId === it.unitId &&
       (part === 'read' ? e.body.readingComplete && Date.parse(e.body.clientTs) >= Date.parse(task!.assignedAt)
         : part === 'learn' && e.taskId === task?.id && !e.body.position.reading)))
    const count = part === 'read' ? it.heard : part === 'learn' ? it.spellDone ?? it.done : it.done
    const total = part === 'read' ? it.turnTotal : it.total
    const paperWords = dictations?.filter(d => it.dictationIds?.includes(d.id)).reduce((n,d) => n+d.words.length,0)
    let detail = chip.label.slice(MODULE_LABELS[part].length).replace(/^\s*·?\s*/, '')
    if (done && part !== 'dictate') detail = part === 'learn' && total ? total + ' / ' + total + ' 词' : '已完成'
    if (!done && part === 'read') detail = count && total ? count + '/' + total + ' 句' :
      pages && pages.id === it.unitId && pages.count ? pages.count + ' 页' : total ? total + ' 句' : it.started ? '进行中' : '未开始'
    if (!done && part === 'learn') detail = detail ? detail + (/\d$/.test(detail) ? ' 词' : '') : (total ? total + ' 词' : '未开始')
    if (!done && part === 'dictate' && !detail) detail = paperWords ? paperWords + ' 词' : it.total > 1 ? it.total + ' 份' : '未开始'
    if (done && part === 'dictate' && it.accuracy != null) detail = '正确率 ' + detail
    if (submission) detail = submission.state === 'failed' ? '没交上' : '待交'
    return { part, detail, done: done && !submission, started: !!(it.started || count || chip.state === 'prog' || submission),
      progress: total && count ? count / total : undefined, disabled: startingId === task?.id,
      open: () => task && void openTaskModule(task,it) }
  })
  const due = task && !featured?.done ? formatDueBadge(task.dueAt,tz) : null
  const title = task?.weakWordCount ? '个性化听写' : meta.title
  const renderEntry = (entry: HomeEntry, unit?: string) => {
    if (entry.kind === 'dictation') {
      return <StandaloneDictationNote key={`d-${entry.id}`} item={entry.item} tz={tz} />
    }
    if (entry.kind === 'bookTest') {
      return <BookTestNote key={`bt-${entry.id}`} test={entry.test} tz={tz} />
    }
    const task = entry.task
    const items = (task.recipients[0]?.items ?? []).filter(it => !unit || unit === it.unitId)
    const unitIds = [...new Set(items.map((it) => it.unitId))]
    const firstMeta = unitIds[0] ? unitMetaOf(index, unitIds[0]) : { title: '学习任务', bookId: '', bookName: '', wordCount: 0 }
    const title = task.weakWordCount ? '个性化听写' : unitIds.length > 1 ? `${firstMeta.title} 等 ${unitIds.length} 单元` : firstMeta.title
    const allDone = unit ? items.every(it => it.completedAt) : entry.done
    const anyStarted = items.some((it) => !!it.completedAt || it.done > 0 || (it.quizDone ?? 0) > 0)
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
        key={unit || task.id}
        data-task-id={task.id}
        className={`pupil-note-card ${allDone ? 'done' : ''} ${due?.tone === 'urgent' ? 'urgent' : ''}`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="truncate text-[15px] font-bold text-ink">{title}</h2>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {due && <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>}
            {items.map((it) => {
              const chip = moduleChipState(it)
              const queued = outbox.entries.some(e => e.state === 'pending' && (
                (e.kind === 'progress' && e.body.readingComplete && it.module === 'read' && e.unitId === it.unitId && Date.parse(e.body.clientTs) >= Date.parse(task.assignedAt)) ||
                ('dictationId' in e && it.dictationIds?.includes(e.dictationId))
              ))
              return (
                <button
                  key={`${it.unitId}-${it.module}`}
                  type="button"
                  onClick={() => void openTaskModule(task, it)}
                  className={`pupil-mod-chip ${chip.state}`}
                >
                  <Icon name={chip.icon} size={13} />
                  <span>{queued ? chip.label + ' · 待交' : chip.label}</span>
                </button>
              )
            })}
          </div>
        </div>
        <button
          type="button"
          disabled={startingId === task.id}
          onClick={() => void openTaskModule(task, unit ? items.find(it => !it.completedAt) ?? items[0] : undefined)}
          className={`pupil-note-btn ${allDone ? 'secondary' : 'primary'}`}
        >
          {ctaLabel}
        </button>
      </article>
    )
  }

  return (
    <StudentShell>
      <main className="pupil-home" aria-label="学习首页">
        <div className={`pupil-home-grid ${showRanking ? 'has-ranking' : ''}`}>
          {/* Left column: Solo Sprout Habitat + Tablet Ranking (below habitat on 768..1279px) */}
          <div className="pupil-home-left">
            <SproutHabitat
              garden={garden}
              gardenError={gardenError}
              onRetryGarden={() => void useSession.getState().loadGarden()}
              stickerCount={stickerCount}
              moment={moment}
            />

            {garden && garden.days > 0 && (
              <Link to="/growth" className="pupil-growth-shortcut hidden xl:flex">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-[#e8f3e3] text-[#2f6c2a]">
                  <Icon name="calendar" size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold text-ink tabular-nums">累计学习 {garden.days} 天</span>
                  {garden.streak > 1 && (
                    <span className="block text-[11.5px] text-[var(--ink-soft)] tabular-nums">连续 {garden.streak} 天</span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--brand)]">
                  看成长 <Icon name="arrow-right" size={12} />
                </span>
              </Link>
            )}

            {/* Tablet (768..1279px) ranking sits directly below habitat in the left column */}
            {showRanking && (
              <div className="hidden md:block xl:hidden">
                <ClassRankingCard
                  unitRanking={ranking}
                  unitTitle={rankUnitTitle}
                  weeklyRanking={weeklyRanking}
                  displayName={student.displayName}
                  sproutKind={sproutKind}
                  onOpenUnitTask={openRankUnit}
                />
              </div>
            )}
          </div>

          {/* Center/Right column: Open tasks -> (Phone ranking right after first two tasks!) -> Review -> Folded Done */}
          <div className="pupil-home-right">
            <section className="home-plan" aria-labelledby="pupil-tasks-heading">
              <div className="pupil-tasks-head">
                <h1 id="pupil-tasks-heading" className="text-[16px] font-bold text-ink">
                  {allReady && !featured ? '今日安排' : '老师布置的'}
                </h1>
                {openEntries.length > 0 && (
                  <span className="text-xs text-[var(--ink-muted)] tabular-nums">{openEntries.length === 1 && boards.length ? '已完成 ' + boards.filter(b => b.done).length + ' / ' + boards.length : openEntries.length + ' 项待完成'}</span>
                )}
              </div>

              {outbox.pendingCount > 0 && (
                <div role="status" className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-[#ebd7a4] bg-[#fbf4dd] px-3.5 py-2 text-xs font-semibold text-[#7d5712]">
                  <span>还有 {outbox.pendingCount} 份没交上，联网后会自动交</span>
                  <button type="button" onClick={outbox.retryNow} className="underline">
                    现在交
                  </button>
                </div>
              )}

              {outbox.failedItems.map((item) => (
                <div key={item.id} role="alert" className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-[var(--terra-soft)] px-3.5 py-2 text-xs font-medium text-[var(--terra-ink)]">
                  <span>{item.error ?? '有一份作业没能交上，请重新打开查看。'}</span>
                  <button type="button" onClick={() => outbox.dismissFailed(item.id)} className="shrink-0 font-bold underline">
                    知道了
                  </button>
                </div>
              ))}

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

              {featured && (task && boards.length ? (
                <article className="home-focus" data-task-id={task.id}>
                  <div className={featured.done ? 'home-finished' : 'home-focus-head'}>
                    {featured.done && <img src="/art/home/home-all-done.webp" alt="" />}
                    <div className="min-w-0 flex-1">
                      {featured.done && <strong>全部完成啦</strong>}
                      <h2 className="truncate">{title}</h2>
                      <small>{meta.bookName}</small>
                    </div>
                    {due && <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>}
                  </div>
                  <TaskBoards boards={boards} celebration={featured.done ? `vb.boards.${student.id}.${task.id}` : undefined} />
                  {items.length > focus.length && <details><summary>其他单元</summary>{[...new Set(items.map(it => it.unitId))].filter(id => id !== firstUnit).map(id => renderEntry(featured,id))}</details>}
                </article>
              ) : renderEntry(featured))}
              {allReady && !featured && <div className="home-free">
                <img alt="" src="/art/home/home-free.webp" />今天没有新任务
              </div>}
              {openEntries.length > 1 && <>
                <h2 className="text-xs font-bold text-ink-soft">后面的任务</h2>
                <div className="home-later">{openEntries.slice(1,4).map(entry => renderEntry(entry))}</div>
                {openEntries.length > 4 && <details><summary>还有 {openEntries.length-4} 项</summary>
                  <div className="home-later">{openEntries.slice(4).map(entry => renderEntry(entry))}</div></details>}
              </>}
              {showRanking && <div className="md:hidden">
                <ClassRankingCard unitRanking={ranking} unitTitle={rankUnitTitle} weeklyRanking={weeklyRanking}
                  displayName={student.displayName} sproutKind={sproutKind} variant="phone" onOpenUnitTask={openRankUnit} />
              </div>}
              {reviewCount > 0 && <Link state={{from:'/home'}} to="/review" className="home-review">
                <Icon name="review" size={22} /><strong className="flex-1">复习 {reviewCount} 词</strong>
                <span className="pupil-note-btn primary">去复习</span>
              </Link>}
              {allReady && !openEntries.length && <div className="home-study">
                {!hasBooks ? <strong>还没有开通教材</strong> : <>
                  <div className="flex justify-between text-sm font-bold"><span>{study?.started ? '继续自学' : '自学'}</span>
                    <Link to="/books">全部教材 →</Link></div>
                  {study && <Link to={`/books/${study.u.book.id}/units/${study.u.unit.id}`} state={{from:'/home'}}>
                    <img alt="" src="/art/home/board-read.webp" />
                    <span className="min-w-0 flex-1"><strong className="block truncate">{study.u.unit.title}</strong>
                      <small>{study.u.book.name} · {study.mastered}/{study.u.wordCount} 词</small>
                      {study.u.wordCount > 0 && <span className="board-meter block mt-1"><span style={{width: Math.min(100, study.mastered * 100 / study.u.wordCount) + '%'}} /></span>}
                    </span>
                    <span className="pupil-note-btn primary">{study.started ? '继续' : '开始'}</span>
                  </Link>}
                </>}
              </div>}
              {finished.length > 0 && <details className="pupil-done-fold">
                <summary className="pupil-done-summary">
                  <span className="inline-flex items-center gap-1.5">
                    <Icon name="check-circle" size={14} />已完成 {finished.length} 项
                  </span><Icon name="arrow-right" size={14} className="pupil-done-chevron" />
                </summary>
                <div className="pupil-note-list mt-2">{finished.map(entry => renderEntry(entry))}</div>
              </details>}
            </section>

            {/* Quiet phone account footer at the bottom of scroll (zero chrome above fold) */}
            <div className="mt-5 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--ink-muted)] md:hidden">
              <span>
                {student.displayName} · 学号 {student.studentNumber}
              </span>
              <button
                type="button"
                onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
                className="font-semibold text-[var(--ink-soft)] hover:text-ink"
              >
                退出登录
              </button>
            </div>
          </div>

          {/* Computer (>= 1280px, 1440): dedicated third column for the sunlit ranking! */}
          {showRanking && (
            <div className="pupil-home-rank hidden xl:block">
              <ClassRankingCard
                unitRanking={ranking}
                unitTitle={rankUnitTitle}
                weeklyRanking={weeklyRanking}
                displayName={student.displayName}
                sproutKind={sproutKind}
                onOpenUnitTask={openRankUnit}
              />
            </div>
          )}
        </div>
      </main>
    </StudentShell>
  )
}

function BookTestNote({ test, tz }: { test: BookTestItem; tz: string }) {
  const done = test.status === 'completed'
  const due = !done ? formatDueBadge(test.dueAt, tz) : null
  return (
    <article
      className={`pupil-note-card ${done ? 'done' : ''} ${due?.tone === 'urgent' ? 'urgent' : ''}`}
      data-test-id={test.id}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="truncate text-[15px] font-bold text-ink">《{test.bookName}》毕业测试</h2>
        </div>
        <div className="mt-1 text-xs text-[var(--ink-soft)] tabular-nums">
          {due && <span className={`pupil-due-badge ${due.tone} mr-1`}>{due.label}</span>}
          {done
            ? `已完成 · ${test.percent ?? 0}%`
            : `${test.wordCount} 词 · ${test.status === 'in_progress' ? `进行到第 ${test.position} 词` : '未开始'}`}
        </div>
      </div>
      <Link state={{ from: '/home' }} to={`/test/${test.id}`} className={`pupil-note-btn ${done ? 'secondary' : 'primary'}`}>
        {done ? '看成绩' : test.status === 'in_progress' ? '继续' : '开始'}
      </Link>
    </article>
  )
}

function StandaloneDictationNote({ item, tz }: { item: DictationItem; tz: string }) {
  const done = item.marking !== 'unreadable' && (item.status === 'submitted' || item.status === 'published')
  const due = !done ? formatDueBadge(item.dueAt, tz) : null
  return (
    <article
      className={`pupil-note-card ${done ? 'done' : ''} ${due?.tone === 'urgent' ? 'urgent' : ''}`}
      data-dictation-id={item.id}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="truncate text-[15px] font-bold text-ink">{item.title}</h2>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {due && <span className={`pupil-due-badge ${due.tone}`}>{due.label}</span>}
          <span className={`pupil-mod-chip ${done ? 'done' : 'empty'}`}>
            <Icon name={done ? 'check-circle' : 'mod-dictate'} size={13} />
            <span>
              {item.status === 'published'
                ? '听写 · 已批改'
                : item.marking === 'unreadable' ? '听写 · 照片看不清' : item.status === 'submitted'
                  ? '听写 · 已交卷'
                  : `听写 · ${item.words.length} 词`}
            </span>
          </span>
        </div>
      </div>
      <Link state={{ from: '/home' }} to={`/dictation/${item.id}?return=%2Fhome`} className={`pupil-note-btn ${done ? 'secondary' : 'primary'}`}>
        {item.marking === 'unreadable' ? '重拍' : done ? '看卷面' : '开始'}
      </Link>
    </article>
  )
}
