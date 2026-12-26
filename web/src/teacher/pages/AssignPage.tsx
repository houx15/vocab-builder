import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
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
import {
  booksOf,
  createBookTest,
  createTask,
  useAction,
  useBookTests,
  useContentIndex,
  useGroups,
  useStudents,
  useTasks,
  useTeacherBase,
} from '../data'
import { addDays, dateInTz } from '../taskFormat'
import type { ContentIndex } from '../../gen/content.zod'
import type { DictationPace, Group, Student } from '../types'

type Mode = 'unit' | 'book-test'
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

export function AssignPage() {
  const [params] = useSearchParams()
  const initialMode: Mode = params.get('mode') === 'book-test' ? 'book-test' : 'unit'
  const [mode, setMode] = useState<Mode>(initialMode)

  return (
    <div className="mx-auto max-w-[1160px]">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">布置任务</h1>
        <div className="flex items-center gap-2" role="tablist" aria-label="任务类型">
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
            aria-selected={mode === 'book-test'}
            onClick={() => setMode('book-test')}
            className={`y-btn ${mode === 'book-test' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            整册毕业测试
          </button>
        </div>
      </header>

      {mode === 'unit' ? <UnitTaskComposer /> : <BookTestComposer />}
    </div>
  )
}

function UnitTaskComposer() {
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

  const [chosenBookId, setChosenBookId] = useState<string>(() => prefs.bookId || '')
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

  // Resolved effective target mode & class/book/unit defaults
  const effectiveTargetMode: TargetMode = groups.length === 0 ? 'students' : targetMode
  const activeGroupId = useMemo(() => {
    if (groups.length === 0) return ''
    if (chosenGroupId && groups.some((g) => g.id === chosenGroupId)) return chosenGroupId
    return groups[0].id
  }, [groups, chosenGroupId])

  const unitBookId = useMemo(() => {
    if (!paramUnit || !idx) return ''
    return idx.units.find((u) => u.unit.id === paramUnit)?.book.id ?? ''
  }, [paramUnit, idx])

  const activeBookId = useMemo(() => {
    if (books.length === 0) return ''
    if (chosenBookId && books.some((b) => b.id === chosenBookId)) return chosenBookId
    if (unitBookId && books.some((b) => b.id === unitBookId)) return unitBookId
    return books[0].id
  }, [books, chosenBookId, unitBookId])

  const bookUnits = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === activeBookId).sort((a, b) => a.unit.order - b.unit.order),
    [idx, activeBookId],
  )

  const selectedUnitIds = useMemo(() => {
    if (unitsTouched) {
      return [...chosenUnits].filter((uid) => idx?.units.some((u) => u.unit.id === uid))
    }
    return bookUnits[0] ? [bookUnits[0].unit.id] : []
  }, [unitsTouched, chosenUnits, idx, bookUnits])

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

  const activeGroup = groups.find((g) => g.id === activeGroupId)
  const targetStudents = useMemo(() => {
    if (effectiveTargetMode === 'class') {
      return activeGroupId ? students.filter((s) => s.groupIds.includes(activeGroupId)) : []
    }
    return students.filter((s) => chosenStudentIds.has(s.id))
  }, [effectiveTargetMode, activeGroupId, students, chosenStudentIds])

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    if (!q) return students
    return students.filter((s) => s.displayName.toLowerCase().includes(q) || s.studentNumber.includes(q))
  }, [students, studentQuery])

  const selectedUnitMetas = useMemo(
    () => selectedUnitIds.map((id) => idx?.units.find((u) => u.unit.id === id)).filter((u): u is ContentIndex['units'][number] => !!u),
    [selectedUnitIds, idx],
  )
  const totalWords = selectedUnitMetas.reduce((n, u) => n + u.wordCount, 0)
  const orderedModules = ALL_MODULES.filter((m) => modules.has(m))

  const toggleUnit = (uid: string) => {
    setUnitsTouched(true)
    setChosenUnits((prev) => {
      const next = new Set(unitsTouched ? prev : selectedUnitIds)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  const toggleModule = (m: ModuleKey) => {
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
    setChosenStudentIds((prev) => {
      const next = new Set(prev)
      if (next.has(sid)) next.delete(sid)
      else next.add(sid)
      return next
    })
  }

  const canPublish =
    !act.busy &&
    targetStudents.length > 0 &&
    selectedUnitIds.length > 0 &&
    orderedModules.length > 0 &&
    dueYmd >= todayYmd

  const onPublish = async () => {
    if (!canPublish) return
    const body = {
      ...(effectiveTargetMode === 'class' ? { groupId: activeGroupId } : { studentIds: [...chosenStudentIds] }),
      units: selectedUnitIds.map((unitId) => ({ unitId, modules: orderedModules })),
      dueDate: dueYmd,
      rankEnabled: effectiveTargetMode === 'class' ? rankEnabled : false,
      ...(modules.has('dictate') ? { pace, shuffle } : {}),
    }
    const created = await act.run(() => createTask(body))
    if (created) {
      savePrefs({
        groupId: effectiveTargetMode === 'class' ? activeGroupId : prefs.groupId,
        bookId: activeBookId,
        duePreset: duePreset === 'custom' ? (prefs.duePreset ?? '7d') : duePreset,
      })
      navigate(`${base}/tasks/${created.id}?created=1`)
    }
  }

  if (idxQ.error && !idx) return <ErrorState message={idxQ.error} />
  if (!idx || !studentsQ.data || !groupsQ.data) return <LoadingState label="正在加载教材与班级…" />

  if (students.length === 0) {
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
      <div className="flex flex-col gap-3.5">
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
                onChange={setTargetMode}
                options={[
                  { value: 'class', label: '整班' },
                  { value: 'students', label: '指定学生' },
                ]}
              />
            )}
          </div>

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
                    onClick={() => setChosenGroupId(g.id)}
                    className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors ${
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                        : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[var(--bg-deep)]'
                    }`}
                  >
                    {active && <Icon name="check-circle" size={16} />}
                    <span>{g.name}</span>
                    <span className="text-xs font-normal text-[var(--ink-soft)] tabular-nums">{g.memberCount} 人</span>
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
                      const ids = students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)
                      setChosenStudentIds((prev) => new Set([...prev, ...ids]))
                    }}
                    className="y-btn y-btn-secondary y-btn-sm"
                  >
                    + {g.name}
                  </button>
                ))}
                {chosenStudentIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setChosenStudentIds(new Set())}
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
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">2</span>
              <h2 id="step-units" className="text-[15.5px] font-bold text-ink">
                选择单元
              </h2>
            </div>
            {books.length > 1 && (
              <Segmented
                label="切换教材"
                value={activeBookId}
                onChange={(bid) => {
                  setChosenBookId(bid)
                  setUnitsTouched(false)
                  setChosenUnits(new Set())
                }}
                options={books.map((b) => ({ value: b.id, label: b.name }))}
              />
            )}
          </div>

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
                      onChange={setPace}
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
                      onChange={(v) => setShuffle(v === 'shuffle')}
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
                  onClick={() => setDuePreset(opt.key)}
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
                onChange={(e) => setCustomDue(e.target.value)}
                aria-label="选择截止日期"
                className="h-10 rounded-xl border border-[var(--brand)] bg-card px-3 text-sm font-semibold text-ink outline-none"
              />
            )}
          </div>

          {effectiveTargetMode === 'class' && (
            <div className="mt-3.5 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--ink-soft)]">
              <span>单元正确率榜（满 5 人可见）</span>
              <button
                type="button"
                role="switch"
                aria-checked={rankEnabled}
                aria-label="开启单元正确率榜"
                onClick={() => setRankEnabled((v) => !v)}
                className={`relative h-5 w-9 rounded-full transition-colors ${rankEnabled ? 'bg-[var(--brand)]' : 'bg-[#d0d6cc]'}`}
              >
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#fffdf8] transition-all ${rankEnabled ? 'right-0.5' : 'left-0.5'}`} />
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Right: Sticky Live Pupil Home Preview + Publish CTA */}
      <aside className="rounded-[24px] border border-[#d7e2cb] bg-[var(--meadow)] p-4 lg:sticky lg:top-6">
        <div className="mb-3 flex items-center justify-between text-xs">
          <span className="font-bold text-[var(--brand)]">学生首页预览</span>
          <span className="text-[var(--ink-soft)] tabular-nums">{targetLabel}</span>
        </div>

        <div className="rounded-[20px] border border-[#dce4d3] bg-[#fffdf8] p-4 shadow-sm">
          {/* Solo sprout header */}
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
            <div className="flex flex-col gap-2">
              {selectedUnitMetas.slice(0, 3).map((u) => (
                <div
                  key={u.unit.id}
                  className="rounded-[14px] border border-[var(--line-strong)] border-l-[3.5px] border-l-[var(--brand)] bg-[#fffdf8] px-3.5 py-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 truncate font-word text-[14.5px] font-bold text-ink">{u.unit.title}</div>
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
              {selectedUnitMetas.length > 3 && (
                <div className="text-center text-xs text-[var(--ink-muted)] tabular-nums">
                  另含 {selectedUnitMetas.length - 3} 个单元
                </div>
              )}
            </div>
          )}
        </div>

        {act.error && (
          <div role="alert" className="mt-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs font-medium text-[var(--terra-ink)]">
            {act.error}
          </div>
        )}

        <ActionButton
          variant="primary"
          disabled={!canPublish}
          onClick={() => void onPublish()}
          className="mt-3.5 h-12 w-full text-[15px]"
        >
          {act.busy ? '发布中…' : publishLabel}
        </ActionButton>
      </aside>

      {/* Phone / narrow sticky lower-edge publish bar (always reachable above bottom nav) */}
      <div className="fixed inset-x-0 bottom-[62px] z-30 border-t border-[var(--line)] bg-[#fffdf8]/95 px-4 py-2.5 shadow-[0_-4px_14px_rgba(36,52,44,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-[680px] items-center justify-between gap-3">
          <div className="min-w-0 text-xs">
            <div className="truncate font-bold text-ink tabular-nums">{targetLabel}</div>
            <div className="truncate text-[var(--ink-soft)] tabular-nums">
              {selectedUnitMetas.length} 个单元 · {orderedModules.map((m) => MODULE_META[m].label).join('/')} · {fmtShortDate(dueYmd)}截止
            </div>
          </div>
          <ActionButton variant="primary" size="sm" disabled={!canPublish} onClick={() => void onPublish()} className="shrink-0 px-5">
            {act.busy ? '发布中…' : '发布任务'}
          </ActionButton>
        </div>
      </div>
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

  const [bookPick, setBookPick] = useState('')
  const bookId = bookPick && books.some((b) => b.id === bookPick) ? bookPick : (books[0]?.id ?? '')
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

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>选择教材</span>
            <select
              value={bookId}
              onChange={(e) => {
                setBookPick(e.target.value)
                setSel(new Set())
              }}
              className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            >
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
            <span>抽词数（本册共 {bookWords} 词）</span>
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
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
              className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            />
          </label>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-ink">已开通此册学生（{eligible.length} 人）</span>
            {groups.map((g) => (
              <button key={g.id} type="button" onClick={() => addGroup(g.id)} className="y-btn y-btn-secondary y-btn-sm">
                + {g.name}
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
