/**
 * Data hooks + mutations for teacher pages, backed by the real API (openapi-fetch client in
 * lib/api.ts). Reads go through a tiny keyed cache so that mutations can invalidate and
 * refetch whatever pages are showing; every hook returns `{ data, error, loading }` where
 * `error` is the server's Chinese message.
 */
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { api, ApiFailure, call } from '../lib/api'
import { loadIndex, loadPack, type Pack } from '../lib/content'
import type { ContentIndex } from '../gen/content.zod'
import type {
  AccessChange,
  AccessMatrix,
  AssignmentCreate,
  AssignmentCreateResult,
  AssignmentList,
  BookGrantResult,
  BookProgress,
  BookTestCreate,
  BookTestDetail,
  BookTestList,
  BookTestSummary,
  BookWordStates,
  CredentialSheet,
  Group,
  GroupList,
  LearningTask,
  LearningTaskInput,
  MarkingPaper,
  PasswordResetResult,
  RecordingList,
  Student,
  StudentCreate,
  StudentCreated,
  StudentImportResult,
  StudentList,
  StudentProgressDetail,
  StudentUpdate,
  TaskBoard,
  TaskChange,
  TaskOverview,
  UnitDashboard,
  WordGrid,
} from './types'

/** Absolute path where TeacherApp is mounted (e.g. "/teacher"), so pages can build links. */
export const TeacherBaseContext = createContext('/teacher')
export const useTeacherBase = () => useContext(TeacherBaseContext)

/** Mirrors server CREDENTIAL_BATCH_TTL_MINUTES default (display only; the sheet carries expiresAt). */
export const CREDENTIAL_BATCH_TTL_MINUTES = 60
export const TEACHER_PASSWORD_MIN_LENGTH = 10

export const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---------------------------------------------------------------- query cache

export interface Query<T> {
  data: T | null
  error: string | null
  /** HTTP status of the error (0 = network), if any. */
  errorStatus: number | null
  loading: boolean
}

interface Entry {
  state: Query<unknown>
  fetcher: () => Promise<unknown>
  seq: number
  activeCount: number
  stale: boolean
}

const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

const IDLE: Query<never> = { data: null, error: null, errorStatus: null, loading: false }

function run(key: string, e: Entry) {
  const seq = ++e.seq
  e.stale = false
  e.state = { ...e.state, loading: true }
  emit()
  e.fetcher().then(
    (data) => {
      if (cache.get(key) !== e || e.seq !== seq) return
      e.state = { data, error: null, errorStatus: null, loading: false }
      emit()
    },
    (err: unknown) => {
      if (cache.get(key) !== e || e.seq !== seq) return
      // Keep stale data so open dialogs/pages survive a failed refresh, with error clearly set.
      e.state = { data: e.state.data, error: errMessage(err), errorStatus: err instanceof ApiFailure ? err.status : null, loading: false }
      emit()
    },
  )
}

/**
 * Invalidate cached queries matching `prefixes`:
 * - Active (currently mounted) queries refetch immediately.
 * - Inactive (closed) queries are only marked stale (never refetched in the background)
 *   and heavy detail/report entries are evicted to prevent memory growth.
 */
export function invalidate(...prefixes: string[]) {
  for (const [key, e] of cache) {
    if (!prefixes.some((p) => key.startsWith(p))) continue
    if (e.activeCount > 0) {
      run(key, e)
    } else if (key.startsWith('task:') || key.startsWith('taskReport:') || key.startsWith('taskWords:')) {
      cache.delete(key)
    } else {
      e.stale = true
    }
  }
}

/** Drop everything (logout). */
let generation = 0
export function clearTeacherCache() {
  cache.clear()
  knownBatch.clear()
  generation++
  emit()
}

