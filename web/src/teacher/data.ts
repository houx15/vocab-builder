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
  /** True only after a fresh server response succeeded for the current mount/invalidation. */
  fresh: boolean
}

interface Entry {
  state: Query<unknown>
  fetcher: () => Promise<unknown>
  seq: number
  activeCount: number
  stale: boolean
}

const STATIC_PREFIXES = ['index', 'packs', 'pack:']
const isStaticKey = (key: string) => STATIC_PREFIXES.some((p) => key === p || key.startsWith(p))

const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

const IDLE: Query<never> = { data: null, error: null, errorStatus: null, loading: false, fresh: false }

let cacheEpoch = 0

function run(key: string, e: Entry) {
  const seq = ++e.seq
  const epoch = cacheEpoch
  e.stale = false
  e.state = { ...e.state, loading: true, fresh: false }
  emit()
  e.fetcher().then(
    (data) => {
      if (epoch !== cacheEpoch || cache.get(key) !== e || e.seq !== seq) return
      e.state = { data, error: null, errorStatus: null, loading: false, fresh: true }
      emit()
    },
    (err: unknown) => {
      if (epoch !== cacheEpoch || cache.get(key) !== e || e.seq !== seq) return
      const status = err instanceof ApiFailure ? err.status : null
      // Gate 4: 404 or 403 is a definite answer that the resource is gone or forbidden — clear old data immediately.
      // Only network errors (0) and 5xx keep stale data alongside the refresh warning.
      const keepStale = status !== 404 && status !== 403
      e.state = {
        data: keepStale ? e.state.data : null,
        error: errMessage(err),
        errorStatus: status,
        loading: false,
        fresh: false,
      }
      emit()
    },
  )
}

/**
 * Single invalidation rule after ANY successful teacher write:
 * every cached API entry becomes stale; mounted views refetch at once,
 * closed heavy detail/report entries are evicted, and all others refetch when opened.
 */
export function invalidateAll() {
  for (const [key, e] of cache) {
    if (isStaticKey(key)) continue
    if (e.activeCount > 0) {
      run(key, e)
    } else if (key.startsWith('task:') || key.startsWith('taskReport:') || key.startsWith('taskWords:')) {
      cache.delete(key)
    } else {
      e.stale = true
      e.state = { ...e.state, fresh: false }
    }
  }
}

/** Retry / refetch specific cached keys (used by explicit "重试" / "刷新名单" actions). */
export function invalidate(...prefixes: string[]) {
  if (prefixes.length === 0) {
    invalidateAll()
    return
  }
  for (const [key, e] of cache) {
    if (!prefixes.some((p) => key.startsWith(p))) continue
    if (e.activeCount > 0) {
      run(key, e)
    } else if (key.startsWith('task:') || key.startsWith('taskReport:') || key.startsWith('taskWords:')) {
      cache.delete(key)
    } else {
      e.stale = true
      e.state = { ...e.state, fresh: false }
    }
  }
}

