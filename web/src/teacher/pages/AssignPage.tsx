import { SheetPrintMenu } from '../SheetPrint'
import { serverNow } from '../../lib/serverClock'
import { DateField } from '../DateField'
import { useEffect, useMemo, useRef, useState } from 'react'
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
import type { ContentIndex } from '../../gen/content.zod'
import { ApiFailure } from '../../lib/api'
import {
  bookName,
  booksOf,
  createBookTest,
  createTask,
  invalidate,
  personalDictation,
  useAction,
  useBookTests,
  useCommonBooks,
  useContentIndex,
  useGroups,
  useStudents,
  useTasks,
  useTeacherBase,
  type PersonalResult,
} from '../data'
import { addDays, dateInTz, rankingLabel } from '../taskFormat'
import type { DictationPace, Group, LearningTask, Student } from '../types'

type TopTab = 'unit' | 'personal'
type PersonalKind = 'weak-dictation' | 'book-test'
type TargetMode = 'class' | 'students'

const ALL_MODULES: ModuleKey[] = ['read', 'learn', 'dictate']
const PACE_LABEL: Record<DictationPace, string> = { slow: '慢速', normal: '标准', fast: '快速' }
const WEAK_COUNTS = [10, 15, 20, 30] as const

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

function fmtShortDate(ymd: string): string {
  const parts = ymd.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return ymd
  return `${parts[1]}月${parts[2]}日`
}

type PublishConflict = {
  code: string
  message: string
  details: string[]
  existingTask?: LearningTask
}

function refreshRoster() {
  invalidate('students:all', 'groups')
}

function RosterErrorBanner({ studentsError, groupsError }: { studentsError: string | null; groupsError: string | null }) {
  if (!studentsError && !groupsError) return null
  const source = studentsError ? '学生名单' : '班级列表'
  return <ErrorState message={`${source}加载失败，${studentsError || groupsError}`} onRetry={refreshRoster} />
}

/**
 * Shared `布置给谁` selector — identical in both 单元任务 and 个性化布置 (picture-notes.md #9).
 */