function useQuery<T>(key: string | null, fetcher: () => Promise<T>): Query<T> {
  const gen = useSyncExternalStore(subscribe, () => generation)
  useEffect(() => {
    if (!key) return
    let e = cache.get(key)
    if (!e) {
      e = { state: { ...IDLE, loading: true }, fetcher, seq: 0, activeCount: 0, stale: false }
      cache.set(key, e)
      e.activeCount++
      run(key, e)
    } else {
      e.fetcher = fetcher
      e.activeCount++
      if (!e.state.loading && (e.stale || e.state.error || !e.state.data)) {
        run(key, e)
      }
    }
    return () => {
      const cur = cache.get(key)
      if (cur === e && cur.activeCount > 0) cur.activeCount--
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, gen])
  const snap = useSyncExternalStore(
    subscribe,
    useCallback(() => (key ? cache.get(key)?.state : undefined), [key]),
  )
  if (!key) return IDLE
  return (snap as Query<T> | undefined) ?? { ...IDLE, loading: true }
}

// ---------------------------------------------------------------- reads

/** The teacher's students, optionally one group's (null = everyone). */
export function useStudents(groupId: string | null = null) {
  return useQuery<StudentList>(`students:${groupId ?? 'all'}`, () => call(api.GET('/students', { params: { query: groupId ? { groupId } : {} } })))
}

export function useGroups() {
  return useQuery<GroupList>('groups', () => call(api.GET('/groups')))
}

export function useAssignments() {
  return useQuery<AssignmentList>('assignments', () => call(api.GET('/assignments')))
}

export type TaskPeriodQuery = { groupId?: string; scope?: 'active' | 'all'; from?: string; to?: string }

export function useTasks(q: TaskPeriodQuery = {}) {
  const key = `tasks:${q.groupId ?? ''}:${q.scope ?? 'active'}:${q.from ?? ''}:${q.to ?? ''}`
  return useQuery<TaskOverview>(key, () =>
    call(
      api.GET('/tasks', {
        params: {
          query: {
            ...(q.groupId ? { groupId: q.groupId } : {}),
            ...(q.scope ? { scope: q.scope } : {}),
            ...(q.from ? { from: q.from } : {}),
            ...(q.to ? { to: q.to } : {}),
          },
        },
      }),
    ),
  )
}

export function useTask(id: string | undefined) {
  return useQuery<LearningTask>(id ? `task:${id}` : null, () =>
    call(api.GET('/tasks/{id}', { params: { path: { id: id! } } })),
  )
}

export function useTaskWordGrid(taskId: string | undefined, unitId: string | null) {
  return useQuery<WordGrid>(taskId && unitId ? `taskWords:${taskId}:${unitId}` : null, () =>
    call(api.GET('/tasks/{id}/units/{unitId}/words', { params: { path: { id: taskId!, unitId: unitId! } } })),
  )
}

export function useMarkingQueue(status: 'submitted' | 'published' = 'submitted', enabled = true) {
  return useQuery<{ items: MarkingPaper[] }>(enabled ? `markingQueue:${status}` : null, () =>
    call(api.GET('/dictations/queue', { params: { query: { status } } })),
  )
}

export function useTaskReport(id: string | undefined, studentId?: string | null) {
  return useQuery<LearningTask>(id ? `taskReport:${id}:${studentId ?? ''}` : null, () =>
    call(api.GET('/tasks/{id}/report', { params: { path: { id: id! }, query: studentId ? { studentId } : {} } })),
  )
}

export function useStudentReport(studentId: string | undefined, from?: string, to?: string) {
  return useQuery<TaskBoard>(studentId ? `studentReport:${studentId}:${from ?? ''}:${to ?? ''}` : null, () =>
    call(api.GET('/students/{studentId}/report', { params: { path: { studentId: studentId! }, query: { ...(from ? { from } : {}), ...(to ? { to } : {}) } } })),
  )
}

export function useBookAccess() {
  return useQuery<AccessMatrix>('bookAccess', () => call(api.GET('/book-access')))
}

export async function createTask(body: LearningTaskInput): Promise<LearningTask> {
  const r = await call(api.POST('/tasks', { body }))
  invalidate('tasks:', 'task:', 'students:', 'bookAccess')
  return r
}

export async function changeTask(id: string, body: TaskChange): Promise<LearningTask> {
  const r = await call(api.PATCH('/tasks/{id}', { params: { path: { id } }, body }))
  invalidate('tasks:', `task:${id}`, `taskReport:${id}`, 'progress:', 'students:')
  return r
}

export async function addTaskRecipients(id: string, studentIds: string[], groupId?: string): Promise<LearningTask> {
  const r = await call(
    api.POST('/tasks/{id}/recipients', {
      params: { path: { id } },
      body: { studentIds, ...(groupId ? { groupId } : {}) },
    }),
  )
  invalidate('tasks:', `task:${id}`, `taskReport:${id}`, `taskWords:${id}:`, 'students:', 'bookAccess')
  return r
}

export async function changeBookAccess(body: AccessChange): Promise<AccessMatrix> {
  const r = await call(api.POST('/book-access', { body }))
  if (!body.preview) {
    invalidate('bookAccess', 'students:', 'progress:', 'bookProgress:', 'bookWords:')
  }
  return r
}

export async function setStudentCheckin(studentId: string, day: string, checkedIn: boolean): Promise<void> {
  await call(api.PUT('/students/{studentId}/checkin', { params: { path: { studentId } }, body: { day, checkedIn } }))
  invalidate('tasks:')
}

export function useUnitDashboard(unitId: string | null, groupId: string | null = null) {
  return useQuery<UnitDashboard>(unitId ? `dashboard:${unitId}:${groupId ?? ''}` : null, () =>
    call(api.GET('/units/{unitId}/dashboard', { params: { path: { unitId: unitId! }, query: groupId ? { groupId } : {} } })),
  )
}

function getSheet(batchId?: string): Promise<CredentialSheet> {
  // JSON (default Accept); the spec also allows text/csv, hence the union in the generated type.
  return call(api.GET('/students:credentials', { params: { query: batchId ? { batchId } : {} } })) as Promise<CredentialSheet>
}

/** Plaintext cards must not survive navigation in the stale-while-revalidate cache.
 * undefined requests the latest batch; null skips the request. */
export function useCredentialSheet(batchId: string | undefined | null): Query<CredentialSheet> {
  const [result, setResult] = useState<{ id?: string; query: Query<CredentialSheet> }>()
  useEffect(() => {
    if (batchId === null) return
    let cancelled = false
    let timer: number | undefined
    const expire = () => setResult({ id: batchId, query: { ...IDLE, errorStatus: 410 } })
    getSheet(batchId).then(
      (sheet) => {
        if (cancelled) return
        const remaining = Date.parse(sheet.expiresAt) - Date.now()
        if (remaining <= 0) return expire()
        setResult({ id: batchId, query: { ...IDLE, data: sheet } })
        timer = window.setTimeout(expire, remaining)
      },
      (e: unknown) => {
        if (!cancelled) setResult({ id: batchId, query: { ...IDLE, error: errMessage(e), errorStatus: e instanceof ApiFailure ? e.status : null } })
      },
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [batchId])
  if (batchId === null) return IDLE
  return result && result.id === batchId ? result.query : { ...IDLE, loading: true }
}

// The credential batch created in this browser session. We don't probe the server for "latest"
// on every page view because "no batch" is a 404 (noisy in the console).
const knownBatch = new Map<string, string>()
function rememberBatch(batchId: string) {
  knownBatch.set('latest', batchId)
  emit()
}

/** The most recent credential batch created in this session (null if none / expired). */
export function useLatestBatch() {
  const batchId = useSyncExternalStore(subscribe, () => knownBatch.get('latest'))
  return useCredentialSheet(batchId ?? null)
}

export function useStudentProgress(studentId: string | undefined) {
  return useQuery<StudentProgressDetail>(studentId ? `progress:${studentId}` : null, () =>
    call(api.GET('/students/{studentId}/progress', { params: { path: { studentId: studentId! } } })),
  )
}

export function useRecordings(studentId: string | undefined, unitId: string | null) {
  return useQuery<RecordingList>(studentId && unitId ? `recordings:${studentId}:${unitId}` : null, () =>
    call(api.GET('/students/{studentId}/recordings', { params: { path: { studentId: studentId! }, query: { unitId: unitId! } } })),
  )
}

/** Unit catalog (the default textbook; there is one for now). Units are in book order. */
export function useContentIndex() {
  return useQuery<ContentIndex>('index', () => loadIndex())
}

export interface BookInfo {
  id: string
  name: string
}

/** Books of a catalog, in order. */
export function booksOf(idx: ContentIndex | null | undefined): BookInfo[] {
  const out: BookInfo[] = []
  for (const u of idx?.units ?? []) if (!out.some((b) => b.id === u.book.id)) out.push({ id: u.book.id, name: u.book.name })
  return out
}

/** Name of a student's current book (null = the textbook's first book). */
export function bookName(idx: ContentIndex | null | undefined, bookId: string | null | undefined): string {
  const books = booksOf(idx)
  if (!bookId) return books[0]?.name ?? '—'
  return books.find((b) => b.id === bookId)?.name ?? bookId
}

export function usePack(unitId: string | null) {
  return useQuery<Pack>(unitId ? `pack:${unitId}` : null, () => loadPack(unitId!))
}

/** Packs of every unit in the textbook (student detail lists all of them). */
export function useAllPacks() {
  return useQuery<Pack[]>('packs', () => loadIndex().then((idx) => Promise.all(idx.units.map((u) => loadPack(u.unit.id)))))
}

// ---------------------------------------------------------------- books (decisions.md #75)

export function useBookProgress(bookId: string | null, groupId: string | null = null) {
  return useQuery<BookProgress>(bookId ? `bookProgress:${bookId}:${groupId ?? ''}` : null, () =>
    call(api.GET('/books/{bookId}/progress', { params: { path: { bookId: bookId! }, query: groupId ? { groupId } : {} } })),
  )
}

export function useStudentBookWords(studentId: string | null, bookId: string | null) {
  return useQuery<BookWordStates>(studentId && bookId ? `bookWords:${studentId}:${bookId}` : null, () =>
    call(api.GET('/students/{studentId}/books/{bookId}/word-states', { params: { path: { studentId: studentId!, bookId: bookId! } } })),
  )
}

export function useBookTests() {
  return useQuery<BookTestList>('bookTests', () => call(api.GET('/book-tests')))
}

export function useBookTest(testId: string | undefined) {
  return useQuery<BookTestDetail>(testId ? `bookTest:${testId}` : null, () => call(api.GET('/book-tests/{testId}', { params: { path: { testId: testId! } } })))
}

/** Names of the books a student has (in textbook order). */
export function grantedBookIds(student: { books: { bookId: string }[] }): Set<string> {
  return new Set(student.books.map((b) => b.bookId))
}

const bookKeys = ['students:', 'progress:', 'bookProgress:', 'bookWords:', 'dashboard:']

export async function grantBooks(studentIds: string[], bookIds: string[]): Promise<BookGrantResult> {
  const r = await call(api.POST('/students:grantBooks', { body: { studentIds, bookIds } }))
  invalidate(...bookKeys)
  return r
}

export async function undoBookGrant(studentId: string, bookId: string): Promise<void> {
  await call(api.DELETE('/students/{studentId}/books/{bookId}', { params: { path: { studentId, bookId } } }))
  invalidate(...bookKeys)
}

export async function createBookTest(body: BookTestCreate): Promise<BookTestSummary> {
  const r = await call(api.POST('/book-tests', { body }))
  invalidate('bookTests', 'progress:', 'bookProgress:')
  return r
}

// ---------------------------------------------------------------- mutations
// Each throws ApiFailure (Chinese `.message`) on failure and refreshes affected queries on success.

const studentKeys = ['students:', 'groups', 'dashboard:', 'assignments']

export async function createStudent(body: StudentCreate): Promise<StudentCreated> {
  const r = await call(api.POST('/students', { body }))
  rememberBatch(r.credentialBatchId)
  invalidate(...studentKeys)
  return r
}

export async function importStudents(csv: string, confirm: boolean, opts: { bookIds?: string[]; currentBookId?: string; groupIds?: string[] } = {}): Promise<StudentImportResult> {
  const r = await call(api.POST('/students:import', { body: { csv, confirm, ...opts } }))
  if (r.committed) {
    if (r.credentialBatchId) rememberBatch(r.credentialBatchId)
    invalidate(...studentKeys)
  }
  return r
}

export async function resetPassword(student: Student, password?: string): Promise<PasswordResetResult> {
  const r = await call(api.POST('/students/{studentId}/reset-password', { params: { path: { studentId: student.id } }, body: password ? { password } : {} }))
  rememberBatch(r.credentialBatchId)
  return r
}

export async function updateStudent(student: Pick<Student, 'id'>, body: StudentUpdate): Promise<Student> {
  const r = await call(api.PATCH('/students/{studentId}', { params: { path: { studentId: student.id } }, body }))
  invalidate(...studentKeys, `progress:${student.id}`, 'bookProgress:')
  return r
}

/** Sets the 当前册; students who don't have the book get it granted too (`granted`). */
export async function setStudentsBook(studentIds: string[], bookId: string): Promise<{ updated: number; granted: number }> {
  const r = await call(api.POST('/students:setBook', { body: { studentIds, bookId } }))
  invalidate(...studentKeys, ...bookKeys)
  return r
}

/** erase: also delete all of the student's learning data and recordings, permanently (decisions.md #67). */
export async function deleteStudent(student: Student, erase = false): Promise<void> {
  await call(api.DELETE('/students/{studentId}', { params: { path: { studentId: student.id }, query: erase ? { erase: true } : {} } }))
  invalidate(...studentKeys)
}

export async function createGroup(name: string): Promise<Group> {
  const r = await call(api.POST('/groups', { body: { name } }))
  invalidate('groups')
  return r
}

export async function renameGroup(groupId: string, name: string): Promise<Group> {
  const r = await call(api.PATCH('/groups/{groupId}', { params: { path: { groupId } }, body: { name } }))
  invalidate('groups')
  return r
}

export async function deleteGroup(groupId: string): Promise<void> {
  await call(api.DELETE('/groups/{groupId}', { params: { path: { groupId } } }))
  invalidate(...studentKeys, 'progress:')
}

export async function updateGroupMembers(groupId: string, change: { add?: string[]; remove?: string[] }): Promise<Group> {
  const r = await call(api.POST('/groups/{groupId}/members', { params: { path: { groupId } }, body: change }))
  invalidate(...studentKeys, 'progress:')
  return r
}

export async function createAssignment(body: AssignmentCreate): Promise<AssignmentCreateResult> {
  const r = await call(api.POST('/assignments', { body }))
  invalidate('assignments', 'dashboard:', ...bookKeys)
  return r
}

export async function deleteStudentAssignment(studentId: string, unitId: string): Promise<void> {
  await call(api.DELETE('/students/{studentId}/assignments/{unitId}', { params: { path: { studentId, unitId } } }))
  invalidate('assignments', 'dashboard:', `progress:${studentId}`, 'tasks:', 'task:', 'students:')
}

/** Async action state for buttons/dialogs. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(errMessage(e))
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, setError, run }
}