/** Drop everything (logout / cross-tab account switch) and invalidate any in-flight responses. */
let generation = 0
export function clearTeacherCache() {
  cacheEpoch++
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
      e = { state: { ...IDLE, loading: true, fresh: false }, fetcher, seq: 0, activeCount: 0, stale: false }
      cache.set(key, e)
      e.activeCount++
      run(key, e)
    } else {
      e.fetcher = fetcher
      e.activeCount++
      // Opening any API view always asks the server again (old data stays visible meanwhile).
      const needsFetch = isStaticKey(key)
        ? e.stale || !!e.state.error || !e.state.data
        : true
      if (!e.state.loading && needsFetch) {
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
  return (snap as Query<T> | undefined) ?? { ...IDLE, loading: true, fresh: false }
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

export type TaskPeriodQuery = NonNullable<import('../gen/api').paths['/tasks']['get']['parameters']['query']>

export function useTasks(q: TaskPeriodQuery = {}) {
  return useQuery<TaskOverview>(`tasks:${JSON.stringify(q)}`, () => call(api.GET('/tasks', { params: { query: q } })))
}

export function useClassOverview(id?: string) {
  return useQuery(id ? `groups:overview:${id}` : null, () =>
    call(api.GET('/groups/{id}/overview', { params: { path: { id: id! } } })))
}

export function usePupilOverview(id?: string) {
  return useQuery(id ? `students:overview:${id}` : null, () =>
    call(api.GET('/students/{id}/overview', { params: { path: { id: id! } } })))
}

export function useCommonBooks(ids: string[]) {
  const studentIds = [...new Set(ids)].sort()
  return useQuery(studentIds.length ? `students:common:${studentIds.join(',')}` : null, () =>
    call(api.POST('/books/common', { body: { studentIds } })))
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
  invalidateAll()
  return r
}

export async function changeTask(id: string, body: TaskChange): Promise<LearningTask> {
  const r = await call(api.PATCH('/tasks/{id}', { params: { path: { id } }, body }))
  invalidateAll()
  return r
}

export async function addTaskRecipients(id: string, studentIds: string[], groupId?: string): Promise<LearningTask> {
  const r = await call(
    api.POST('/tasks/{id}/recipients', {
      params: { path: { id } },
      body: { studentIds, ...(groupId ? { groupId } : {}) },
    }),
  )
  invalidateAll()
  return r
}

export async function changeBookAccess(body: AccessChange): Promise<AccessMatrix> {
  const r = await call(api.POST('/book-access', { body }))
  if (!body.preview) {
    invalidateAll()
  }
  return r
}

export async function setStudentCheckin(studentId: string, day: string, checkedIn: boolean): Promise<void> {
  await call(api.PUT('/students/{studentId}/checkin', { params: { path: { studentId } }, body: { day, checkedIn } }))
  invalidateAll()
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

export function useRecordings(studentId: string | undefined, unitId: string | null = null) {
  return useQuery<RecordingList>(studentId ? `recordings:${studentId}:${unitId ?? 'all'}` : null, () =>
    call(api.GET('/students/{studentId}/recordings', { params: { path: { studentId: studentId! }, query: unitId ? { unitId } : {} } })),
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

/** Only load the pupil's authorised units when the recording list is expanded. */
export function useRecordingPacks(ids: string[] | null) {
  return useQuery<Pack[]>(ids ? `packs:${JSON.stringify(ids)}` : null,
    () => Promise.all((ids ?? []).map(id => loadPack(id))))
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

export async function grantBooks(studentIds: string[], bookIds: string[]): Promise<BookGrantResult> {
  const r = await call(api.POST('/students:grantBooks', { body: { studentIds, bookIds } }))
  invalidateAll()
  return r
}

export async function createBookTest(body: BookTestCreate): Promise<BookTestSummary> {
  const r = await call(api.POST('/book-tests', { body }))
  invalidateAll()
  return r
}

// ---------------------------------------------------------------- mutations
// Each throws ApiFailure (Chinese `.message`) on failure and invalidates all cached queries on success.

export async function createStudent(body: StudentCreate): Promise<StudentCreated> {
  const r = await call(api.POST('/students', { body }))
  rememberBatch(r.credentialBatchId)
  invalidateAll()
  return r
}

export async function importStudents(csv: string, confirm: boolean, opts: { bookIds?: string[]; currentBookId?: string; groupIds?: string[] } = {}): Promise<StudentImportResult> {
  const r = await call(api.POST('/students:import', { body: { csv, confirm, ...opts } }))
  if (r.committed) {
    if (r.credentialBatchId) rememberBatch(r.credentialBatchId)
    invalidateAll()
  }
  return r
}

export async function resetPassword(student: Student, password?: string): Promise<PasswordResetResult> {
  const r = await call(api.POST('/students/{studentId}/reset-password', { params: { path: { studentId: student.id } }, body: password ? { password } : {} }))
  rememberBatch(r.credentialBatchId)
  invalidateAll()
  return r
}

export async function updateStudent(student: Pick<Student, 'id'>, body: StudentUpdate): Promise<Student> {
  const r = await call(api.PATCH('/students/{studentId}', { params: { path: { studentId: student.id } }, body }))
  invalidateAll()
  return r
}

/** Sets the 当前册; students who don't have the book get it granted too (`granted`). */
export async function setStudentsBook(studentIds: string[], bookId: string): Promise<{ updated: number; granted: number }> {
  const r = await call(api.POST('/students:setBook', { body: { studentIds, bookId } }))
  invalidateAll()
  return r
}

/** erase: also delete all of the student's learning data and recordings, permanently (decisions.md #67). */
export async function deleteStudent(student: Student, erase = false): Promise<void> {
  await call(api.DELETE('/students/{studentId}', { params: { path: { studentId: student.id }, query: erase ? { erase: true } : {} } }))
  invalidateAll()
}

export async function createGroup(name: string): Promise<Group> {
  const r = await call(api.POST('/groups', { body: { name } }))
  invalidateAll()
  return r
}

export async function renameGroup(groupId: string, name: string): Promise<Group> {
  const r = await call(api.PATCH('/groups/{groupId}', { params: { path: { groupId } }, body: { name } }))
  invalidateAll()
  return r
}

export async function deleteGroup(groupId: string): Promise<void> {
  await call(api.DELETE('/groups/{groupId}', { params: { path: { groupId } } }))
  invalidateAll()
}

export async function updateGroupMembers(groupId: string, change: { add?: string[]; remove?: string[] }): Promise<Group> {
  const r = await call(api.POST('/groups/{groupId}/members', { params: { path: { groupId } }, body: change }))
  invalidateAll()
  return r
}

export async function createAssignment(body: AssignmentCreate): Promise<AssignmentCreateResult> {
  const r = await call(api.POST('/assignments', { body }))
  invalidateAll()
  return r
}

export async function deleteStudentAssignment(studentId: string, unitId: string): Promise<void> {
  await call(api.DELETE('/students/{studentId}/assignments/{unitId}', { params: { path: { studentId, unitId } } }))
  invalidateAll()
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

export type PersonalInput = import('../lib/api').Schemas['PersonalInput']
export type PersonalResult = import('../lib/api').Schemas['PersonalResult']

/** Omit the token for a preview. Submit that exact form with its token to publish. */
export async function personalDictation(body: PersonalInput): Promise<PersonalResult> {
  const result = await call(api.POST('/personal-dictation', { body }))
  if (result.taskId) invalidateAll()
  return result
}