function RecipientPicker({
  recipientCount,
  stepNumber,
  groups,
  students,
  membersByGroup,
  targetMode,
  setTargetMode,
  activeGroupId,
  setChosenGroupId,
  chosenStudentIds,
  setChosenStudentIds,
  rosterMismatch,
  fresh,
  onEdit,
}: {
  recipientCount?: number
  stepNumber?: number
  groups: Group[]
  students: Student[]
  membersByGroup: Map<string, Student[]>
  targetMode: TargetMode
  setTargetMode: (m: TargetMode) => void
  activeGroupId: string
  setChosenGroupId: (id: string) => void
  chosenStudentIds: Set<string>
  setChosenStudentIds: (fn: (prev: Set<string>) => Set<string>) => void
  rosterMismatch: boolean
  fresh: boolean
  onEdit?: () => void
}) {
  const [query, setQuery] = useState('')
  const effectiveMode: TargetMode = groups.length === 0 ? 'students' : targetMode

  const filteredStudents = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return students
    return students.filter((s) => s.displayName.toLowerCase().includes(q) || s.studentNumber.includes(q))
  }, [students, query])

  const toggleStudent = (sid: string) => {
    onEdit?.()
    setChosenStudentIds((prev) => {
      const next = new Set(prev)
      if (next.has(sid)) next.delete(sid)
      else next.add(sid)
      return next
    })
  }

  return (
    <section className="y-card p-4" aria-labelledby="step-who">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {stepNumber != null && (
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">
              {stepNumber}
            </span>
          )}
          <h2 id="step-who" className="text-[15.5px] font-bold text-ink">
            布置给谁{effectiveMode === 'students' && recipientCount != null && ` · ${recipientCount} 人`}
          </h2>
        </div>
        {groups.length > 0 && (
          <Segmented<TargetMode>
            label="布置对象方式"
            value={effectiveMode}
            onChange={(m) => {
              onEdit?.()
              setTargetMode(m)
            }}
            options={[
              { value: 'class', label: '整班' },
              { value: 'students', label: '指定学生' },
            ]}
          />
        )}
      </div>

      {rosterMismatch && fresh && (
        <div role="alert" className="y-error mb-3">
          <span className="min-w-0 flex-1">班级人数与名单不一致，请刷新后核对发布对象。</span>
          <ActionButton size="sm" onClick={refreshRoster}>
            刷新名单
          </ActionButton>
        </div>
      )}

      {effectiveMode === 'class' ? (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="选择班级">
          {groups.map((g) => {
            const active = g.id === activeGroupId
            return (
              <button
                key={g.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  onEdit?.()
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
                <span className="shrink-0 text-xs font-normal text-[var(--ink-soft)] tabular-nums">
                  {recipientCount != null && active ? `发布给 ${recipientCount} 人` : `${membersByGroup.get(g.id)?.length ?? 0} 人`}
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索姓名或学号"
              aria-label="搜索学生"
              className="h-9 w-52 rounded-xl border border-[var(--line-strong)] bg-[#faf7ef] px-3 text-sm text-ink outline-none focus:border-[var(--brand)]"
            />
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  onEdit?.()
                  const ids = (membersByGroup.get(g.id) ?? []).map((s) => s.id)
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
                  onEdit?.()
                  setChosenStudentIds(() => new Set())
                }}
                className="y-btn y-btn-quiet y-btn-sm"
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
  )
}

export function AssignPage() {
  const [params] = useSearchParams()
  const modeParam = params.get('mode')
  const [tab, setTab] = useState<TopTab>(() =>
    modeParam === 'personal' || modeParam === 'dictation' || modeParam === 'book-test' ? 'personal' : 'unit',
  )
  const [personalKind, setPersonalKind] = useState<PersonalKind>(() =>
    modeParam === 'book-test' ? 'book-test' : 'weak-dictation',
  )

  // Keep requestId & allowDuplicate across tab switches and retries until server gives a definite answer
  const [unitRequestId, setUnitRequestId] = useState<string>(() => makeUuid())
  const [unitAllowDuplicate, setUnitAllowDuplicate] = useState(false)
  const [unitConflict, setUnitConflict] = useState<PublishConflict | null>(null)

  const paramGroup = params.get('group') ?? ''
  const paramStudents = useMemo(
    () => (params.get('students') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    [params],
  )
  const [targetMode, setTargetMode] = useState<TargetMode>(() =>
    paramStudents.length > 0 ? 'students' : 'class',
  )
  const [chosenGroupId, setChosenGroupId] = useState<string>(() => paramGroup)
  const [chosenStudentIds, setChosenStudentIds] = useState<Set<string>>(() => new Set(paramStudents))

  return (
    <div className="mx-auto max-w-[1160px]">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">布置任务</h1>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="布置方式">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'unit'}
            onClick={() => setTab('unit')}
            className={`y-btn ${tab === 'unit' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            单元任务
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'personal'}
            onClick={() => setTab('personal')}
            className={`y-btn ${tab === 'personal' ? 'y-btn-primary' : 'y-btn-secondary'} rounded-full`}
          >
            个性化布置
          </button>
        </div>
      </header>

      <div hidden={tab !== 'unit'}>
        <UnitTaskComposer
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          chosenGroupId={chosenGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          requestId={unitRequestId}
          setRequestId={setUnitRequestId}
          allowDuplicate={unitAllowDuplicate}
          setAllowDuplicate={setUnitAllowDuplicate}
          publishConflict={unitConflict}
          setPublishConflict={setUnitConflict}
        />
      </div>

      {tab === 'personal' && (
        <PersonalAssignComposer
          kind={personalKind}
          setKind={setPersonalKind}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          chosenGroupId={chosenGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
        />
      )}
    </div>
  )
}

function UnitTaskComposer({
  targetMode,
  setTargetMode,
  chosenGroupId,
  setChosenGroupId,
  chosenStudentIds,
  setChosenStudentIds,
  requestId,
  setRequestId,
  allowDuplicate,
  setAllowDuplicate,
  publishConflict,
  setPublishConflict,
}: {
  targetMode: TargetMode
  setTargetMode: (m: TargetMode) => void
  chosenGroupId: string
  setChosenGroupId: (id: string) => void
  chosenStudentIds: Set<string>
  setChosenStudentIds: (fn: (prev: Set<string>) => Set<string>) => void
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
  const now = serverNow()

  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idxQ = useContentIndex()
  const activeTasksQ = useTasks({ view: 'desk' })
  const act = useAction()

  const tz = activeTasksQ.data?.timezone ?? 'Asia/Shanghai'
  const todayYmd = dateInTz(now, tz)

  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])
  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])

  const paramUnit = params.get('unit') ?? ''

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
    if (effectiveTargetMode === 'class') return membersByGroup.get(activeGroupId) ?? []
    return students.filter((s) => chosenStudentIds.has(s.id))
  }, [effectiveTargetMode, activeGroupId, students, chosenStudentIds, membersByGroup])

  const targetStudentIds = useMemo(() => targetStudents.map((s) => s.id), [targetStudents])
  const commonQ = useCommonBooks(targetStudentIds)
  const rosterMismatch =
    effectiveTargetMode === 'class' && !!activeGroup && activeGroup.memberCount !== targetStudents.length

  const sharedBookIds = useMemo(() => commonQ.data?.bookIds ?? [], [commonQ.data])
  const sharedBooks = useMemo(
    () => books.filter((b) => sharedBookIds.includes(b.id)),
    [books, sharedBookIds],
  )

  const unitBookId = useMemo(() => {
    if (!paramUnit || !idx) return ''
    return idx.units.find((u) => u.unit.id === paramUnit)?.book.id ?? ''
  }, [paramUnit, idx])

  const [pickedBookId, setPickedBookId] = useState('')
  const [chosenUnits, setChosenUnits] = useState<Set<string>>(() =>
    paramUnit ? new Set([paramUnit]) : new Set(),
  )
  const [unitsTouched, setUnitsTouched] = useState(() => !!paramUnit)
  const [modules, setModules] = useState<Set<ModuleKey>>(() => new Set(ALL_MODULES))
  const [pace, setPace] = useState<DictationPace>('normal')
  const [shuffle, setShuffle] = useState(false)
  const [showDictOpts, setShowDictOpts] = useState(false)
  const [dueYmd, setDueYmd] = useState<string>(() => addDays(todayYmd, 7))
  const [rankEnabled, setRankEnabled] = useState(true)

  const markEditedAfterConflict = () => {
    if (publishConflict && publishConflict.code !== 'request_changed' && publishConflict.code !== 'duplicate_task') {
      setPublishConflict(null)
    }
  }

  const activeBookId = useMemo(() => {
    if (sharedBooks.length === 0) return ''
    if (pickedBookId && sharedBooks.some((b) => b.id === pickedBookId)) return pickedBookId
    if (unitBookId && sharedBooks.some((b) => b.id === unitBookId)) return unitBookId
    return sharedBooks[0].id
  }, [sharedBooks, pickedBookId, unitBookId])

  const bookUnits = useMemo(
    () =>
      activeBookId
        ? (idx?.units ?? []).filter((u) => u.book.id === activeBookId).sort((a, b) => a.unit.order - b.unit.order)
        : [],
    [idx, activeBookId],
  )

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
      if (t.period === 'recent') continue
      if (effectiveTargetMode === 'class' && t.groupId !== activeGroupId) continue
      for (const u of t.units) s.add(u.unitId)
    }
    return s
  }, [activeTasksQ.data, effectiveTargetMode, activeGroupId])

  const selectedUnitMetas = useMemo(
    () =>
      selectedUnitIds
        .map((id) => bookUnits.find((u) => u.unit.id === id))
        .filter((u): u is ContentIndex['units'][number] => !!u),
    [selectedUnitIds, bookUnits],
  )
  const totalWords = selectedUnitMetas.reduce((n, u) => n + u.wordCount, 0)
  const orderedModules = ALL_MODULES.filter((m) => modules.has(m))

  const toggleUnit = (uid: string) => {
    markEditedAfterConflict()
    setUnitsTouched(true)
    setChosenUnits((prev) => {
      const baseSet = unitsTouched ? [...prev].filter((id) => visibleUnitIdSet.has(id)) : selectedUnitIds
      const next = new Set(baseSet)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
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

  const noCommonBook = targetStudents.length > 0 && commonQ.data != null && sharedBooks.length === 0

  const canPublish =
    studentsQ.fresh &&
    commonQ.fresh &&
    groupsQ.fresh &&
    !rosterMismatch &&
    !act.busy &&
    targetStudents.length > 0 &&
    !noCommonBook &&
    selectedUnitIds.length > 0 &&
    orderedModules.length > 0 &&
    dueYmd >= todayYmd

  const submitWithRequestId = async (useRequestId: string, dup = false) => {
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
      ...(dup ? { allowDuplicate: true } : {}),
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

  if (studentsQ.error || groupsQ.error) {
    return <RosterErrorBanner studentsError={studentsQ.error} groupsError={groupsQ.error} />
  }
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

  // picture-notes.md #1: Publish button reads `发布给 N 人`, never a cut class name
  const publishLabel = `发布给 ${targetStudents.length} 人`
  const previewStudent = targetStudents[0]
  const targetSummary =
    effectiveTargetMode === 'class' && activeGroup
      ? `${activeGroup.name} · ${targetStudents.length} 人`
      : `已选 ${targetStudents.length} 人`

  return (
    <div className="grid grid-cols-1 items-start gap-4 pb-24 lg:grid-cols-[minmax(0,1fr)_348px] lg:pb-0">
      <div className="flex min-w-0 flex-col gap-3.5">
        {publishConflict && (
          <div role="alert" className="rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-4 text-sm text-[var(--terra-ink)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{publishConflict.message}</span>
              {publishConflict.code === 'request_changed' || publishConflict.code === 'duplicate_task' ? (
                <div className="flex flex-wrap items-center gap-2">
                  {publishConflict.existingTask && (
                    <Link to={`${base}/tasks/${publishConflict.existingTask.id}`} className="y-btn y-btn-secondary y-btn-sm">
                      打开已发布任务
                    </Link>
                  )}
                  <ActionButton size="sm" variant="primary" disabled={!canPublish} onClick={handlePublishAsSecondTask}>
                    另发一份新任务
                  </ActionButton>
                </div>
              ) : publishConflict.code === 'no_common_book' ? (
                <Link to={effectiveTargetMode === 'class' && activeGroupId ? `${base}/students?group=${activeGroupId}` : `${base}/students`} className="y-btn y-btn-secondary y-btn-sm">
                  开通教材
                </Link>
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
            {publishConflict.code !== 'no_common_book' && publishConflict.details.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {publishConflict.details.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Step 1: 布置给谁 */}
        <RecipientPicker
          stepNumber={1}
          groups={groups}
          students={students}
          membersByGroup={membersByGroup}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          activeGroupId={activeGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          rosterMismatch={rosterMismatch}
          fresh={studentsQ.fresh && groupsQ.fresh}
          onEdit={markEditedAfterConflict}
        />

        {/* Step 2: 共同教材 + 单元 (ONLY books shared by all selected recipients) */}
        <section className="y-card p-4" aria-labelledby="step-units">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">
                2
              </span>
              <h2 id="step-units" className="text-[15.5px] font-bold text-ink">
                选择单元
              </h2>
            </div>
            {sharedBooks.length === 1 && (
              <span className="text-xs font-semibold text-[var(--ink-soft)]">{sharedBooks[0].name}</span>
            )}
          </div>

          {targetStudents.length === 0 ? (
            <p className="rounded-xl bg-[#faf7ef] px-4 py-5 text-center text-xs text-[var(--ink-muted)]">
              请先选择布置对象
            </p>
          ) : commonQ.error ? (
            <ErrorState message={commonQ.error} onRetry={() => invalidate('students:common:')} />
          ) : commonQ.loading && !commonQ.data ? (
            <LoadingState rows={2} label="正在检查共同教材…" />
          ) : noCommonBook ? (
            <div className="rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-4">
              <div className="text-sm font-bold text-[var(--terra-ink)]">所选学生没有共同教材</div>
              <p className="mt-1 text-xs text-[var(--ink-soft)]">
                单元任务只能布置所选学生共同开通的教材。请先在学生页为缺少教材的学生开通同一册。
              </p>
              {(commonQ.data?.missing.length ?? 0) > 0 && (
                <ul className="mt-2.5 flex flex-col gap-1 text-xs text-ink">
                  {commonQ.data!.missing.map((m) => (
                    <li key={m.studentId} className="flex flex-wrap items-center gap-1.5">
                      <b>{m.name}</b>
                      <span className="text-[var(--ink-soft)]">
                        {m.bookIds.length > 0 ? '未开通：' + m.bookIds.map((b) => bookName(idx, b)).join('、') : '未开通任何教材'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <Link
                  to={effectiveTargetMode === 'class' && activeGroupId ? `${base}/students?group=${activeGroupId}` : `${base}/students`}
                  className="y-btn y-btn-secondary y-btn-sm"
                >
                  去学生页开通教材
                </Link>
              </div>
            </div>
          ) : (
            <>
              {sharedBooks.length > 1 && (
                <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="选择共同教材">
                  {sharedBooks.map((b) => {
                    const active = b.id === activeBookId
                    return (
                      <button
                        key={b.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          markEditedAfterConflict()
                          setPickedBookId(b.id)
                          setUnitsTouched(false)
                          setChosenUnits(new Set())
                        }}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                            : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)] hover:text-ink'
                        }`}
                      >
                        {b.name}
                      </button>
                    )
                  })}
                </div>
              )}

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
            </>
          )}
        </section>

        {/* Step 3: 模块 */}
        <section className="y-card p-4" aria-labelledby="step-mods">
          <div className="mb-3 flex items-center gap-2.5">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">
              3
            </span>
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
                  <span>听写：全部 {totalWords} 词</span>
                  <span>语速：{PACE_LABEL[pace]}</span>
                  <span>顺序：{shuffle ? '乱序' : '按序'}</span>
                </div>
                <div className="ml-auto flex items-center gap-3">
                  <SheetPrintMenu groups={selectedUnitMetas.map((u) => ({ label: u.unit.title, count: u.wordCount }))} />
                  <button
                    type="button"
                    onClick={() => setShowDictOpts((v) => !v)}
                    className="font-semibold text-[var(--brand)] hover:underline"
                  >
                    {showDictOpts ? '收起' : '微调'}
                  </button>
                </div>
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

        {/* Step 4: Single-line deadline (default 1 week) + ranking switch */}
        <section className="y-card p-4" aria-labelledby="step-due">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-[#fffdf8]">
                4
              </span>
              <label htmlFor="unit-due" id="step-due" className="text-[15.5px] font-bold text-ink">
                截止日期
              </label>
            </div>
            <DateField
              id="unit-due"
              min={todayYmd}
              value={dueYmd}
              onChange={(e) => {
                markEditedAfterConflict()
                setDueYmd(e.target.value)
              }}
              className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink outline-none focus:border-[var(--brand)]"
            />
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

      {/* Right: Sticky Live Pupil Home Preview + Publish CTA (`发布给 N 人`) */}
      <aside className="min-w-0 rounded-[24px] border border-[#d7e2cb] bg-[var(--meadow)] p-4 lg:sticky lg:top-6">
        <div className="mb-3 flex items-center justify-between gap-2 text-xs">
          <span className="shrink-0 font-bold text-[var(--brand)]">学生首页预览</span>
          <span className="truncate text-[var(--ink-soft)] tabular-nums">{targetSummary}</span>
        </div>

        <div className="rounded-[20px] border border-[#dce4d3] bg-[#fffdf8] p-4 shadow-sm">
          <div className="mb-3.5 flex items-center gap-3 border-b border-[var(--line)] pb-3.5">
            <div className="relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full bg-[#f4f7ec]">
              <img src="/art/sprouts/sprout2-100.webp" alt="" className="h-12 w-12 object-contain" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-bold text-ink">
                {previewStudent?.displayName ?? '小芽同学'}
              </div>
              <div className="truncate text-xs text-[var(--ink-muted)]">{activeGroup?.name ?? '芽芽成长园'}</div>
            </div>
          </div>

          <div className="mb-2 text-xs font-semibold text-[var(--ink-soft)]">老师布置的</div>

          {selectedUnitMetas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--line-strong)] px-3 py-5 text-center text-xs text-[var(--ink-muted)]">
              {noCommonBook ? '需先统一教材' : '请至少选择一个单元'}
            </div>
          ) : (
            <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto pr-0.5">
              {selectedUnitMetas.map((u) => (
                <div key={u.unit.id} className="rounded-[14px] border border-[var(--line-strong)] bg-[#fffdf8] px-3.5 py-3">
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
          {act.busy ? '发布中…' : publishLabel}
        </ActionButton>
      </aside>

      {/* Phone / narrow sticky publish bar */}
      <div className="fixed inset-x-0 bottom-[62px] z-30 border-t border-[var(--line)] bg-[#fffdf8]/95 px-4 py-2.5 shadow-[0_-4px_14px_rgba(36,52,44,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-[680px] items-center justify-between gap-3">
          <div className="min-w-0 text-xs">
            <div className="truncate font-bold text-ink tabular-nums">{targetSummary}</div>
            <div className="truncate text-[var(--ink-soft)] tabular-nums">
              {selectedUnitMetas.length} 个单元 · {fmtShortDate(dueYmd)}截止
            </div>
          </div>
          <ActionButton variant="primary" size="sm" disabled={!canPublish} onClick={() => void handlePublish()} className="shrink-0 px-5">
            {act.busy ? '发布中…' : publishLabel}
          </ActionButton>
        </div>
      </div>
    </div>
  )
}

/**
 * 个性化布置: two options only (每人最弱词听写 | 整本书毕业测试), no `探索功能` badge,
 * no redundant explanation lines, identical `布置给谁`, 1-week default deadline.
 */
function PersonalAssignComposer({
  kind,
  setKind,
  targetMode,
  setTargetMode,
  chosenGroupId,
  setChosenGroupId,
  chosenStudentIds,
  setChosenStudentIds,
}: {
  kind: PersonalKind
  setKind: (k: PersonalKind) => void
  targetMode: TargetMode
  setTargetMode: (m: TargetMode) => void
  chosenGroupId: string
  setChosenGroupId: (id: string) => void
  chosenStudentIds: Set<string>
  setChosenStudentIds: (fn: (prev: Set<string>) => Set<string>) => void
}) {
  const base = useTeacherBase()
  const groupsQ = useGroups()
  const studentsQ = useStudents()
  const idxQ = useContentIndex()
  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data])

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
    if (effectiveTargetMode === 'class') return membersByGroup.get(activeGroupId) ?? []
    return students.filter((s) => chosenStudentIds.has(s.id))
  }, [effectiveTargetMode, activeGroupId, students, chosenStudentIds, membersByGroup])

  const rosterMismatch =
    effectiveTargetMode === 'class' && !!activeGroup && activeGroup.memberCount !== targetStudents.length

  if (studentsQ.error || groupsQ.error) {
    return <RosterErrorBanner studentsError={studentsQ.error} groupsError={groupsQ.error} />
  }
  if (!studentsQ.data || !groupsQ.data || !idxQ.data) {
    return <LoadingState label="正在加载班级与学生…" />
  }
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

  return (
    <div className="flex flex-col gap-4">
      {/* Two clean choices, no `探索功能` label, no redundant explanation prose */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label="个性化布置类型">
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'weak-dictation'}
          onClick={() => setKind('weak-dictation')}
          className={`flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left text-[15px] font-bold transition-colors ${
            kind === 'weak-dictation'
              ? 'border-[var(--brand)] bg-[var(--brand-soft)]/70 text-[var(--brand)]'
              : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[#faf7ef]'
          }`}
        >
          <span>每人最弱词听写</span>
          {kind === 'weak-dictation' && <Icon name="check-circle" size={18} />}
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={kind === 'book-test'}
          onClick={() => setKind('book-test')}
          className={`flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left text-[15px] font-bold transition-colors ${
            kind === 'book-test'
              ? 'border-[var(--brand)] bg-[var(--brand-soft)]/70 text-[var(--brand)]'
              : 'border-[var(--line-strong)] bg-card text-ink hover:bg-[#faf7ef]'
          }`}
        >
          <span>整本书毕业测试</span>
          {kind === 'book-test' && <Icon name="check-circle" size={18} />}
        </button>
      </section>

      {kind === 'weak-dictation' ? (
        <WeakDictationFlow
          groups={groups}
          students={students}
          membersByGroup={membersByGroup}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          effectiveTargetMode={effectiveTargetMode}
          activeGroupId={activeGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          targetStudents={targetStudents}
          rosterMismatch={rosterMismatch}
          fresh={studentsQ.fresh && groupsQ.fresh}
        />
      ) : (
        <BookTestFlow
          groups={groups}
          students={students}
          membersByGroup={membersByGroup}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          effectiveTargetMode={effectiveTargetMode}
          activeGroupId={activeGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          targetStudents={targetStudents}
          rosterMismatch={rosterMismatch}
          fresh={studentsQ.fresh && groupsQ.fresh}
        />
      )}
    </div>
  )
}

function WeakDictationFlow({
  groups,
  students,
  membersByGroup,
  targetMode,
  setTargetMode,
  effectiveTargetMode,
  activeGroupId,
  setChosenGroupId,
  chosenStudentIds,
  setChosenStudentIds,
  targetStudents,
  rosterMismatch,
  fresh,
}: {
  groups: Group[]
  students: Student[]
  membersByGroup: Map<string, Student[]>
  targetMode: TargetMode
  setTargetMode: (m: TargetMode) => void
  effectiveTargetMode: TargetMode
  activeGroupId: string
  setChosenGroupId: (id: string) => void
  chosenStudentIds: Set<string>
  setChosenStudentIds: (fn: (prev: Set<string>) => Set<string>) => void
  targetStudents: Student[]
  rosterMismatch: boolean
  fresh: boolean
}) {
  const base = useTeacherBase()
  const navigate = useNavigate()
  const now = serverNow()
  const todayYmd = dateInTz(now)
  const [count, setCount] = useState<number>(15)
  const [pace, setPace] = useState<DictationPace>('normal')
  const [shuffle, setShuffle] = useState(true)
  const [dueYmd, setDueYmd] = useState<string>(() => addDays(todayYmd, 7))
  const [requestId] = useState<string>(() => makeUuid())
  const [preview, setPreview] = useState<PersonalResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewErr, setPreviewErr] = useState<string | null>(null)
  const act = useAction()
  const [retry, setRetry] = useState(0)
  const reqSeq = useRef(0)

  const studentIdsKey = useMemo(() => targetStudents.map((s) => s.id).join(','), [targetStudents])

  // Auto-preview whenever recipients / count / pace / shuffle / dueDate change
  useEffect(() => {
    const seq = ++reqSeq.current
    setPreview(null)
    const ids = studentIdsKey ? studentIdsKey.split(',') : []
    if (ids.length === 0 || !fresh || rosterMismatch) {
      setPreviewLoading(false)
      setPreviewErr(null)
      return
    }
    setPreviewLoading(true)
    setPreviewErr(null)
    void personalDictation({
      requestId,
      studentIds: ids,
      ...(effectiveTargetMode === 'class' && activeGroupId ? { groupId: activeGroupId } : {}),
      count,
      pace,
      shuffle,
      dueDate: dueYmd,
    }).then(
      (res) => {
        if (reqSeq.current !== seq) return
        setPreview(res)
        setPreviewLoading(false)
      },
      (err: unknown) => {
        if (reqSeq.current !== seq) return
        setPreview(null)
        setPreviewErr(err instanceof Error ? err.message : String(err))
        setPreviewLoading(false)
      },
    )
  }, [studentIdsKey, effectiveTargetMode, activeGroupId, count, pace, shuffle, dueYmd, fresh, rosterMismatch, requestId, retry])

  const withWords = useMemo(() => (preview?.items ?? []).filter((it) => it.words.length > 0), [preview])
  const withoutWords = useMemo(() => (preview?.items ?? []).filter((it) => it.words.length === 0), [preview])

  const canPublish =
    fresh &&
    !rosterMismatch &&
    !act.busy &&
    !previewLoading &&
    !!preview?.previewToken &&
    withWords.length > 0 &&
    dueYmd >= todayYmd

  const handlePublish = async () => {
    if (!canPublish || !preview) return
    const res = await act.run(() =>
      personalDictation({
        requestId,
        studentIds: targetStudents.map((s) => s.id),
        ...(effectiveTargetMode === 'class' && activeGroupId ? { groupId: activeGroupId } : {}),
        count,
        pace,
        shuffle,
        dueDate: dueYmd,
        previewToken: preview.previewToken,
      }),
    )
    if (res?.taskId) {
      navigate(`${base}/tasks/${res.taskId}?created=1`)
    }
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-3.5">
        <RecipientPicker
          recipientCount={preview ? withWords.length : undefined}
          groups={groups}
          students={students}
          membersByGroup={membersByGroup}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          activeGroupId={activeGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          rosterMismatch={rosterMismatch}
          fresh={fresh}
        />

        <section className="y-card flex flex-col gap-4 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-2 text-xs font-bold text-ink">每人抽取词数</div>
              <div className="flex flex-wrap gap-1.5 tabular-nums">
                {WEAK_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCount(n)}
                    className={`y-filter-chip ${count === n ? 'active' : ''}`}
                  >
                    {n} 词
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="personal-due" className="text-xs font-bold text-ink">
                截止日期
              </label>
              <DateField
                id="personal-due"
                min={todayYmd}
                value={dueYmd}
                onChange={(e) => setDueYmd(e.target.value)}
                className="h-10 w-fit rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink outline-none focus:border-[var(--brand)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-[var(--line)] pt-3 text-xs text-[var(--ink-soft)]">
            <div className="flex items-center gap-2">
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
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-ink">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={(e) => setShuffle(e.target.checked)}
                className="h-4 w-4 accent-[var(--brand)]"
              />
              打乱词序
            </label>
            <div className="ml-auto">
              <SheetPrintMenu groups={withWords.map((item) => ({ label: item.name, count: item.words.length }))} />
            </div>
          </div>
        </section>
      </div>

      {/* Right: Per-pupil preview + publish */}
      <aside className="y-card p-4 lg:sticky lg:top-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[14.5px] font-bold text-ink">每人独立词表预览</h2>
          {preview && <span className="text-xs text-[var(--ink-muted)] tabular-nums">{withWords.length} 人</span>}
        </div>

        {targetStudents.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--ink-muted)]">请先选择学生</p>
        ) : previewErr ? (
          <ErrorState message={previewErr} onRetry={() => setRetry(n => n + 1)} />
        ) : previewLoading && !preview ? (
          <LoadingState rows={2} label="正在生成每人词表…" />
        ) : preview ? (
          <div className="flex flex-col gap-2.5">
            {withoutWords.length > 0 && (
              <div className="rounded-xl border border-[#ebd7a4] bg-[var(--sun-soft)] px-3 py-2 text-xs text-[var(--sun-ink)]">
                暂无可选词，跳过：{withoutWords.map((w) => w.name).join('、')}
              </div>
            )}

            <div className="flex max-h-[340px] flex-col gap-2 overflow-y-auto pr-0.5">
              {withWords.map((item) => (
                <div key={item.studentId} className="rounded-xl border border-[var(--line)] bg-[#faf7ef] px-3 py-2.5">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <b className="text-ink">{item.name}</b>
                    <span className="text-[var(--ink-soft)] tabular-nums">
                      {item.words.length < count
                          ? `${item.words.length} 词（不足 ${count} 词）`
                          : `${item.words.length} 词`}
                    </span>
                  </div>
                  {item.words.length > 0 && (
                    <div className="truncate font-word text-xs text-[var(--ink-soft)]">
                      {item.words
                        .slice(0, 6)
                        .map((w) => w.text)
                        .join(', ')}
                      {item.words.length > 6 ? '…' : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {act.error && (
          <div role="alert" className="mt-3 rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs font-medium text-[var(--terra-ink)]">
            {act.error}
          </div>
        )}

        <ActionButton
          variant="primary"
          disabled={!canPublish}
          onClick={() => void handlePublish()}
          className="mt-4 h-11 w-full text-[14.5px]"
        >
          {act.busy ? '发布中…' : preview ? `发布给 ${withWords.length} 人` : '发布任务'}
        </ActionButton>
      </aside>
    </div>
  )
}

function BookTestFlow({
  groups,
  students,
  membersByGroup,
  targetMode,
  setTargetMode,
  effectiveTargetMode,
  activeGroupId,
  setChosenGroupId,
  chosenStudentIds,
  setChosenStudentIds,
  targetStudents,
  rosterMismatch,
  fresh,
}: {
  groups: Group[]
  students: Student[]
  membersByGroup: Map<string, Student[]>
  targetMode: TargetMode
  setTargetMode: (m: TargetMode) => void
  effectiveTargetMode: TargetMode
  activeGroupId: string
  setChosenGroupId: (id: string) => void
  chosenStudentIds: Set<string>
  setChosenStudentIds: (fn: (prev: Set<string>) => Set<string>) => void
  targetStudents: Student[]
  rosterMismatch: boolean
  fresh: boolean
}) {
  const base = useTeacherBase()
  const idx = useContentIndex().data
  const testsQ = useBookTests()
  const act = useAction()
  const now = serverNow()
  const todayYmd = dateInTz(now)

  const books = useMemo(() => booksOf(idx), [idx])
  const targetStudentIds = useMemo(() => targetStudents.map((s) => s.id), [targetStudents])
  const commonQ = useCommonBooks(targetStudentIds)
  const sharedBookIds = useMemo(() => commonQ.data?.bookIds ?? [], [commonQ.data])
  const sharedBooks = useMemo(() => books.filter((b) => sharedBookIds.includes(b.id)), [books, sharedBookIds])

  const [bookPick, setBookPick] = useState('')
  const bookId =
    bookPick && sharedBooks.some((b) => b.id === bookPick) ? bookPick : (sharedBooks[0]?.id ?? '')
  const book = sharedBooks.find((b) => b.id === bookId)
  const bookWords = useMemo(
    () => (idx?.units ?? []).filter((u) => u.book.id === bookId).reduce((n, u) => n + u.wordCount, 0),
    [idx, bookId],
  )
  const [size, setSize] = useState(40)
  const [dueYmd, setDueYmd] = useState(() => addDays(todayYmd, 7))
  const [flash, setFlash] = useState<string | null>(null)
  const tests = testsQ.data?.items ?? []

  const onCreate = async () => {
    if (!book || targetStudents.length === 0 || act.busy || !fresh || !commonQ.fresh || rosterMismatch || dueYmd < todayYmd) return
    const dueAt = dueYmd ? new Date(`${dueYmd}T23:59:59+08:00`).toISOString() : null
    const created = await act.run(() =>
      createBookTest({ bookId, studentIds: targetStudents.map((s) => s.id), size, dueAt }),
    )
    if (created) {
      setFlash(`已给 ${targetStudents.length} 人布置《${book.name}》毕业测试（${created.wordCount} 词）`)
    }
  }

  const noCommonBook = targetStudents.length > 0 && commonQ.data != null && sharedBooks.length === 0

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-3.5">
        <RecipientPicker
          groups={groups}
          students={students}
          membersByGroup={membersByGroup}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          activeGroupId={activeGroupId}
          setChosenGroupId={setChosenGroupId}
          chosenStudentIds={chosenStudentIds}
          setChosenStudentIds={setChosenStudentIds}
          rosterMismatch={rosterMismatch}
          fresh={fresh}
        />

        <section className="y-card flex flex-col gap-4 p-4">
          {flash && (
            <div className="rounded-xl bg-[var(--brand-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--brand)]">
              {flash}
            </div>
          )}

          {targetStudents.length === 0 ? (
            <EmptyState title="请先选择学生" />
          ) : commonQ.error ? (
            <ErrorState message={commonQ.error} onRetry={() => invalidate('students:common:')} />
          ) : !commonQ.fresh ? (
            <LoadingState label="正在核对教材…" />
          ) : noCommonBook ? (
            <div className="rounded-2xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-4 text-xs text-[var(--terra-ink)]">
              <b className="text-sm">所选学生没有共同教材</b>
              <div className="mt-2">
                <Link
                  to={effectiveTargetMode === 'class' && activeGroupId ? `${base}/students?group=${activeGroupId}` : `${base}/students`}
                  className="y-btn y-btn-secondary y-btn-sm"
                >
                  去学生页开通教材
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                  <span>教材</span>
                  <select
                    value={bookId}
                    onChange={(e) => setBookPick(e.target.value)}
                    disabled={sharedBooks.length === 0}
                    className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
                  >
                    {sharedBooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                  <span>抽词数（共 {bookWords} 词）</span>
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

                <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                  <span>截止日期</span>
                  <DateField
                    min={todayYmd}
                    value={dueYmd}
                    onChange={(e) => setDueYmd(e.target.value)}
                    className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
                  />
                </label>
              </div>

              {act.error && (
                <div role="alert" className="rounded-xl bg-[var(--terra-soft)] px-3 py-2 text-xs text-[var(--terra-ink)]">
                  {act.error}
                </div>
              )}

              <div className="flex justify-end">
                <ActionButton
                  variant="primary"
                  disabled={!book || targetStudents.length === 0 || act.busy || rosterMismatch || !fresh || !commonQ.fresh || dueYmd < todayYmd}
                  onClick={() => void onCreate()}
                >
                  {act.busy ? '发布中…' : `发布给 ${targetStudents.length} 人`}
                </ActionButton>
              </div>
            </>
          )}
        </section>
      </div>

      <aside className="y-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-bold text-ink">已布置的毕业测试</h2>
          {testsQ.fresh && <span className="text-xs text-[var(--ink-muted)] tabular-nums">{tests.length} 份</span>}
        </div>
        {testsQ.error ? (
          <ErrorState message={testsQ.error} onRetry={() => invalidate('bookTests')} />
        ) : !testsQ.data ? <LoadingState /> : tests.length === 0 ? (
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
                  <StatusChip
                    tone={t.counts.completed === t.counts.total && t.counts.total > 0 ? 'done' : 'neutral'}
                    className="border-0 bg-transparent px-0"
                  >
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
