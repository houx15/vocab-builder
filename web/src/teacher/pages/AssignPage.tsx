import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BookPicker, recommendBooksForStudents } from '../../components/BookPicker'
import {
  ActionButton,
  EmptyState,
  ErrorState,
  LoadingState,
  MODULE_META,
  ModuleChip,
  Segmented,
  StatusChip,
  type ModuleKey,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import type { ContentIndex } from '../../gen/content.zod'
import { api, ApiFailure, call, type Schemas } from '../../lib/api'
import {
  booksOf,
  createBookTest,
  createTask,
  invalidate,
  invalidateAll,
  useAction,
  useBookTests,
  useContentIndex,
  useGroups,
  useStudents,
  useTasks,
  useTeacherBase,
} from '../data'
import { paceLabel, type Dictation } from '../dictation'
import { fmtDate, todayInputValue } from '../format'
import { addDays, dateInTz, rankingLabel } from '../taskFormat'
import type { DictationPace, Group, LearningTask, Student } from '../types'
import { Notice } from '../ui'

type Mode = 'unit' | 'dictation' | 'book-test'
type TargetMode = 'class' | 'students'
type DuePreset = '7d' | '3d' | 'nextMon' | 'custom'

const STORAGE_KEY = 'yaya_assign_prefs_v1'
const ALL_MODULES: ModuleKey[] = ['read', 'learn', 'dictate']
const PACE_LABEL: Record<DictationPace, string> = { slow: '慢速', normal: '标准', fast: '快速' }
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

interface AssignPrefs {
  groupId?: string
  bookId?: string
  duePreset?: Exclude<DuePreset, 'custom'>
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function loadPrefs(): AssignPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as AssignPrefs) : {}
  } catch {
    return {}
  }
}

function savePrefs(p: AssignPrefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p))
  } catch {
    // ignore private browsing quota errors
  }
}

function nextMondayYmd(todayYmd: string): string {
  const [y, m, d] = todayYmd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const dow = dt.getUTCDay()
  const delta = dow === 0 ? 1 : 8 - dow
  return addDays(todayYmd, delta)
}

