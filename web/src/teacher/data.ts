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
  AssignmentCreate,
  AssignmentList,
  ClassCreate,
  ClassDashboard,
  ClassDetail,
  ClassList,
  ClassSummary,
  CredentialSheet,
  PasswordResetResult,
  RecordingList,
  Student,
  StudentCreate,
  StudentCreated,
  StudentImportResult,
  StudentProgressDetail,
} from './types'

/** Absolute path where TeacherApp is mounted (e.g. "/teacher"), so pages can build links. */
export const TeacherBaseContext = createContext('/teacher')
export const useTeacherBase = () => useContext(TeacherBaseContext)

/** Textbooks a class can use. There is no list endpoint; the server validates the id. */
export const TEXTBOOKS = [{ id: 'tb1', name: '示例教材' }]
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
      // Keep stale data so open dialogs/pages survive a failed refresh.
      e.state = { data: e.state.data, error: errMessage(err), errorStatus: err instanceof ApiFailure ? err.status : null, loading: false }
      emit()
    },
  )
}

/** Refetch every cached query whose key starts with one of `prefixes`. */
export function invalidate(...prefixes: string[]) {
  for (const [key, e] of cache) if (prefixes.some((p) => key.startsWith(p))) run(key, e)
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
      e = { state: { ...IDLE, loading: true }, fetcher, seq: 0 }
      cache.set(key, e)
      run(key, e)
    } else {
      // Stale-while-revalidate: show cached data immediately, refresh in the background.
      e.fetcher = fetcher
      if (!e.state.loading) run(key, e)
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

export function useClassList() {
  return useQuery<ClassList>('classes', () => call(api.GET('/classes')))
}

export function useClassDetail(classId: string | undefined) {
  return useQuery<ClassDetail>(classId ? `class:${classId}` : null, () => call(api.GET('/classes/{classId}', { params: { path: { classId: classId! } } })))
}

export function useAssignments(classId: string) {
  return useQuery<AssignmentList>(`assignments:${classId}`, () => call(api.GET('/classes/{classId}/assignments', { params: { path: { classId } } })))
}

export function useDashboard(classId: string, unitId: string | null) {
  return useQuery<ClassDashboard>(unitId ? `dashboard:${classId}:${unitId}` : null, () =>
    call(api.GET('/classes/{classId}/dashboard', { params: { path: { classId }, query: { unitId: unitId! } } })),
  )
}

function getSheet(classId: string, batchId?: string): Promise<CredentialSheet> {
  // JSON (default Accept); the spec also allows text/csv, hence the union in the generated type.
  return call(api.GET('/classes/{classId}/students:credentials', { params: { path: { classId }, query: batchId ? { batchId } : {} } })) as Promise<CredentialSheet>
}

/** One credential batch. `errorStatus` 410 = expired, 404 = unknown batch. */
export function useCredentialSheet(classId: string, batchId: string | undefined) {
  return useQuery<CredentialSheet>(`sheet:${classId}:${batchId ?? 'latest'}`, () => getSheet(classId, batchId))
}

// Batches created in this browser session, per class. We don't probe the server for "latest"
// on every page view because "no batch" is a 404 (noisy in the console).
const knownBatch = new Map<string, string>()
function rememberBatch(classId: string, batchId: string) {
  knownBatch.set(classId, batchId)
  emit()
}

/** The class's most recent credential batch created in this session (null if none / expired). */
export function useLatestBatch(classId: string) {
  const batchId = useSyncExternalStore(subscribe, () => knownBatch.get(classId))
  return useQuery<CredentialSheet | null>(batchId ? `latestBatch:${classId}:${batchId}` : null, () =>
    getSheet(classId, batchId).catch((e: unknown) => {
      if (e instanceof ApiFailure && (e.status === 404 || e.status === 410)) return null
      throw e
    }),
  )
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

/** Unit catalog of the class's textbook (teachers must pass a classId). */
export function useContentIndex(classId: string | undefined) {
  return useQuery<ContentIndex>(classId ? `index:${classId}` : null, () => loadIndex(classId))
}

export function usePack(unitId: string | null) {
  return useQuery<Pack>(unitId ? `pack:${unitId}` : null, () => loadPack(unitId!))
}

/** Packs of every unit in the class's textbook (student detail lists all of them). */
export function useAllPacks(classId: string | undefined) {
  return useQuery<Pack[]>(classId ? `packs:${classId}` : null, () => loadIndex(classId).then((idx) => Promise.all(idx.units.map((u) => loadPack(u.unit.id)))))
}

// ---------------------------------------------------------------- mutations
// Each throws ApiFailure (Chinese `.message`) on failure and refreshes affected queries on success.

const classKeys = (classId: string) => [`class:${classId}`, `assignments:${classId}`, `dashboard:${classId}:`, 'classes']

export async function createClass(body: ClassCreate): Promise<ClassSummary> {
  const r = await call(api.POST('/classes', { body }))
  invalidate('classes')
  return r
}

export async function createStudent(classId: string, body: StudentCreate): Promise<StudentCreated> {
  const r = await call(api.POST('/classes/{classId}/students', { params: { path: { classId } }, body }))
  rememberBatch(classId, r.credentialBatchId)
  invalidate(...classKeys(classId))
  return r
}

export async function importStudents(classId: string, csv: string, confirm: boolean): Promise<StudentImportResult> {
  const r = await call(api.POST('/classes/{classId}/students:import', { params: { path: { classId } }, body: { csv, confirm } }))
  if (r.committed) {
    if (r.credentialBatchId) rememberBatch(classId, r.credentialBatchId)
    invalidate(...classKeys(classId))
  }
  return r
}

export async function resetPassword(student: Student, password?: string): Promise<PasswordResetResult> {
  const r = await call(api.POST('/students/{studentId}/reset-password', { params: { path: { studentId: student.id } }, body: password ? { password } : {} }))
  rememberBatch(student.classId, r.credentialBatchId)
  return r
}

export async function updateStudent(student: Student, displayName: string): Promise<Student> {
  const r = await call(api.PATCH('/students/{studentId}', { params: { path: { studentId: student.id } }, body: { displayName } }))
  invalidate(...classKeys(student.classId), `progress:${student.id}`)
  return r
}

export async function deleteStudent(student: Student): Promise<void> {
  await call(api.DELETE('/students/{studentId}', { params: { path: { studentId: student.id } } }))
  invalidate(...classKeys(student.classId))
}

export async function createAssignment(classId: string, body: AssignmentCreate) {
  const r = await call(api.POST('/classes/{classId}/assignments', { params: { path: { classId } }, body }))
  invalidate(`assignments:${classId}`, `dashboard:${classId}:`)
  return r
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
