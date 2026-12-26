import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { GradeGroupedBookOptions, groupBooksByGrade } from '../../components/BookPicker'
import {
  ActionButton,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  FilterChip,
  LoadingState,
} from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { ApiFailure } from '../../lib/api'
import {
  addTaskRecipients,
  bookName,
  booksOf,
  changeBookAccess,
  createGroup,
  createStudent,
  CREDENTIAL_BATCH_TTL_MINUTES,
  deleteGroup,
  deleteStudent,
  errMessage,
  invalidate,
  renameGroup,
  resetPassword,
  setStudentsBook,
  updateGroupMembers,
  updateStudent,
  useAction,
  useBookAccess,
  useContentIndex,
  useGroups,
  useLatestBatch,
  useStudents,
  useTasks,
  useTeacherBase,
} from '../data'
import { fmtRelative, fmtTime } from '../format'
import { BookChips, GroupChips } from '../pickers'
import { RevokeClassBookModal } from '../RevokeClassBookModal'
import { taskHeading } from '../taskFormat'
import type { Credential, Group, Student, TaskCard } from '../types'
import { ConfirmDialog, Field, Modal, TButton, TextInput } from '../ui'
import { ImportCsvDialog } from './ImportCsvDialog'

type PwMode = 'auto' | 'manual'

let lastBooks: string[] = []

function effectiveBookOf(idx: ReturnType<typeof useContentIndex>['data'], s: Student): string | null {
  const ids = s.books.map((b) => b.bookId)
  if (s.currentBookId && ids.includes(s.currentBookId)) return s.currentBookId
  return booksOf(idx).find((b) => ids.includes(b.id))?.id ?? null
}