function fmtShortDate(ymd: string, withWeekday = false): string {
  const [y, m, d] = ymd.split('-').map(Number)
  if (!withWeekday) return `${m}月${d}日`
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${m}月${d}日 ${WEEKDAYS[dow]}`
}

type PublishConflict = {
  code: string
  message: string
  details: string[]
  existingTask?: LearningTask
}

export function AssignPage() {
  const [params] = useSearchParams()
  const initialMode: Mode =
    params.get('mode') === 'book-test'
      ? 'book-test'
      : params.get('mode') === 'dictation'
        ? 'dictation'
        : 'unit'
  const [mode, setMode] = useState<Mode>(initialMode)
  // Cause C: keep requestId & allowDuplicate across mode switches and retries until server gives a definite answer.
  const [unitRequestId, setUnitRequestId] = useState<string>(() => makeUuid())
  const [unitAllowDuplicate, setUnitAllowDuplicate] = useState(false)
  const [unitConflict, setUnitConflict] = useState<PublishConflict | null>(null)

  return (
    <div className="mx-auto max-w-[1160px]">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">布置任务</h1>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="任务类型">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'unit'}
            onClick={() => setMode('unit')}
            className={`y-btn ${mode === 'unit' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            单元任务
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'dictation'}
            onClick={() => setMode('dictation')}
            className={`y-btn ${mode === 'dictation' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            按词听写
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'book-test'}
            onClick={() => setMode('book-test')}
            className={`y-btn ${mode === 'book-test' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            整册毕业测试
          </button>
        </div>
      </header>

      <div className={mode === 'unit' ? '' : 'hidden'}>
        <UnitTaskComposer
          requestId={unitRequestId}
          setRequestId={setUnitRequestId}
          allowDuplicate={unitAllowDuplicate}
          setAllowDuplicate={setUnitAllowDuplicate}
          publishConflict={unitConflict}
          setPublishConflict={setUnitConflict}
        />
      </div>
      {mode === 'dictation' && <WordDictationComposer />}
      {mode === 'book-test' && <BookTestComposer />}
    </div>
  )
}

function refreshRoster() {
  invalidate('students:all', 'groups')
}

function rosterError(studentsError: string | null, groupsError: string | null) {
  if (!studentsError && !groupsError) return null
  const source = studentsError ? '学生名单' : '班级列表'
  return <ErrorState message={`${source}加载失败，${studentsError || groupsError}`} onRetry={refreshRoster} />
}

function UnitTaskComposer({
  requestId,
  setRequestId,
  allowDuplicate,
  setAllowDuplicate,
  publishConflict,
  setPublishConflict,
}: {
  requestId: string
  setRequestId: (id: string) => void
  allowDuplicate: boolean
  setAllowDuplicate: (v: boolean) => void
  publishConflict: PublishConflict | null
  setPublishConflict: (c: PublishConflict | null) => void
}) {
  const base = useTeacherBase()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [now] = useState(() => new Date())
  const [prefs] = useState<AssignPrefs>(() => loadPrefs())

  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idxQ = useContentIndex()
  const activeTasksQ = useTasks({ scope: 'active' })
  const act = useAction()

  const tz = activeTasksQ.data?.timezone ?? 'Asia/Shanghai'
  const todayYmd = dateInTz(now, tz)

  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])
  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])

  // Initial URL overrides (from 教材 or 学生 pages)
  const paramUnit = params.get('unit') ?? ''
  const paramGroup = params.get('group') ?? ''
  const paramStudents = useMemo(
    () => (params.get('students') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    [params],
  )

  const [targetMode, setTargetMode] = useState<TargetMode>(() =>
    paramStudents.length > 0 ? 'students' : 'class',
  )
  const [chosenGroupId, setChosenGroupId] = useState<string>(() => paramGroup || prefs.groupId || '')
  const [chosenStudentIds, setChosenStudentIds] = useState<Set<string>>(() => new Set(paramStudents))
  const [studentQuery, setStudentQuery] = useState('')

  // Finding 6: explicit bookTouched flag so ?unit= ALWAYS takes priority over remembered prefs.bookId!
  // Also track lockedBookId when teacher manually selects units so switching classes NEVER silently drops chosen units.
  const [bookTouched, setBookTouched] = useState(false)
  const [chosenBookId, setChosenBookId] = useState<string>(() => (paramUnit ? '' : prefs.bookId || ''))
  const [lockedBookId, setLockedBookId] = useState<string>('')
  const [chosenUnits, setChosenUnits] = useState<Set<string>>(() =>
    paramUnit ? new Set([paramUnit]) : new Set(),
  )
  const [unitsTouched, setUnitsTouched] = useState(() => !!paramUnit)

  const [modules, setModules] = useState<Set<ModuleKey>>(() => new Set(ALL_MODULES))
  const [pace, setPace] = useState<DictationPace>('normal')
  const [shuffle, setShuffle] = useState(false)
  const [showDictOpts, setShowDictOpts] = useState(false)

  const [duePreset, setDuePreset] = useState<DuePreset>(() => prefs.duePreset ?? '7d')
  const [customDue, setCustomDue] = useState<string>(() => addDays(todayYmd, 7))
  const [rankEnabled, setRankEnabled] = useState(true)

  // Cause C + Gate 3: editing the form after a conflict NEVER rotates requestId automatically!
  const markEditedAfterConflict = () => {
    if (publishConflict && publishConflict.code !== 'request_changed' && publishConflict.code !== 'duplicate_task') {
      setPublishConflict(null)
    }
  }

  const effectiveTargetMode: TargetMode = groups.length === 0 ? 'students' : targetMode
  const activeGroupId = useMemo(() => {
    if (groups.length === 0) return ''
    if (chosenGroupId && groups.some((g) => g.id === chosenGroupId)) return chosenGroupId
    return groups[0].id
  }, [groups, chosenGroupId])

  const activeGroup = groups.find((g) => g.id === activeGroupId)
  const membersByGroup = useMemo(() => {
    const members = new Map<string, Student[]>()
    for (const student of students) {
      for (const id of student.groupIds) {
        const list = members.get(id)
        if (list) list.push(student)
        else members.set(id, [student])
      }
    }
    return members
  }, [students])
  const targetStudents = useMemo(() => {
    if (effectiveTargetMode === 'class') {
      return membersByGroup.get(activeGroupId) ?? []
    }
    return students.filter((s) => chosenStudentIds.has(s.id))
  }, [effectiveTargetMode, activeGroupId, students, chosenStudentIds, membersByGroup])
  const rosterMismatch = effectiveTargetMode === 'class' && activeGroup && activeGroup.memberCount !== targetStudents.length

  const targetBookRec = useMemo(
    () => recommendBooksForStudents(targetStudents, books),
    [targetStudents, books],
  )

  const unitBookId = useMemo(() => {
    if (!paramUnit || !idx) return ''
    return idx.units.find((u) => u.unit.id === paramUnit)?.book.id ?? ''
  }, [paramUnit, idx])

  // Book selection priority:
  // 1. ?unit= book (unless teacher explicitly switched books)
  // 2. Teacher's explicit book pick during this session
  // 3. Book of units the teacher manually ticked (never silently discarded on class switch!)
  // 4. Primary book used by the selected class or pupil(s) (e.g. 三年级演示班 -> 三年级上册)
  // 5. Saved prefs.bookId fallback when target students have no granted books yet
  // 6. First catalog book
  const activeBookId = useMemo(() => {
    if (books.length === 0) return ''
    if (!bookTouched && unitBookId && books.some((b) => b.id === unitBookId)) return unitBookId
    if (bookTouched && chosenBookId && books.some((b) => b.id === chosenBookId)) return chosenBookId
    if (unitsTouched && lockedBookId && books.some((b) => b.id === lockedBookId)) return lockedBookId
    if (targetBookRec.primaryBookId && books.some((b) => b.id === targetBookRec.primaryBookId)) {
      return targetBookRec.primaryBookId
    }
    if (chosenBookId && books.some((b) => b.id === chosenBookId)) return chosenBookId
    return books[0].id
  }, [books, bookTouched, unitBookId, chosenBookId, unitsTouched, lockedBookId, targetBookRec.primaryBookId])

  const bookUnits = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === activeBookId).sort((a, b) => a.unit.order - b.unit.order),
    [idx, activeBookId],
  )

  // Finding 6: NEVER include units from another book that is not currently shown!
  const visibleUnitIdSet = useMemo(() => new Set(bookUnits.map((u) => u.unit.id)), [bookUnits])
  const selectedUnitIds = useMemo(() => {
    if (unitsTouched) {
      return [...chosenUnits].filter((uid) => visibleUnitIdSet.has(uid))
    }
    return bookUnits[0] ? [bookUnits[0].unit.id] : []
  }, [unitsTouched, chosenUnits, visibleUnitIdSet, bookUnits])

  const activeUnitSet = useMemo(() => {
    const s = new Set<string>()
    for (const t of activeTasksQ.data?.tasks ?? []) {
      if (effectiveTargetMode === 'class' && t.groupId !== activeGroupId) continue
      for (const u of t.units) s.add(u.unitId)
    }
    return s
  }, [activeTasksQ.data, effectiveTargetMode, activeGroupId])

  const dueYmd = useMemo(() => {
    if (duePreset === '7d') return addDays(todayYmd, 7)
    if (duePreset === '3d') return addDays(todayYmd, 3)
    if (duePreset === 'nextMon') return nextMondayYmd(todayYmd)
    return customDue || addDays(todayYmd, 7)
  }, [duePreset, todayYmd, customDue])

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    if (!q) return students
    return students.filter((s) => s.displayName.toLowerCase().includes(q) || s.studentNumber.includes(q))
  }, [students, studentQuery])

  const selectedUnitMetas = useMemo(
    () => selectedUnitIds.map((id) => bookUnits.find((u) => u.unit.id === id)).filter((u): u is ContentIndex['units'][number] => !!u),
    [selectedUnitIds, bookUnits],
  )
  const totalWords = selectedUnitMetas.reduce((n, u) => n + u.wordCount, 0)
  const orderedModules = ALL_MODULES.filter((m) => modules.has(m))

  const toggleUnit = (uid: string) => {
    markEditedAfterConflict()
    setUnitsTouched(true)
    setLockedBookId(activeBookId)
    setChosenUnits((prev) => {
      const baseSet = unitsTouched ? [...prev].filter((id) => visibleUnitIdSet.has(id)) : selectedUnitIds
      const next = new Set(baseSet)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  const switchBook = (bid: string) => {
    markEditedAfterConflict()
    setBookTouched(true)
    setChosenBookId(bid)
    setLockedBookId(bid)
    setUnitsTouched(false)
    setChosenUnits(new Set())
  }

  const toggleModule = (m: ModuleKey) => {
    markEditedAfterConflict()
    setModules((prev) => {
      const next = new Set(prev)
      if (next.has(m)) {
        if (next.size <= 1) return prev
        next.delete(m)
      } else {
        next.add(m)
      }
      return next
    })
  }

  const toggleStudent = (sid: string) => {
    markEditedAfterConflict()
    setChosenStudentIds((prev) => {
      const next = new Set(prev)
      if (next.has(sid)) next.delete(sid)
      else next.add(sid)
      return next
    })
  }

  const canPublish =
    studentsQ.fresh &&
    groupsQ.fresh &&
    !rosterMismatch &&
    !act.busy &&
    targetStudents.length > 0 &&
    selectedUnitIds.length > 0 &&
    orderedModules.length > 0 &&
    dueYmd >= todayYmd

  const submitWithRequestId = async (useRequestId: string, allowDuplicate = false) => {
    if (!canPublish) return
    setPublishConflict(null)
    act.setError(null)
    const sentStudents = targetStudents
    const body = {
      requestId: useRequestId,
      studentIds: sentStudents.map((s) => s.id),
      ...(effectiveTargetMode === 'class' ? { groupId: activeGroupId } : {}),
      units: selectedUnitIds.map((unitId) => ({ unitId, modules: orderedModules })),
      dueDate: dueYmd,
      rankEnabled: effectiveTargetMode === 'class' ? rankEnabled : false,
      ...(modules.has('dictate') ? { pace, shuffle } : {}),
      ...(allowDuplicate ? { allowDuplicate: true } : {}),
    }
    const created = await act.run(() =>
      createTask(body).catch((e: unknown) => {
        if (e instanceof ApiFailure && e.status === 409) {
          const code = e.body?.code ?? 'conflict'
          const details = (e.body?.fieldErrors ?? []).map((fe) => {
            const match = /studentIds\.(\d+)/.exec(fe.field)
            const who = match ? sentStudents[Number(match[1])]?.displayName : undefined
            return who ? `${who}：${fe.message}` : fe.message
          })
          setPublishConflict({
            code,
            message: e.message,
            details,
            existingTask: e.body?.existingTask,
          })
        }
        throw e
      }),
    )
    if (created) {
      setRequestId(makeUuid())
      setAllowDuplicate(false)
      savePrefs({
        groupId: effectiveTargetMode === 'class' ? activeGroupId : prefs.groupId,
        bookId: activeBookId,
        duePreset: duePreset === 'custom' ? (prefs.duePreset ?? '7d') : duePreset,
      })
      navigate(`${base}/tasks/${created.id}?created=1`)
    }
  }

  const handlePublish = () => submitWithRequestId(requestId, allowDuplicate)

  const handlePublishAsSecondTask = () => {
    const freshId = makeUuid()
    setRequestId(freshId)
    setAllowDuplicate(true)
    void submitWithRequestId(freshId, true)
  }

  const error = rosterError(studentsQ.error, groupsQ.error)
  if (error) return error
  if (idxQ.error && !idx) return <ErrorState message={idxQ.error} />
  if (!idx || !studentsQ.data || !groupsQ.data) return <LoadingState label="正在加载教材与班级…" />

  if (students.length === 0 && !rosterMismatch) {
    return (
      <div className="y-card p-6">
        <EmptyState
          icon="students"
          title="还没有学生"
          action={
            <Link to={`${base}/students`} className="y-btn y-btn-primary">
              前往学生页添加
            </Link>
          }
        />
      </div>
    )
  }

  const previewStudent: Student | undefined = targetStudents[0]
  const targetLabel =
    effectiveTargetMode === 'class' && activeGroup
      ? `${activeGroup.name} · ${targetStudents.length} 人`
      : `指定学生 · ${targetStudents.length} 人`

  const publishLabel =
    effectiveTargetMode === 'class' && activeGroup
      ? `发布给${activeGroup.name}（${targetStudents.length} 人）`
      : `发布给已选 ${targetStudents.length} 人`

  const duePresetLabel =
    prefs.duePreset === '3d' ? '3 天后' : prefs.duePreset === 'nextMon' ? '下周一' : '一周后'

  return (
    <div className="grid grid-cols-1 items-start gap-4 pb-24 lg:grid-cols-[minmax(0,1fr)_348px] lg:pb-0">
      {/* Left: 4 smooth steps */}
      <div className="flex min-w-0 flex-col gap-3.5">
        {/* Finding 1 / Cause C conflict banner */}
        {publishConflict && (
          <div role="alert" className="rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-4 text-sm text-[var(--terra-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{publishConflict.message}</span>
              {publishConflict.code === 'request_changed' || publishConflict.code === 'duplicate_task' ? (
                <div className="flex flex-wrap items-center gap-2">
                  {publishConflict.existingTask && (
                    <Link
                      to={`${base}/tasks/${publishConflict.existingTask.id}`}
                      className="y-btn y-btn-secondary y-btn-sm"
                    >
                      打开已发布任务
                    </Link>
                  )}
                  <ActionButton
                    size="sm"
                    variant="primary"
                    disabled={!canPublish}
                    onClick={handlePublishAsSecondTask}
                  >
                    另发一份新任务
                  </ActionButton>
                </div>
              ) : (
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPublishConflict(null)
                    invalidate('students:', 'groups', 'tasks:')
                  }}
                >
                  刷新名单
                </ActionButton>
              )}
            </div>
            {(publishConflict.code === 'request_changed' || publishConflict.code === 'duplicate_task') && publishConflict.existingTask && (
              <p className="mt-1.5 text-xs text-[var(--ink-soft)]">
                原任务已发给 {publishConflict.existingTask.groupName ? `${publishConflict.existingTask.groupName}（` : ''}
                {publishConflict.existingTask.total} 人
                {publishConflict.existingTask.groupName ? '）' : ''}。可直接打开原任务，或明确另发一份新任务。
              </p>
            )}
            {publishConflict.details.filter((d) => !publishConflict.message.includes(d.replace(/。$/, ''))).length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {publishConflict.details
                  .filter((d) => !publishConflict.message.includes(d.replace(/。$/, '')))
                  .map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Step 1: Recipients */}
        <section className="y-card p-4" aria-labelledby="step-who">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">1</span>
              <h2 id="step-who" className="text-[15.5px] font-bold text-ink">
                布置给谁
              </h2>
            </div>
            {groups.length > 0 && (
              <Segmented<TargetMode>
                label="布置对象方式"
                value={effectiveTargetMode}
                onChange={(m) => {
                  markEditedAfterConflict()
                  setTargetMode(m)
                }}
                options={[
                  { value: 'class', label: '整班' },
                  { value: 'students', label: '指定学生' },
                ]}
              />
            )}
          </div>

          {rosterMismatch && studentsQ.fresh && groupsQ.fresh && (
            <div role="alert" className="y-error mb-3">
              <span className="min-w-0 flex-1">班级人数与名单不一致，请刷新后核对发布对象。</span>
              <ActionButton size="sm" onClick={refreshRoster}>刷新名单</ActionButton>
            </div>
          )}
          {effectiveTargetMode === 'class' ? (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="选择班级">
              {groups.map((g: Group) => {
                const active = g.id === activeGroupId
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      markEditedAfterConflict()
                      setChosenGroupId(g.id)
                    }}
                    className={`inline-flex h-10 max-w-full items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                        : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[var(--bg-deep)]'
                    }`}
                  >
                    {active && <Icon name="check-circle" size={16} className="shrink-0" />}
                    <span className="min-w-0 truncate">{g.name}</span>
                    <span className="shrink-0 text-xs font-normal text-[var(--ink-soft)] tabular-nums">{membersByGroup.get(g.id)?.length ?? 0} 人</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div>
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                  placeholder="搜索姓名或学号"
                  aria-label="搜索学生"
                  className="h-9 w-52 rounded-xl border border-[var(--line-strong)] bg-[#faf7ef] px-3 text-sm text-ink outline-none focus:border-[var(--brand)]"
                />
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      markEditedAfterConflict()
                      const ids = students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)
                      setChosenStudentIds((prev) => new Set([...prev, ...ids]))
                    }}
                    className="y-btn y-btn-secondary y-btn-sm max-w-full"
                  >
                    <span className="truncate">+ {g.name}</span>
                  </button>
                ))}
                {chosenStudentIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      markEditedAfterConflict()
                      setChosenStudentIds(new Set())
                    }}
                    className="y-btn y-btn-ghost y-btn-sm"
                  >
                    清空 ({chosenStudentIds.size})
                  </button>
                )}
              </div>
              <div className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[#faf7ef] p-2 sm:grid-cols-3">
                {filteredStudents.map((s) => {
                  const on = chosenStudentIds.has(s.id)
                  return (
                    <label
                      key={s.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
                        on ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand)]' : 'hover:bg-card'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggleStudent(s.id)}
                        className="h-4 w-4 accent-[var(--brand)]"
                      />
                      <span className="truncate">{s.displayName}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        </section>

        {/* Step 2: Units */}
        <section className="y-card p-4" aria-labelledby="step-units">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">2</span>
              <h2 id="step-units" className="text-[15.5px] font-bold text-ink">
                选择单元
              </h2>
            </div>
            {books.length === 1 && books[0] && (
              <span className="text-xs font-semibold text-[var(--ink-soft)]">{books[0].name}</span>
            )}
          </div>

          {books.length > 1 && (
            <BookPicker
              books={books}
              value={activeBookId}
              onChange={switchBook}
              label="切换教材"
              preferredBookIds={targetBookRec.bookIds}
              preferredLabel={
                effectiveTargetMode === 'class'
                  ? '本班教材'
                  : targetStudents.length === 1
                    ? '该生教材'
                    : '已选学生教材'
              }
              preferredBadge={effectiveTargetMode === 'class' ? '本班在用' : '在用'}
              collapsible
              defaultOpen={false}
              className="mb-3"
            />
          )}

          {/* Non-destructive class/target switch notice when manual book/unit choice differs from target's book */}
          {(bookTouched || unitsTouched) &&
            targetBookRec.primaryBookId &&
            targetBookRec.primaryBookId !== activeBookId && (() => {
              const activeBookName = books.find((b) => b.id === activeBookId)?.name ?? ''
              const recBookName = books.find((b) => b.id === targetBookRec.primaryBookId)?.name ?? ''
              const whoLabel =
                effectiveTargetMode === 'class' && activeGroup
                  ? activeGroup.name
                  : targetStudents.length === 1
                    ? targetStudents[0].displayName
                    : '已选学生'
              return (
                <div
                  role="status"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ebd7a4] bg-[var(--sun-soft)]/75 px-3.5 py-2.5 text-xs text-[var(--sun-ink)]"
                >
                  <span className="min-w-0 leading-relaxed">
                    已保留当前所选《{activeBookName}》{selectedUnitIds.length > 0 ? `（${selectedUnitIds.length} 个单元）` : ''}；
                    {whoLabel}常用《{recBookName}》
                  </span>
                  <button
                    type="button"
                    onClick={() => switchBook(targetBookRec.primaryBookId)}
                    className="y-btn y-btn-secondary y-btn-sm shrink-0"
                  >
                    切换到《{recBookName}》
                  </button>
                </div>
              )
            })()}

          <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
            {bookUnits.map((u) => {
              const checked = selectedUnitIds.includes(u.unit.id)
              const alreadyActive = activeUnitSet.has(u.unit.id)
              return (
                <button
                  key={u.unit.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => toggleUnit(u.unit.id)}
                  className={`flex items-center justify-between gap-3 rounded-[14px] border px-3.5 py-3 text-left transition-colors ${
                    checked
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)]/70'
                      : 'border-[var(--line-strong)] bg-card hover:bg-[#faf7ef]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-word text-[15px] font-bold leading-snug text-ink">{u.unit.title}</div>
                    <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
                      {u.wordCount} 词{alreadyActive ? ' · 进行中' : ''}
                    </div>
                  </div>
                  <span
                    aria-hidden
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border ${
                      checked ? 'border-[var(--brand)] bg-[var(--brand)] text-[#fffdf8]' : 'border-[var(--line-strong)] bg-card'
                    }`}
                  >
                    {checked && (
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M2.5 6.2 5 8.7 9.5 3.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </section>

        {/* Step 3: Modules */}
        <section className="y-card p-4" aria-labelledby="step-mods">
          <div className="mb-3 flex items-center gap-2.5">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">3</span>
            <h2 id="step-mods" className="text-[15.5px] font-bold text-ink">
              选择模块
            </h2>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {ALL_MODULES.map((m) => {
              const on = modules.has(m)
              const meta = MODULE_META[m]
              return (
                <button
                  key={m}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggleModule(m)}
                  className={`flex flex-col justify-between gap-2 rounded-[14px] border p-3.5 text-left transition-colors ${
                    on
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)]/75 text-[var(--brand)]'
                      : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:bg-[#faf7ef]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Icon name={meta.icon} size={18} />
                    <Icon name={on ? 'check-circle' : 'empty-circle'} size={17} />
                  </div>
                  <div className="text-[15px] font-bold text-ink">{meta.label}</div>
                </button>
              )
            })}
          </div>

          {modules.has('dictate') && (
            <div className="mt-3 rounded-xl bg-[#faf7ef] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-soft)]">
                <div className="flex flex-wrap items-center gap-3 tabular-nums">
                  <span>听写：{totalWords} 词</span>
                  <span>语速：{PACE_LABEL[pace]}</span>
                  <span>顺序：{shuffle ? '乱序' : '按序'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDictOpts((v) => !v)}
                  className="font-semibold text-[var(--brand)] hover:underline"
                >
                  {showDictOpts ? '收起' : '微调'}
                </button>
              </div>
              {showDictOpts && (
                <div className="mt-2.5 flex flex-wrap items-center gap-4 border-t border-[var(--line)] pt-2.5">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-soft)]">
                    <span>语速</span>
                    <Segmented<DictationPace>
                      label="听写语速"
                      value={pace}
                      onChange={(p) => {
                        markEditedAfterConflict()
                        setPace(p)
                      }}
                      options={[
                        { value: 'slow', label: '慢速' },
                        { value: 'normal', label: '标准' },
                        { value: 'fast', label: '快速' },
                      ]}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-soft)]">
                    <span>词序</span>
                    <Segmented<'ordered' | 'shuffle'>
                      label="听写顺序"
                      value={shuffle ? 'shuffle' : 'ordered'}
                      onChange={(v) => {
                        markEditedAfterConflict()
                        setShuffle(v === 'shuffle')
                      }}
                      options={[
                        { value: 'ordered', label: '按序' },
                        { value: 'shuffle', label: '乱序' },
                      ]}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Step 4: Due date + Ranking */}
        <section className="y-card p-4" aria-labelledby="step-due">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">4</span>
              <h2 id="step-due" className="text-[15.5px] font-bold text-ink">
                截止时间
              </h2>
            </div>
            {prefs.duePreset && (
              <span className="text-xs text-[var(--ink-muted)]">沿用上次：{duePresetLabel}</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: '7d', label: `一周后 · ${fmtShortDate(addDays(todayYmd, 7), true)}` },
                { key: '3d', label: `3 天后 · ${fmtShortDate(addDays(todayYmd, 3))}` },
                { key: 'nextMon', label: `下周一 · ${fmtShortDate(nextMondayYmd(todayYmd))}` },
                { key: 'custom', label: '其他日期' },
              ] as const
            ).map((opt) => {
              const active = duePreset === opt.key
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    markEditedAfterConflict()
                    setDuePreset(opt.key)
                  }}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-3.5 text-sm font-semibold transition-colors tabular-nums ${
                    active
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                      : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[#faf7ef]'
                  }`}
                >
                  {opt.key === '7d' && <Icon name="calendar" size={15} />}
                  {opt.label}
                </button>
              )
            })}

            {duePreset === 'custom' && (
              <input
                type="date"
                min={todayYmd}
                value={customDue}
                onChange={(e) => {
                  markEditedAfterConflict()
                  setCustomDue(e.target.value)
                }}
                aria-label="选择截止日期"
                className="h-10 rounded-xl border border-[var(--brand)] bg-card px-3 text-sm font-semibold text-ink outline-none"
              />
            )}
          </div>

          {effectiveTargetMode === 'class' && (
            <div className="mt-3.5 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--ink-soft)]">
              <span>{rankingLabel(activeTasksQ.data?.rankThreshold)}</span>
              <button
                type="button"
                role="switch"
                aria-checked={rankEnabled}
                aria-label="开启单元正确率榜"
                onClick={() => {
                  markEditedAfterConflict()
                  setRankEnabled((v) => !v)
                }}
                className={`relative h-5 w-9 rounded-full transition-colors ${rankEnabled ? 'bg-[var(--brand)]' : 'bg-[#d0d6cc]'}`}
              >
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#fffdf8] transition-all ${rankEnabled ? 'right-0.5' : 'left-0.5'}`} />
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Right: Sticky Live Pupil Home Preview (shows ALL selected units cleanly — Finding 6!) + Publish CTA */}
      <aside className="min-w-0 rounded-[24px] border border-[#d7e2cb] bg-[var(--meadow)] p-4 lg:sticky lg:top-6">
        <div className="mb-3 flex items-center justify-between text-xs">
          <span className="font-bold text-[var(--brand)]">学生首页预览</span>
          <span className="text-[var(--ink-soft)] tabular-nums">{targetLabel}</span>
        </div>

        <div className="rounded-[20px] border border-[#dce4d3] bg-[#fffdf8] p-4 shadow-sm">
          <div className="mb-3.5 flex items-center gap-3 border-b border-[var(--line)] pb-3.5">
            <div className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full bg-[#f4f7ec]">
              <img src="/art/sprouts/sprout1-100.webp" alt="" className="h-12 w-12 object-contain" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-bold text-ink tabular-nums">
                {previewStudent?.displayName ?? '小芽同学'} · {previewStudent?.leaves ?? 0} 片
              </div>
              <div className="truncate text-xs text-[var(--ink-muted)]">
                {activeGroup?.name ?? '芽芽成长园'}
              </div>
            </div>
          </div>

          <div className="mb-2 text-xs font-semibold text-[var(--ink-soft)]">老师布置的</div>

          {selectedUnitMetas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--line-strong)] px-3 py-5 text-center text-xs text-[var(--ink-muted)]">
              请至少选择一个单元
            </div>
          ) : (
            <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto pr-0.5">
              {selectedUnitMetas.map((u) => (
                <div
                  key={u.unit.id}
                  className="rounded-[14px] border border-[var(--line-strong)] bg-[#fffdf8] px-3.5 py-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 font-word text-[14.5px] font-bold leading-snug text-ink">{u.unit.title}</div>
                    <span className="shrink-0 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand)] tabular-nums">
                      {fmtShortDate(dueYmd)}截止
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {orderedModules.map((m) => (
                      <ModuleChip key={m} module={m} />
                    ))}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between border-t border-[var(--line)] pt-2 text-xs text-[var(--ink-muted)] tabular-nums">
                    <span>
                      {u.book.name} · {u.wordCount} 词
                    </span>
                    <span className="font-bold text-[var(--brand)]">开始 →</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {act.error && !publishConflict && (
          <div role="alert" className="mt-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs font-medium text-[var(--terra-ink)]">
            {act.error}
          </div>
        )}

        <ActionButton
          variant="primary"
          disabled={!canPublish}
          onClick={() => void handlePublish()}
          className="mt-3.5 h-12 w-full text-[15px]"
        >
          <span className="truncate">{act.busy ? '发布中…' : publishLabel}</span>
        </ActionButton>
      </aside>

      {/* Phone / narrow sticky lower-edge publish bar */}
      <div className="fixed inset-x-0 bottom-[62px] z-30 border-t border-[var(--line)] bg-[#fffdf8]/95 px-4 py-2.5 shadow-[0_-4px_14px_rgba(36,52,44,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-[680px] items-center justify-between gap-3">
          <div className="min-w-0 text-xs">
            <div className="truncate font-bold text-ink tabular-nums">{targetLabel}</div>
            <div className="truncate text-[var(--ink-soft)] tabular-nums">
              {selectedUnitMetas.length} 个单元 · {orderedModules.map((m) => MODULE_META[m].label).join('/')} · {fmtShortDate(dueYmd)}截止
            </div>
          </div>
          <ActionButton variant="primary" size="sm" disabled={!canPublish} onClick={() => void handlePublish()} className="shrink-0 px-5">
            {act.busy ? '发布中…' : '发布任务'}
          </ActionButton>
        </div>
      </div>
    </div>
  )
}

/** Finding 4: Per-pupil learned-word dictation with word-list preview (POST /dictations preview & publish). */
function WordDictationComposer() {
  const base = useTeacherBase()
  const studentsQ = useStudents()
  const groupsQ = useGroups()
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])
  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [title, setTitle] = useState(() => `${fmtDate(new Date().toISOString())} 听写`)
  const [count, setCount] = useState('15')
  const [due, setDue] = useState('')
  const [pace, setPace] = useState<DictationPace>('normal')
  const [shuffle, setShuffle] = useState(true)
  const [preview, setPreview] = useState<Dictation[] | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const act = useAction()

  const emptyList = preview?.filter((d) => !d.words.length) ?? []

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const runDictation = async (isPreview: boolean) => {
    if (act.busy) return
    if (!title.trim()) return act.setError('请填写听写标题。')
    const n = Number(count)
    if (!Number.isInteger(n) || n < 1 || n > 50) return act.setError('每人词数需在 1 到 50 之间。')
    if (selected.size === 0) return act.setError('请至少选择一名学生。')
    const deadline = due ? new Date(`${due}T23:59:00`) : null
    if (deadline && !(deadline.getTime() > Date.now())) return act.setError('截止日期不能早于今天。')

    const body: Schemas['DictationCreate'] = {
      title: title.trim(),
      count: n,
      pace,
      shuffle,
      studentIds: [...selected],
      dueAt: deadline?.toISOString(),
      preview: isPreview,
    }
    const list = await act.run(() => call(api.POST('/dictations', { body })))
    if (!list) return
    if (isPreview) {
      setPreview(list.items)
    } else {
      invalidateAll()
      setPreview(null)
      setSelected(new Set())
      setFlash(`已为 ${list.items.length} 名学生布置「${title.trim()}」，交卷后会进入学情听写批改队列。`)
    }
  }

  const error = rosterError(studentsQ.error, groupsQ.error)
  if (error) return error
  if (!studentsQ.data) return <LoadingState label="正在加载学生名单…" />
  if (students.length === 0) {
    return (
      <div className="y-card p-6">
        <EmptyState
          icon="students"
          title="还没有学生"
          action={<Link to={`${base}/students`} className="y-btn y-btn-primary">前往学生页添加</Link>}
        />
      </div>
    )
  }

  return (
    <div className="y-card p-5">
      {flash && (
        <Notice tone="success" className="mb-4 flex items-center justify-between gap-2">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-bold underline">关闭</button>
        </Notice>
      )}
      {act.error && <div className="mb-4"><ErrorState message={act.error} /></div>}

      {preview ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-ink">{title} · 预览每人词表</h2>
              <div className="text-xs text-[var(--ink-soft)]">
                语速：{paceLabel[pace]} · {shuffle ? '乱序' : '按序'}{due ? ` · 截止 ${due}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ActionButton variant="secondary" disabled={act.busy} onClick={() => setPreview(null)}>
                返回修改
              </ActionButton>
              <ActionButton
                variant="primary"
                disabled={act.busy || emptyList.length > 0}
                onClick={() => void runDictation(false)}
              >
                {act.busy ? '布置中…' : `确认布置给 ${preview.length} 人`}
              </ActionButton>
            </div>
          </div>

          {emptyList.length > 0 && (
            <Notice tone="warn">
              有 {emptyList.length} 名学生暂无可抽选的已学词，请返回修改取消勾选后再布置。
            </Notice>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {preview.map((d) => (
              <div key={d.studentId} className="rounded-2xl border border-[var(--line)] bg-[#faf7ef] p-3.5">
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span className="font-bold text-ink">{d.displayName}</span>
                  <span className="text-xs text-[var(--ink-soft)] tabular-nums">{d.words.length} 词</span>
                </div>
                {d.words.length === 0 ? (
                  <p className="text-xs text-[var(--terra-ink)]">暂无可听写的已学词</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {d.words.map((w, i) => (
                      <span key={i} className="rounded-lg bg-card px-2 py-0.5 text-xs">
                        <b className="font-word text-ink">{w.text}</b>
                        <span className="ml-1 text-[var(--ink-muted)]">{w.zh}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <h2 className="text-[16px] font-bold text-ink">按每人已学词数抽词听写</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
              <span>听写标题</span>
              <input value={title} maxLength={64} onChange={(e) => setTitle(e.target.value)} className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
              <span>每人词数（1–50）</span>
              <input type="number" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
              <span>语速</span>
              <select value={pace} onChange={(e) => setPace(e.target.value as DictationPace)} className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink">
                <option value="slow">慢速</option>
                <option value="normal">标准</option>
                <option value="fast">快速</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
              <span>截止日期（可选）</span>
              <input type="date" min={todayInputValue()} value={due} onChange={(e) => setDue(e.target.value)} className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink" />
            </label>
          </div>

          <label className="inline-flex w-fit cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--ink-soft)]">
            <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} className="h-4 w-4 accent-[var(--brand)]" />
            打乱每人词序
          </label>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-ink">选择学生（已选 {selected.size} 人）</span>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    const ids = students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)
                    setSelected((prev) => new Set([...prev, ...ids]))
                  }}
                  className="y-btn y-btn-secondary y-btn-sm max-w-full"
                >
                  <span className="truncate">+ {g.name}</span>
                </button>
              ))}
              {selected.size > 0 && (
                <button type="button" onClick={() => setSelected(new Set())} className="y-btn y-btn-quiet y-btn-sm">
                  清空
                </button>
              )}
            </div>
            <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[#faf7ef] p-2 sm:grid-cols-3 lg:grid-cols-4">
              {students.map((s) => {
                const on = selected.has(s.id)
                return (
                  <label
                    key={s.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${
                      on ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand)]' : 'hover:bg-card'
                    }`}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggle(s.id)} className="h-4 w-4 accent-[var(--brand)]" />
                    <span className="truncate">{s.displayName}</span>
                  </label>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <ActionButton variant="primary" disabled={selected.size === 0 || act.busy} onClick={() => void runDictation(true)}>
              {act.busy ? '生成预览…' : '预览每人词表'}
            </ActionButton>
          </div>
        </div>
      )}
    </div>
  )
}

function BookTestComposer() {
  const base = useTeacherBase()
  const idxQ = useContentIndex()
  const studentsQ = useStudents()
  const groupsQ = useGroups()
  const testsQ = useBookTests()
  const act = useAction()
  const [now] = useState(() => new Date())

  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])
  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const tests = testsQ.data?.items ?? []

  const activeBookRec = useMemo(() => recommendBooksForStudents(students, books), [students, books])
  const [bookPick, setBookPick] = useState('')
  const bookId =
    bookPick && books.some((b) => b.id === bookPick)
      ? bookPick
      : activeBookRec.primaryBookId || (books[0]?.id ?? '')
  const book = books.find((b) => b.id === bookId)
  const bookWords = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === bookId).reduce((n, u) => n + u.wordCount, 0),
    [idx, bookId],
  )
  const [size, setSize] = useState(40)
  const [due, setDue] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [flash, setFlash] = useState<string | null>(null)

  const eligible = useMemo(
    () => students.filter((s) => s.books.some((b) => b.bookId === bookId)),
    [students, bookId],
  )
  const chosen = useMemo(() => [...sel].filter((id) => eligible.some((s) => s.id === id)), [sel, eligible])
  const todayYmd = dateInTz(now)

  const toggle = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const addGroup = (gid: string) => {
    const ids = eligible.filter((s) => s.groupIds.includes(gid)).map((s) => s.id)
    setSel((prev) => new Set([...prev, ...ids]))
  }

  const onCreate = async () => {
    if (!book || chosen.length === 0 || act.busy) return
    const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : null
    const created = await act.run(() => createBookTest({ bookId, studentIds: chosen, size, dueAt }))
    if (created) {
      setSel(new Set())
      setFlash(`已给 ${chosen.length} 人布置《${book.name}》毕业测试（${created.wordCount} 词）`)
    }
  }

  const error = rosterError(studentsQ.error, groupsQ.error)
  if (error) return error
  if (!idx || !studentsQ.data || !testsQ.data) return <LoadingState label="正在加载毕业测试…" />

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section className="y-card p-5">
        <h2 className="mb-4 text-[16px] font-bold text-ink">新建整册毕业测试</h2>
        {flash && (
          <div className="mb-4 rounded-xl bg-[var(--brand-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--brand)]">
            {flash}
          </div>
        )}

        <div className="mb-3">
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-soft)]">选择教材</div>
          <BookPicker
            books={books}
            value={bookId}
            onChange={(bid) => {
              setBookPick(bid)
              setSel(new Set())
            }}
            label="选择毕业测试教材"
            preferredBookIds={activeBookRec.bookIds}
            preferredLabel="学生已开通"
            preferredBadge="有学生"
            collapsible
            defaultOpen={false}
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>抽词数（本册共 {bookWords} 词）</span>
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="h-10 w-full max-w-full rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            >
              {[30, 35, 40, 45, 50].map((n) => (
                <option key={n} value={n}>
                  {n} 词
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>截止日期（可选）</span>
            <input
              type="date"
              min={todayYmd}
              value={due}
              onChange={(e) => setDue(e.target.value)}
              className="h-10 w-full max-w-full rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            />
          </label>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-ink">已开通此册学生（{eligible.length} 人）</span>
            {groups.map((g) => (
              <button key={g.id} type="button" onClick={() => addGroup(g.id)} className="y-btn y-btn-secondary y-btn-sm max-w-full">
                <span className="truncate">+ {g.name}</span>
              </button>
            ))}
            <button
              type="button"
              disabled={eligible.length === 0}
              onClick={() => setSel(new Set(eligible.map((s) => s.id)))}
              className="y-btn y-btn-secondary y-btn-sm"
            >
              全选
            </button>
          </div>
          {eligible.length === 0 ? (
            <p className="rounded-xl bg-[#faf7ef] p-4 text-center text-xs text-[var(--ink-muted)]">
              暂无学生开通《{book?.name}》
            </p>
          ) : (
            <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-xl border border-[var(--line)] bg-[#faf7ef] p-2 sm:grid-cols-3">
              {eligible.map((s) => {
                const on = sel.has(s.id)
                return (
                  <label
                    key={s.id}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm ${
                      on ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand)]' : 'hover:bg-card'
                    }`}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggle(s.id)} className="h-4 w-4 accent-[var(--brand)]" />
                    <span className="truncate">{s.displayName}</span>
                  </label>
                )
              })}
            </div>
          )}
        </div>

        {act.error && (
          <div role="alert" className="mt-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs text-[var(--terra-ink)]">
            {act.error}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <ActionButton variant="primary" disabled={!book || chosen.length === 0 || act.busy} onClick={() => void onCreate()}>
            {act.busy ? '布置中…' : chosen.length > 0 ? `发布给 ${chosen.length} 人` : '选择学生后发布'}
          </ActionButton>
        </div>
      </section>

      <aside className="y-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-ink">已布置的毕业测试</h2>
          <span className="text-xs text-[var(--ink-muted)] tabular-nums">{tests.length} 份</span>
        </div>
        {tests.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--ink-muted)]">暂无毕业测试</p>
        ) : (
          <ul className="divide-y divide-[#f0eadc]">
            {tests.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-ink">《{t.bookName}》</div>
                  <div className="text-xs text-[var(--ink-soft)] tabular-nums">
                    {t.wordCount} 词 · 完成 {t.counts.completed}/{t.counts.total}
                  </div>
                </div>
                <Link to={`${base}/tests/${t.id}`} className="y-btn y-btn-secondary y-btn-sm shrink-0">
                  <StatusChip tone={t.counts.completed === t.counts.total && t.counts.total > 0 ? 'done' : 'neutral'} className="border-0 bg-transparent px-0">
                    查看
                  </StatusChip>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  )
}