export function StudentsPage() {
  const base = useTeacherBase()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const groupId = params.get('group') || null

  const groupsQ = useGroups()
  const allQ = useStudents()
  const listQ = useStudents(groupId)
  const idxQ = useContentIndex()
  const accessQ = useBookAccess()
  const activeTasksQ = useTasks({ scope: 'active' })
  const latest = useLatestBatch().data
  const act = useAction()

  const groups = useMemo(() => groupsQ.data?.items ?? [], [groupsQ.data])
  const allStudents = useMemo(() => allQ.data?.items ?? [], [allQ.data])
  const students = useMemo(() => listQ.data?.items ?? [], [listQ.data])
  const idx = idxQ.data
  const books = useMemo(() => booksOf(idx), [idx])
  const currentGroup = groups.find((g) => g.id === groupId) ?? null
  const groupNameMap = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const activeTasksById = useMemo(
    () => new Map((activeTasksQ.data?.tasks ?? []).map((t) => [t.id, t])),
    [activeTasksQ.data],
  )

  const accessMap = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const s of accessQ.data?.students ?? []) {
      m.set(s.studentId, new Set(s.bookIds))
    }
    return m
  }, [accessQ.data])

  const booksForStudent = (s: Student): string[] => {
    const fromMatrix = accessMap.get(s.id)
    if (fromMatrix) return [...fromMatrix]
    return s.books.map((b) => b.bookId)
  }

  const latestCount = useMemo(() => {
    if (!latest || !allQ.data) return 0
    const active = new Set(allQ.data.items.map((s) => s.id))
    return latest.items.filter((c) => active.has(c.studentId)).length
  }, [latest, allQ.data])

  const [query, setQuery] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [activeId, setActiveId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)

  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [renaming, setRenaming] = useState<Student | null>(null)
  const [resetting, setResetting] = useState<Student | null>(null)
  const [deleting, setDeleting] = useState<Student | null>(null)
  const [eraseAll, setEraseAll] = useState(false)
  const [groupDialog, setGroupDialog] = useState<{ group: Group | null } | null>(null)
  const [deletingGroup, setDeletingGroup] = useState<Group | null>(null)
  const [bulkBookOpen, setBulkBookOpen] = useState(false)
  const [bulkGroupOpen, setBulkGroupOpen] = useState(false)
  const [revokingBook, setRevokingBook] = useState<
    | { groupId: string; groupName: string; bookId: string; bookName: string }
    | { studentIds: string[]; scopeLabel: string; bookId: string; bookName: string }
    | null
  >(null)
  const [backfillBusyId, setBackfillBusyId] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const sheetUrl = (batchId: string) => `${base}/credentials/${batchId}`

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return students
    return students.filter((s) => s.displayName.toLowerCase().includes(q) || s.studentNumber.toLowerCase().includes(q))
  }, [students, query])

  const visibleIds = useMemo(() => new Set(filtered.map((s) => s.id)), [filtered])
  const selected = useMemo(() => [...sel].filter((id) => visibleIds.has(id)), [sel, visibleIds])
  const allChecked = filtered.length > 0 && selected.length === filtered.length

  const inspected: Student | null = useMemo(() => {
    if (activeId) {
      const hit = filtered.find((s) => s.id === activeId) ?? allStudents.find((s) => s.id === activeId)
      if (hit) return hit
    }
    return filtered[0] ?? null
  }, [activeId, filtered, allStudents])

  // Books granted to ALL students in the selected class
  const classGrantedBookIds = useMemo(() => {
    const res = new Set<string>()
    if (!currentGroup || students.length === 0) return res
    for (const b of books) {
      if (students.every((s) => booksForStudent(s).includes(b.id))) res.add(b.id)
    }
    return res
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGroup, students, books, accessMap])

  const pickGroup = (id: string | null) => {
    setSel(new Set())
    setActiveId(null)
    setParams(id ? { group: id } : {}, { replace: true })
  }

  const toggleSel = (id: string) =>
    setSel((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const runFeedback = async (okText: string, fn: () => Promise<unknown>) => {
    setErrMsg(null)
    const r = await act.run(fn)
    if (r !== undefined) setFlash(okText)
  }

  const onClassBookChange = async (bookId: string, action: 'grant' | 'revoke') => {
    if (!currentGroup) return
    setErrMsg(null)
    try {
      await changeBookAccess({ groupId: currentGroup.id, bookIds: [bookId], action })
      setFlash(
        action === 'grant'
          ? `已为「${currentGroup.name}」开通《${bookName(idx, bookId)}》`
          : `已为「${currentGroup.name}」收回《${bookName(idx, bookId)}》`,
      )
    } catch (e) {
      setErrMsg(errMessage(e))
    }
  }

  const onToggleStudentBook = async (student: Student, bookId: string, currentlyHas: boolean) => {
    setErrMsg(null)
    if (currentlyHas) {
      setRevokingBook({
        studentIds: [student.id],
        scopeLabel: student.displayName,
        bookId,
        bookName: bookName(idx, bookId),
      })
      return
    }
    try {
      await changeBookAccess({
        studentIds: [student.id],
        bookIds: [bookId],
        action: 'grant',
      })
      setFlash(`已为 ${student.displayName} 开通《${bookName(idx, bookId)}》`)
    } catch (e) {
      setErrMsg(errMessage(e))
    }
  }

  const onBackfillTask = async (student: Student, task: TaskCard) => {
    setErrMsg(null)
    setBackfillBusyId(task.id)
    try {
      await addTaskRecipients(task.id, [student.id], task.groupId ?? undefined)
      setFlash(`已为 ${student.displayName} 补发「${taskHeading(idx, task.units).title}」`)
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409) {
        const detail = (e.body?.fieldErrors ?? []).map((f) => f.message).join('；')
        setErrMsg(`${student.displayName}：${detail || e.message}`)
        invalidate('students:', 'groups', 'tasks:')
      } else {
        setErrMsg(errMessage(e))
      }
    } finally {
      setBackfillBusyId(null)
    }
  }

  const onSetCurrentBook = async (student: Student, bookId: string) => {
    setErrMsg(null)
    try {
      await setStudentsBook([student.id], bookId)
      setFlash(`已将 ${student.displayName} 的当前册设为《${bookName(idx, bookId)}》`)
    } catch (e) {
      setErrMsg(errMessage(e))
    }
  }

  if (listQ.error && !listQ.data) return <ErrorState message={listQ.error} />
  if (!listQ.data || !allQ.data || !groupsQ.data) return <LoadingState label="正在加载学生名册…" />

  return (
    <div className="mx-auto max-w-[1220px]">
      {/* Header */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">学生</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="secondary"
            onClick={() => nav(latest ? sheetUrl(latest.batchId) : `${base}/credentials`)}
          >
            账号信息表
          </ActionButton>
          <ActionButton variant="secondary" onClick={() => setImporting(true)}>
            <Icon name="upload" size={16} />
            批量导入
          </ActionButton>
          <ActionButton variant="primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            添加学生
          </ActionButton>
        </div>
      </header>

      {/* Latest printable credential batch notice */}
      {latest && latestCount > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--brand-soft)] px-4 py-2.5 text-xs font-medium text-[var(--brand)]">
          <span>
            最近一批账号密码（{latestCount} 人）可在 {fmtTime(latest.expiresAt)} 前查看和打印
          </span>
          <Link to={sheetUrl(latest.batchId)} className="font-bold underline underline-offset-4">
            打开账号信息表 →
          </Link>
        </div>
      )}

      {flash && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--brand-soft)] px-4 py-2.5 text-sm font-medium text-[var(--brand)]">
          <span>{flash}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-bold hover:underline">
            关闭
          </button>
        </div>
      )}

      {(errMsg || act.error) && (
        <div role="alert" className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--terra-soft)] px-4 py-2.5 text-sm font-medium text-[var(--terra-ink)]">
          <span>{errMsg ?? act.error}</span>
          <button
            type="button"
            onClick={() => {
              setErrMsg(null)
              act.setError(null)
            }}
            className="text-xs font-bold hover:underline"
          >
            关闭
          </button>
        </div>
      )}

      {/* Class filter pills row */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0" role="toolbar" aria-label="按班级筛选">
          <FilterChip active={!groupId} onClick={() => pickGroup(null)} count={allStudents.length}>
            全部
          </FilterChip>
          {groups.map((g) => (
            <FilterChip key={g.id} active={groupId === g.id} onClick={() => pickGroup(g.id)} count={g.memberCount}>
              {g.name}
            </FilterChip>
          ))}
          <button
            type="button"
            onClick={() => setGroupDialog({ group: null })}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-semibold text-[var(--ink-soft)] hover:bg-[var(--bg-deep)] hover:text-ink"
          >
            <Icon name="plus" size={14} />
            新建班级
          </button>
        </div>

        {currentGroup && (
          <div className="flex shrink-0 items-center gap-2">
            <ActionButton variant="secondary" size="sm" onClick={() => setGroupDialog({ group: currentGroup })}>
              重命名班级
            </ActionButton>
            <ActionButton variant="quiet" size="sm" onClick={() => setDeletingGroup(currentGroup)} className="text-[var(--terra-ink)]">
              删除班级
            </ActionButton>
          </div>
        )}
      </div>

      {/* Class-level textbook bar */}
      {currentGroup && books.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#d6e2cd] bg-[var(--meadow)]/70 px-4 py-2.5 text-xs">
          <span className="font-bold text-[var(--brand)]">{currentGroup.name}教材：</span>
          {books
            .filter((b) => classGrantedBookIds.has(b.id))
            .map((b) => (
              <span
                key={b.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#c9dac0] bg-card px-3 py-1 font-semibold text-ink"
              >
                <Icon name="check-circle" size={14} className="text-[var(--brand)]" />
                {b.name}
                <button
                  type="button"
                  aria-label={`为全班收回 ${b.name}`}
                  onClick={() => setRevokingBook({ groupId: currentGroup.id, groupName: currentGroup.name, bookId: b.id, bookName: b.name })}
                  className="ml-0.5 text-[var(--ink-muted)] hover:text-[var(--terra-ink)]"
                >
                  ×
                </button>
              </span>
            ))}

          {books.some((b) => !classGrantedBookIds.has(b.id)) && (
            <label className="inline-flex max-w-full items-center">
              <span className="sr-only">给整班再开一册</span>
              <select
                aria-label="给整班再开一册"
                value=""
                disabled={students.length === 0}
                onChange={(e) => {
                  if (e.target.value) void onClassBookChange(e.target.value, 'grant')
                }}
                className="h-8 max-w-full cursor-pointer rounded-full border border-dashed border-[var(--brand)]/50 bg-transparent px-3 text-xs font-semibold text-[var(--brand)] outline-none hover:bg-card"
              >
                <option value="">+ 给整班再开一册</option>
                <GradeGroupedBookOptions
                  books={books.filter((b) => !classGrantedBookIds.has(b.id))}
                />
              </select>
            </label>
          )}
        </div>
      )}

      {/* Dark-green Bulk Selection Bar */}
      {selected.length > 0 && (
        <div
          className="sticky top-2 z-20 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--brand)] px-4 py-2.5 text-[#fffdf8] shadow-md"
          role="toolbar"
          aria-label="批量操作"
        >
          <span className="text-sm font-bold tabular-nums">已选 {selected.length} 人</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkBookOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[var(--sun)] px-3 text-xs font-bold text-[#2b3827] hover:brightness-95"
            >
              <Icon name="lock-open" size={14} />
              批量授权教材
            </button>
            {groups.length > 0 && (
              <button
                type="button"
                onClick={() => setBulkGroupOpen(true)}
                className="inline-flex h-8 items-center rounded-xl bg-white/15 px-3 text-xs font-semibold text-[#fffdf8] hover:bg-white/25"
              >
                调整班级
              </button>
            )}
            <button
              type="button"
              onClick={() => nav(`${base}/assign?students=${encodeURIComponent(selected.join(','))}`)}
              className="inline-flex h-8 items-center rounded-xl bg-white/15 px-3 text-xs font-semibold text-[#fffdf8] hover:bg-white/25"
            >
              布置任务
            </button>
            <button
              type="button"
              onClick={() => setSel(new Set())}
              className="px-2 text-xs font-semibold text-white/80 hover:text-white"
            >
              取消选择
            </button>
          </div>
        </div>
      )}

      {/* Main split: Roster table + Single-student inspector */}
      {allStudents.length === 0 ? (
        <div className="y-card p-6">
          <EmptyState
            icon="students"
            title="还没有学生"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <ActionButton variant="primary" onClick={() => setAdding(true)}>
                  <Icon name="plus" size={16} />
                  添加学生
                </ActionButton>
                <ActionButton variant="secondary" onClick={() => setImporting(true)}>
                  <Icon name="upload" size={16} />
                  批量导入 CSV
                </ActionButton>
              </div>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_344px]">
          {/* Left: Roster */}
          <section className="y-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索姓名或学号"
                aria-label="搜索姓名或学号"
                className="h-9 w-full rounded-xl border border-[var(--line-strong)] bg-[#faf7ef] px-3 text-sm text-ink outline-none focus:border-[var(--brand)] sm:w-56"
              />
              <span className="text-xs text-[var(--ink-muted)] tabular-nums">
                显示{currentGroup ? currentGroup.name : '全部'} {filtered.length} 人
              </span>
            </div>

            {filtered.length === 0 ? (
              <EmptyState title={query ? '没有匹配的学生' : '这个班级还没有学生'} />
            ) : (
              <>
                {/* Phone: one block per pupil */}
                <ul className="divide-y divide-[#f0eadc] md:hidden">
                  {filtered.map((s) => {
                    const checked = sel.has(s.id)
                    const sBooks = booksForStudent(s)
                    return (
                      <li key={s.id} className={`px-4 py-3 ${checked ? 'bg-[var(--brand-soft)]/35' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex min-w-0 cursor-pointer items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSel(s.id)}
                              aria-label={`选择 ${s.displayName}`}
                              className="mt-1 h-4 w-4 accent-[var(--brand)]"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[15px] font-bold text-ink">{s.displayName}</span>
                                {(s.missingTaskIds?.length ?? 0) > 0 && (
                                  <span className="rounded-md bg-[var(--sun-soft)] px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--sun-ink)]">
                                    可补发 {s.missingTaskIds!.length} 项
                                  </span>
                                )}
                              </div>
                              <div className="font-word text-xs text-[var(--ink-muted)] tabular-nums">
                                {s.studentNumber} · {s.leaves ?? 0} 片 · {fmtRelative(s.lastActiveAt)}
                              </div>
                            </div>
                          </label>
                          <ActionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setActiveId(s.id)
                              setDrawerOpen(true)
                            }}
                          >
                            管理
                          </ActionButton>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1 pl-6">
                          {sBooks.map((bid) => (
                            <span
                              key={bid}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                currentGroup && !classGrantedBookIds.has(bid)
                                  ? 'bg-[var(--sun-soft)] text-[var(--sun-ink)]'
                                  : 'bg-[var(--bg-deep)] text-[var(--ink-soft)]'
                              }`}
                            >
                              {bookName(idx, bid)}
                            </span>
                          ))}
                        </div>
                      </li>
                    )
                  })}
                </ul>

                {/* Tablet / Desktop: roster table */}
                <div className="hidden md:block">
                  <DataTable>
                    <thead>
                      <tr>
                        <th className="w-10">
                          <input
                            type="checkbox"
                            aria-label="全选"
                            checked={allChecked}
                            onChange={() => setSel(allChecked ? new Set() : new Set(filtered.map((s) => s.id)))}
                            className="h-4 w-4 accent-[var(--brand)]"
                          />
                        </th>
                        <th>学生与学号</th>
                        <th>已授权教材</th>
                        <th>单词叶片</th>
                        <th>最近活跃</th>
                        <th className="text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((s) => {
                        const checked = sel.has(s.id)
                        const isInspected = inspected?.id === s.id
                        const sBooks = booksForStudent(s)
                        return (
                          <tr
                            key={s.id}
                            onClick={() => setActiveId(s.id)}
                            className={`cursor-pointer transition-colors ${
                              isInspected
                                ? 'bg-[var(--brand-soft)]/50'
                                : checked
                                  ? 'bg-[var(--brand-soft)]/25'
                                  : ''
                            }`}
                          >
                            <td onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`选择 ${s.displayName}`}
                                checked={checked}
                                onChange={() => toggleSel(s.id)}
                                className="h-4 w-4 accent-[var(--brand)]"
                              />
                            </td>
                            <td>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-ink">{s.displayName}</span>
                                {(s.missingTaskIds?.length ?? 0) > 0 && (
                                  <span className="rounded-md bg-[var(--sun-soft)] px-1.5 py-0.5 text-[10.5px] font-bold text-[var(--sun-ink)]">
                                    可补发 {s.missingTaskIds!.length} 项
                                  </span>
                                )}
                              </div>
                              <div className="font-word text-[11.5px] text-[var(--ink-muted)] tabular-nums">{s.studentNumber}</div>
                            </td>
                            <td>
                              <div className="flex flex-wrap gap-1">
                                {sBooks.map((bid) => (
                                  <span
                                    key={bid}
                                    className={`rounded-md px-2 py-0.5 text-[11.5px] font-semibold ${
                                      currentGroup && !classGrantedBookIds.has(bid)
                                        ? 'bg-[var(--sun-soft)] text-[var(--sun-ink)]'
                                        : 'bg-[var(--bg-deep)] text-[var(--ink-soft)]'
                                    }`}
                                  >
                                    {bookName(idx, bid)}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="whitespace-nowrap font-semibold text-ink tabular-nums">
                              {s.leaves ?? 0} 片
                            </td>
                            <td className="whitespace-nowrap text-xs text-[var(--ink-soft)]">
                              {fmtRelative(s.lastActiveAt)}
                            </td>
                            <td className="text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setActiveId(s.id)
                                  setDrawerOpen(true)
                                }}
                                className={`text-xs font-bold ${
                                  isInspected ? 'text-[var(--brand)]' : 'text-[var(--ink-soft)] hover:text-[var(--brand)]'
                                }`}
                              >
                                {isInspected ? '管理 →' : '管理'}
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </DataTable>
                </div>
              </>
            )}
          </section>

          {/* Right: Sticky Single-Student Inspector (xl+) */}
          {inspected && (
            <aside className="y-card hidden p-4 xl:sticky xl:top-6 xl:block" aria-label="学生详情管理">
              <StudentInspectorBody
                student={inspected}
                base={base}
                idx={idx}
                books={books}
                grantedIds={booksForStudent(inspected)}
                classGrantedBookIds={classGrantedBookIds}
                currentBookId={effectiveBookOf(idx, inspected)}
                classNames={inspected.groupIds.map((gid) => groupNameMap.get(gid)).filter((n): n is string => !!n)}
                missingTasks={(inspected.missingTaskIds ?? [])
                  .map((tid) => activeTasksById.get(tid))
                  .filter((t): t is TaskCard => !!t)}
                backfillBusyId={backfillBusyId}
                onBackfill={(t) => void onBackfillTask(inspected, t)}
                onToggleBook={(bid, has) => void onToggleStudentBook(inspected, bid, has)}
                onSetCurrentBook={(bid) => void onSetCurrentBook(inspected, bid)}
                onResetPw={() => setResetting(inspected)}
                onRename={() => setRenaming(inspected)}
                onDelete={() => setDeleting(inspected)}
              />
            </aside>
          )}
        </div>
      )}

      {/* Responsive Inspector Drawer for tablet / phone (<1280px) */}
      {drawerOpen && inspected && (
        <div className="xl:hidden">
          <Drawer open onClose={() => setDrawerOpen(false)} title={inspected.displayName}>
            <StudentInspectorBody
              student={inspected}
              base={base}
              idx={idx}
              books={books}
              grantedIds={booksForStudent(inspected)}
              classGrantedBookIds={classGrantedBookIds}
              currentBookId={effectiveBookOf(idx, inspected)}
              classNames={inspected.groupIds.map((gid) => groupNameMap.get(gid)).filter((n): n is string => !!n)}
              missingTasks={(inspected.missingTaskIds ?? [])
                .map((tid) => activeTasksById.get(tid))
                .filter((t): t is TaskCard => !!t)}
              backfillBusyId={backfillBusyId}
              onBackfill={(t) => void onBackfillTask(inspected, t)}
              onToggleBook={(bid, has) => void onToggleStudentBook(inspected, bid, has)}
              onSetCurrentBook={(bid) => void onSetCurrentBook(inspected, bid)}
              onResetPw={() => setResetting(inspected)}
              onRename={() => setRenaming(inspected)}
              onDelete={() => {
                setDrawerOpen(false)
                setDeleting(inspected)
              }}
            />
          </Drawer>
        </div>
      )}

      {/* Unified Book Revocation Preview Modal (Cause B: class, bulk, and single student) */}
      {revokingBook && (
        <RevokeClassBookModal
          {...revokingBook}
          groupNames={groupNameMap}
          onClose={() => setRevokingBook(null)}
          onDone={(msg) => {
            setRevokingBook(null)
            setFlash(msg)
          }}
        />
      )}

      {/* Bulk Book Access Modal */}
      {bulkBookOpen && (
        <BulkBookModal
          count={selected.length}
          books={books}
          onClose={() => setBulkBookOpen(false)}
          onApply={async (bookId, action) => {
            setBulkBookOpen(false)
            if (action === 'revoke') {
              setRevokingBook({
                studentIds: selected,
                scopeLabel: `已选 ${selected.length} 人`,
                bookId,
                bookName: bookName(idx, bookId),
              })
              return
            }
            if (action === 'setCurrent') {
              await runFeedback(`已将 ${selected.length} 人的当前册设为《${bookName(idx, bookId)}》`, () =>
                setStudentsBook(selected, bookId),
              )
            } else {
              await runFeedback(`已为 ${selected.length} 人开通《${bookName(idx, bookId)}》`, () =>
                changeBookAccess({ studentIds: selected, bookIds: [bookId], action: 'grant' }),
              )
            }
          }}
        />
      )}

      {/* Bulk Class Modal */}
      {bulkGroupOpen && (
        <BulkGroupModal
          count={selected.length}
          groups={groups}
          onClose={() => setBulkGroupOpen(false)}
          onAdd={async (g) => {
            setBulkGroupOpen(false)
            await runFeedback(`已将 ${selected.length} 人加入「${g.name}」`, () =>
              updateGroupMembers(g.id, { add: selected }),
            )
          }}
          onRemove={async (g) => {
            setBulkGroupOpen(false)
            await runFeedback(`已将 ${selected.length} 人移出「${g.name}」`, () =>
              updateGroupMembers(g.id, { remove: selected }).then(() => setSel(new Set())),
            )
          }}
        />
      )}

      {/* Existing dialogs reused cleanly */}
      {adding && (
        <AddStudentDialog
          defaultGroupIds={groupId ? [groupId] : []}
          onClose={() => setAdding(false)}
          sheetUrl={sheetUrl}
        />
      )}
      {importing && (
        <ImportCsvDialog
          defaultGroupIds={groupId ? [groupId] : []}
          onClose={() => setImporting(false)}
          onImported={(batchId) => {
            setImporting(false)
            nav(sheetUrl(batchId))
          }}
        />
      )}
      {groupDialog && (
        <GroupNameDialog
          group={groupDialog.group}
          onClose={() => setGroupDialog(null)}
          onDone={(g, created) => {
            setGroupDialog(null)
            if (created) pickGroup(g.id)
            setFlash(created ? `已新建班级「${g.name}」` : `班级已改名为「${g.name}」`)
          }}
        />
      )}
      {renaming && (
        <RenameDialog
          student={renaming}
          onClose={() => setRenaming(null)}
          onDone={(name) => {
            setFlash(`已将 ${renaming.displayName} 改名为 ${name}`)
            setRenaming(null)
          }}
        />
      )}
      {resetting && (
        <ResetPasswordDialog student={resetting} onClose={() => setResetting(null)} sheetUrl={sheetUrl} />
      )}
      <ConfirmDialog
        open={!!deletingGroup}
        danger
        title="删除班级"
        confirmLabel="删除班级"
        message={
          deletingGroup && (
            <>删除班级「{deletingGroup.name}」？班里的 {deletingGroup.memberCount} 名学生不会被删除。</>
          )
        }
        onCancel={() => setDeletingGroup(null)}
        onConfirm={() => {
          const g = deletingGroup
          setDeletingGroup(null)
          if (!g) return
          pickGroup(null)
          void runFeedback(`已删除班级「${g.name}」`, () => deleteGroup(g.id))
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        danger
        title="删除学生"
        confirmLabel="确认删除"
        message={
          deleting && (
            <>
              确定删除 <b>{deleting.displayName}</b>（学号 {deleting.studentNumber}）吗？
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-[var(--brand)]"
                  checked={eraseAll}
                  onChange={(e) => setEraseAll(e.target.checked)}
                />
                <span>
                  同时彻底删除该学生的全部学习数据和录音
                  <span className="block text-xs text-[var(--ink-soft)]">删除后无法恢复。</span>
                </span>
              </label>
            </>
          )
        }
        onCancel={() => {
          setDeleting(null)
          setEraseAll(false)
        }}
        onConfirm={() => {
          const s = deleting
          const erase = eraseAll
          setDeleting(null)
          setEraseAll(false)
          if (!s) return
          void runFeedback(
            erase ? `已彻底删除 ${s.displayName} 和全部学习数据` : `已删除 ${s.displayName}`,
            () => deleteStudent(s, erase),
          )
        }}
      />
    </div>
  )
}

function StudentInspectorBody({
  student,
  base,
  idx,
  books,
  grantedIds,
  classGrantedBookIds,
  currentBookId,
  classNames,
  missingTasks,
  backfillBusyId,
  onBackfill,
  onToggleBook,
  onSetCurrentBook,
  onResetPw,
  onRename,
  onDelete,
}: {
  student: Student
  base: string
  idx: ReturnType<typeof useContentIndex>['data']
  books: { id: string; name: string }[]
  grantedIds: string[]
  classGrantedBookIds: Set<string>
  currentBookId: string | null
  classNames: string[]
  missingTasks: TaskCard[]
  backfillBusyId: string | null
  onBackfill: (task: TaskCard) => void
  onToggleBook: (bookId: string, currentlyHas: boolean) => void
  onSetCurrentBook: (bookId: string) => void
  onResetPw: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const grantedSet = new Set(grantedIds)
  const { hasGrades, groups: gradeGroups } = useMemo(() => groupBooksByGrade(books), [books])
  const defaultGradeKey = useMemo(() => {
    const cur = currentBookId ?? grantedIds[0]
    if (cur) {
      const hit = gradeGroups.find((g) => g.books.some((b) => b.id === cur))
      if (hit) return hit.key
    }
    return gradeGroups[0]?.key ?? ''
  }, [currentBookId, grantedIds, gradeGroups])
  const [pickedGradeKey, setPickedGradeKey] = useState<string>('')
  const activeGradeKey =
    pickedGradeKey && gradeGroups.some((g) => g.key === pickedGradeKey) ? pickedGradeKey : defaultGradeKey
  const grantedBooks = books.filter((b) => grantedSet.has(b.id))
  const ungrantedInGrade =
    (gradeGroups.find((g) => g.key === activeGradeKey)?.books ?? []).filter((b) => !grantedSet.has(b.id))
  const useGradeSplit = books.length > 6 && hasGrades

  const renderBookRow = (b: { id: string; name: string }) => {
    const has = grantedSet.has(b.id)
    const isCurrent = currentBookId === b.id
    const isClassWide = classGrantedBookIds.has(b.id)
    const statusText = !has
      ? '未授权'
      : isCurrent
        ? '当前册'
        : isClassWide
          ? '全班开通'
          : '单独授权'
    return (
      <div
        key={b.id}
        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
          has ? 'border-[#d6e2cd] bg-[#f4f8ee]' : 'border-[var(--line)] bg-[#faf7ef]'
        }`}
      >
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-bold text-ink">{b.name}</div>
          <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink-soft)]">
            <span className={!isClassWide && has && !isCurrent ? 'font-semibold text-[var(--sun-ink)]' : ''}>
              {statusText}
            </span>
            {has && !isCurrent && (
              <button
                type="button"
                onClick={() => onSetCurrentBook(b.id)}
                className="font-semibold text-[var(--brand)] hover:underline"
              >
                设为当前册
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={has}
          aria-label={`${has ? '收回' : '开通'} ${student.displayName} 的 ${b.name}`}
          onClick={() => onToggleBook(b.id, has)}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
            has ? 'bg-[var(--brand)]' : 'bg-[#d0d6cc]'
          }`}
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full bg-[#fffdf8] transition-all ${
              has ? 'right-0.5' : 'left-0.5'
            }`}
          />
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[18px] font-bold text-ink">{student.displayName}</div>
          <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
            学号 {student.studentNumber}
            {classNames.length > 0 ? ` · ${classNames.join(' / ')}` : ''}
          </div>
        </div>
        <Link to={`${base}/students/${student.id}`} className="y-btn y-btn-secondary y-btn-sm shrink-0">
          看学习档案
        </Link>
      </div>

      {/* Backfill missing active class tasks for late joiners */}
      {missingTasks.length > 0 && (
        <div className="rounded-xl border border-[#ebd7a4] bg-[var(--sun-soft)]/70 p-3">
          <div className="mb-2 text-xs font-bold text-[var(--sun-ink)]">
            班级进行中任务可补发（{missingTasks.length}）
          </div>
          <ul className="flex flex-col gap-1.5">
            {missingTasks.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg bg-card px-2.5 py-1.5 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-bold text-ink">{taskHeading(idx, t.units).title}</div>
                  {t.groupName && <div className="text-[11px] text-[var(--ink-muted)]">{t.groupName}</div>}
                </div>
                <ActionButton
                  size="sm"
                  variant="primary"
                  disabled={backfillBusyId === t.id}
                  onClick={() => onBackfill(t)}
                >
                  {backfillBusyId === t.id ? '补发中…' : '补发'}
                </ActionButton>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Account & Password */}
      <div>
        <div className="mb-1.5 text-xs font-semibold text-[var(--ink-soft)]">账号与密码</div>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[#faf7ef] px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[11px] text-[var(--ink-muted)]">登录学号 / 密码</div>
            <div className="font-word text-sm font-bold text-ink tabular-nums">
              {student.studentNumber} · ••••••
            </div>
          </div>
          <ActionButton variant="secondary" size="sm" onClick={onResetPw}>
            <Icon name="key" size={14} />
            重置密码
          </ActionButton>
        </div>
      </div>

      {/* Per-book toggles */}
      <div>
        <div className="mb-1.5 text-xs font-semibold text-[var(--ink-soft)]">已授权教材（单人开关）</div>
        {!useGradeSplit ? (
          <div className="flex flex-col gap-2">{books.map(renderBookRow)}</div>
        ) : (
          <div className="flex flex-col gap-3">
            {grantedBooks.length > 0 ? (
              <div className="flex flex-col gap-2">{grantedBooks.map(renderBookRow)}</div>
            ) : (
              <p className="rounded-xl border border-dashed border-[var(--line)] bg-[#faf7ef] px-3 py-2 text-xs text-[var(--ink-muted)]">
                暂未开通教材，可在下方按年级开通
              </p>
            )}

            <div className="rounded-xl border border-[var(--line)] bg-[#faf7ef] p-2.5">
              <div className="mb-2 text-[11.5px] font-semibold text-[var(--ink-muted)]">按年级开通更多册</div>
              <div className="mb-2 grid grid-cols-3 gap-1" role="radiogroup" aria-label="选择年级">
                {gradeGroups.map((g) => {
                  const active = g.key === activeGradeKey
                  return (
                    <button
                      key={g.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setPickedGradeKey(g.key)}
                      className={`h-7 rounded-lg border text-[11.5px] font-semibold transition-colors ${
                        active
                          ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                          : 'border-[var(--line)] bg-card text-[var(--ink-soft)] hover:text-ink'
                      }`}
                    >
                      {g.label}
                    </button>
                  )
                })}
              </div>
              {ungrantedInGrade.length === 0 ? (
                <p className="py-1 text-center text-xs text-[var(--ink-muted)]">该年级教材已全部开通</p>
              ) : (
                <div className="flex flex-col gap-1.5">{ungrantedInGrade.map(renderBookRow)}</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer secondary actions */}
      <div className="flex items-center justify-between border-t border-[var(--line)] pt-3">
        <button type="button" onClick={onRename} className="text-xs font-semibold text-[var(--ink-soft)] hover:text-ink">
          修改姓名
        </button>
        <button type="button" onClick={onDelete} className="text-xs font-semibold text-[var(--terra-ink)] hover:underline">
          删除学生
        </button>
      </div>
    </div>
  )
}

function BulkBookModal({
  count,
  books,
  onClose,
  onApply,
}: {
  count: number
  books: { id: string; name: string }[]
  onClose: () => void
  onApply: (bookId: string, action: 'grant' | 'revoke' | 'setCurrent') => Promise<void>
}) {
  const [bookId, setBookId] = useState(books[0]?.id ?? '')
  return (
    <Modal open onClose={onClose} title={`批量调整教材（已选 ${count} 人）`}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-xs font-semibold text-[var(--ink-soft)]">
          <span>选择教材</span>
          <select
            value={bookId}
            onChange={(e) => setBookId(e.target.value)}
            className="h-10 w-full max-w-full rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
          >
            <GradeGroupedBookOptions books={books} />
          </select>
        </label>
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <ActionButton variant="secondary" size="sm" onClick={() => void onApply(bookId, 'revoke')}>
            收回此册
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={() => void onApply(bookId, 'setCurrent')}>
            设为当前册
          </ActionButton>
          <ActionButton variant="primary" size="sm" onClick={() => void onApply(bookId, 'grant')}>
            开通此册
          </ActionButton>
        </div>
      </div>
    </Modal>
  )
}

function BulkGroupModal({
  count,
  groups,
  onClose,
  onAdd,
  onRemove,
}: {
  count: number
  groups: Group[]
  onClose: () => void
  onAdd: (g: Group) => Promise<void>
  onRemove: (g: Group) => Promise<void>
}) {
  return (
    <Modal open onClose={onClose} title={`调整班级（已选 ${count} 人）`}>
      <ul className="divide-y divide-[#f0eadc]">
        {groups.map((g) => (
          <li key={g.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
            <span className="min-w-0 truncate font-semibold text-ink">{g.name}</span>
            <div className="flex shrink-0 gap-2">
              <ActionButton variant="secondary" size="sm" onClick={() => void onRemove(g)}>
                移出
              </ActionButton>
              <ActionButton variant="primary" size="sm" onClick={() => void onAdd(g)}>
                加入
              </ActionButton>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

function GroupNameDialog({
  group,
  onClose,
  onDone,
}: {
  group: Group | null
  onClose: () => void
  onDone: (g: Group, created: boolean) => void
}) {
  const [name, setName] = useState(group?.name ?? '')
  const { busy, error, setError, run } = useAction()
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setError('请填写班级名称')
    const r = await run(() => (group ? renameGroup(group.id, name.trim()) : createGroup(name.trim())))
    if (r) onDone(r, !group)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={group ? '重命名班级' : '新建班级'}
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
            {group ? '保存' : '新建'}
          </TButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label="班级名称" error={error}>
          {(id) => <TextInput id={id} value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="例如 三(1) 芽芽班" />}
        </Field>
      </form>
    </Modal>
  )
}

function PasswordChoice({
  mode,
  setMode,
  value,
  setValue,
}: {
  mode: PwMode
  setMode: (m: PwMode) => void
  value: string
  setValue: (v: string) => void
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-semibold">密码</legend>
      <div className="flex gap-2">
        {(['auto', 'manual'] as const).map((m) => (
          <label
            key={m}
            className={`flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold ${
              mode === m
                ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                : 'border-[var(--line-strong)] bg-card text-[var(--ink-soft)]'
            }`}
          >
            <input type="radio" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
            {m === 'auto' ? '自动生成' : '手动填写'}
          </label>
        ))}
      </div>
      {mode === 'manual' ? (
        <TextInput
          aria-label="密码"
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase())}
          placeholder="4–64 位，不区分大小写"
          className="font-word"
        />
      ) : (
        <p className="text-xs text-[var(--ink-soft)]">自动生成 4–6 位易读组合（不含易混字符）。</p>
      )}
    </fieldset>
  )
}

function CredentialResult({ credential }: { credential: Credential }) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--brand)]/40 bg-[#faf7ef] p-4 text-center [overflow-wrap:anywhere]">
      <div className="font-display text-lg font-bold">{credential.displayName}</div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div>
          <div className="text-xs text-[var(--ink-soft)]">学号</div>
          <div className="font-word text-xl font-bold">{credential.studentNumber}</div>
        </div>
        <div>
          <div className="text-xs text-[var(--ink-soft)]">密码{credential.generated ? '（自动）' : ''}</div>
          <div className="font-word text-xl font-bold tracking-wider">{credential.password}</div>
        </div>
      </div>
      <p className="mt-3 text-xs text-[var(--ink-soft)]">
        密码仅在 {CREDENTIAL_BATCH_TTL_MINUTES} 分钟内可查看打印。
      </p>
    </div>
  )
}

function AddStudentDialog({
  defaultGroupIds,
  onClose,
  sheetUrl,
}: {
  defaultGroupIds: string[]
  onClose: () => void
  sheetUrl: (id: string) => string
}) {
  const idx = useContentIndex().data
  const groups = useGroups().data?.items ?? []
  const [bookIds, setBookIds] = useState<string[]>(lastBooks)
  const [groupIds, setGroupIds] = useState<string[]>(defaultGroupIds)
  const nav = useNavigate()
  const { busy, run } = useAction()
  const [sn, setSn] = useState('')
  const [name, setName] = useState('')
  const [mode, setMode] = useState<PwMode>('auto')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<{ field: 'sn' | 'name' | 'pw'; msg: string } | null>(null)
  const [result, setResult] = useState<{ credential: Credential; batchId: string } | null>(null)

  const submit = async () => {
    if (busy) return
    if (!sn.trim()) return setErr({ field: 'sn', msg: '请填写学号' })
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(sn.trim())) return setErr({ field: 'sn', msg: '学号只能包含字母、数字、- 和 _' })
    if (!name.trim()) return setErr({ field: 'name', msg: '请填写姓名' })
    if (mode === 'manual' && pw.length < 4) return setErr({ field: 'pw', msg: '密码至少 4 位' })
    setErr(null)
    const ordered = booksOf(idx).filter((b) => bookIds.includes(b.id)).map((b) => b.id)
    const r = await run(() =>
      createStudent({
        studentNumber: sn.trim(),
        displayName: name.trim(),
        password: mode === 'manual' ? pw : undefined,
        bookIds: ordered,
        currentBookId: ordered[0],
        groupIds,
      }).catch((e: unknown) => {
        const body = e instanceof ApiFailure ? e.body : undefined
        const fields = (body?.fieldErrors ?? []).map((f) => f.field).join(' ')
        const field =
          body?.code === 'student_number_taken' || /student_?number/i.test(fields)
            ? 'sn'
            : /display_?name/i.test(fields)
              ? 'name'
              : 'pw'
        setErr({ field, msg: errMessage(e) })
        throw e
      }),
    )
    if (r) {
      lastBooks = bookIds
      setResult({ credential: r.credential, batchId: r.credentialBatchId })
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={result ? '学生已添加' : '添加学生'}
      footer={
        result ? (
          <>
            <TButton
              onClick={() => {
                setSn('')
                setName('')
                setPw('')
                setResult(null)
              }}
            >
              继续添加
            </TButton>
            <TButton onClick={() => nav(sheetUrl(result.batchId))}>打印卡片</TButton>
            <TButton variant="primary" onClick={onClose}>
              完成
            </TButton>
          </>
        ) : (
          <>
            <TButton onClick={onClose}>取消</TButton>
            <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
              {busy ? '添加中…' : '添加'}
            </TButton>
          </>
        )
      }
    >
      {result ? (
        <CredentialResult credential={result.credential} />
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <Field label="学号" error={err?.field === 'sn' ? err.msg : null}>
            {(id) => <TextInput id={id} value={sn} onChange={(e) => setSn(e.target.value)} placeholder="例如 20260209" className="font-word" />}
          </Field>
          <Field label="姓名" error={err?.field === 'name' ? err.msg : null}>
            {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 林小禾" />}
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">开通教材</span>
            <BookChips idx={idx} value={bookIds} onChange={setBookIds} />
          </div>
          {groups.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">班级（可选）</span>
              <GroupChips groups={groups} value={groupIds} onChange={setGroupIds} />
            </div>
          )}
          <PasswordChoice mode={mode} setMode={setMode} value={pw} setValue={setPw} />
          {err?.field === 'pw' && <p className="text-sm text-[var(--terra-ink)]">{err.msg}</p>}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  )
}

function RenameDialog({
  student,
  onClose,
  onDone,
}: {
  student: Student
  onClose: () => void
  onDone: (name: string) => void
}) {
  const [name, setName] = useState(student.displayName)
  const { busy, error: err, setError: setErr, run } = useAction()
  const submit = async () => {
    if (busy) return
    if (!name.trim()) return setErr('请填写姓名')
    const r = await run(() => updateStudent(student, { displayName: name.trim() }))
    if (r) onDone(r.displayName)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="修改姓名"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
            保存
          </TButton>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label={`学号 ${student.studentNumber}`} error={err}>
          {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </form>
    </Modal>
  )
}

function ResetPasswordDialog({
  student,
  onClose,
  sheetUrl,
}: {
  student: Student
  onClose: () => void
  sheetUrl: (id: string) => string
}) {
  const nav = useNavigate()
  const [mode, setMode] = useState<PwMode>('auto')
  const [pw, setPw] = useState('')
  const { busy, error: err, setError: setErr, run } = useAction()
  const [result, setResult] = useState<{ credential: Credential; batchId: string } | null>(null)
  const submit = async () => {
    if (busy) return
    if (mode === 'manual' && pw.length < 4) return setErr('密码至少 4 位')
    const r = await run(() => resetPassword(student, mode === 'manual' ? pw : undefined))
    if (r) setResult({ credential: r.credential, batchId: r.credentialBatchId })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={result ? '密码已重置' : `重置 ${student.displayName} 的密码`}
      footer={
        result ? (
          <>
            <TButton onClick={() => nav(sheetUrl(result.batchId))}>打印卡片</TButton>
            <TButton variant="primary" onClick={onClose}>
              完成
            </TButton>
          </>
        ) : (
          <>
            <TButton onClick={onClose}>取消</TButton>
            <TButton variant="primary" disabled={busy} onClick={() => void submit()}>
              重置密码
            </TButton>
          </>
        )
      }
    >
      {result ? (
        <CredentialResult credential={result.credential} />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-xs text-[var(--ink-soft)]">重置后旧密码立即失效。</p>
          <PasswordChoice mode={mode} setMode={setMode} value={pw} setValue={setPw} />
          {err && <p className="text-sm text-[var(--terra-ink)]">{err}</p>}
        </div>
      )}
    </Modal>
  )
}
