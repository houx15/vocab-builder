/**
 * Phase A mock backend for the teacher side.
 *
 * - Mutable data (classes, students, assignments, credential batches) lives in a zustand store so
 *   add / import / delete visibly work during the session (in memory, resets on reload).
 * - Learning data (word states, progress, attempts, recordings) is derived deterministically from
 *   (studentId, unitId) with a seeded RNG, so the grid looks realistic and stable across renders.
 * - Every exported builder returns the exact response shape of the matching endpoint in
 *   api/openapi.yaml (see web/src/teacher/types.ts), so pages can switch to the real client in Phase B.
 */
import { create } from 'zustand'
import { assetUrl, type Pack } from '../lib/content'
import { hashString, mulberry32, uuid } from '../lib/rng'
import type {
  ApiError,
  Assignment,
  AssignmentCompletion,
  AssignmentCreate,
  AssignmentList,
  AttemptRecord,
  ClassCreate,
  ClassDashboard,
  ClassDetail,
  ClassList,
  ClassSummary,
  Credential,
  CredentialSheet,
  CurrentUser,
  ImportRow,
  ImportRowError,
  PasswordResetRequest,
  PasswordResetResult,
  Recording,
  RecordingList,
  ReviewDay,
  SessionInfo,
  Student,
  StudentAssignmentStatus,
  StudentCreate,
  StudentCreated,
  StudentImportRequest,
  StudentImportResult,
  StudentProgressDetail,
  UnitProgress,
  WordGrid,
  WordState,
  WordStatus,
  WordStatusCounts,
} from '../teacher/types'

const NOW = Date.now()
const MIN = 60_000
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()

/** Server config defaults mirrored for the prototype (server/.env.example). */
export const CREDENTIAL_BATCH_TTL_MINUTES = 60
export const TEACHER_PASSWORD_MIN_LENGTH = 10

// ---------------------------------------------------------------- generators

/** Spec 8.2: no 0/O, 1/I/L. Matches ClassSummary.classCode pattern ^[2-9A-HJKMNP-Z]{6}$. */
export const CLASS_CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
/** Readable student-password charset: lowercase + digits without l/i/o/0/1. */
export const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'

function randomFrom(chars: string, len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  let out = ''
  for (const b of bytes) out += chars[b % chars.length]
  return out
}

export function generateClassCode(taken: ReadonlySet<string> = new Set()): string {
  for (;;) {
    const code = randomFrom(CLASS_CODE_CHARS, 6)
    if (!taken.has(code)) return code
  }
}

/** 4–6 readable characters (spec 8.2). */
export function generateStudentPassword(): string {
  const len = 4 + (crypto.getRandomValues(new Uint8Array(1))[0] % 3)
  return randomFrom(PASSWORD_CHARS, len)
}

export const STUDENT_NUMBER_RE = /^[A-Za-z0-9_-]{1,32}$/

// ---------------------------------------------------------------- seed

/** Deterministic uuid-shaped id from a seed string. */
function hid(seed: string): string {
  const h = (x: string) => hashString(x).toString(16).padStart(8, '0')
  const x = h(seed) + h(seed + '#1') + h(seed + '#2') + h(seed + '#3')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`
}

const fid = (kind: number, n: number) => `00000000-0000-4000-8${kind}00-${String(n).padStart(12, '0')}`

export const MOCK_TEACHER: CurrentUser = {
  id: fid(0, 1),
  userType: 'teacher',
  displayName: '李老师',
  username: 'li.laoshi',
}

export function mockLogin(username: string): SessionInfo {
  return {
    user: { ...MOCK_TEACHER, username: username.trim() || MOCK_TEACHER.username },
    csrfToken: uuid(),
    expiresAt: iso(Date.now() + 12 * 60 * MIN),
  }
}

export const MOCK_TEXTBOOKS = [{ id: 'tb1', name: '示例教材' }]

interface ClassRec {
  id: string
  name: string
  classCode: string
  textbookId: string
  createdAt: string
}

interface AssignmentRec {
  id: string
  classId: string
  unitId: string
  unitTitle?: string
  dueAt?: string | null
  createdAt: string
}

const C1 = fid(1, 1)
const C2 = fid(1, 2)

const SEED_CLASSES: ClassRec[] = [
  { id: C1, name: '三年级（2）班', classCode: 'K7MP3Q', textbookId: 'tb1', createdAt: iso(NOW - 40 * DAY) },
  { id: C2, name: '三年级（3）班', classCode: 'H8RT2W', textbookId: 'tb1', createdAt: iso(NOW - 38 * DAY) },
]

/** How far / how well each seeded student has learned (drives all derived data). */
interface Profile {
  reach: number // fraction of words touched
  skill: number // probability a touched word is mastered
  completed: boolean // unit (incl. texts) completed
  startDaysAgo: number
  graduates?: boolean // studied long enough for some words to graduate
}

const SEED_STUDENTS: Array<[string, string, string, Profile]> = [
  // classId, studentNumber, displayName, profile
  [C1, '20260201', '王小明', { reach: 1, skill: 0.9, completed: true, startDaysAgo: 11 }],
  [C1, '20260202', '李悦然', { reach: 1, skill: 0.78, completed: true, startDaysAgo: 12 }],
  [C1, '20260203', '张子涵', { reach: 0.82, skill: 0.62, completed: false, startDaysAgo: 9 }],
  [C1, '20260204', '陈浩宇', { reach: 0.55, skill: 0.5, completed: false, startDaysAgo: 6 }],
  [C1, '20260205', '刘思琪', { reach: 1, skill: 0.96, completed: true, startDaysAgo: 68, graduates: true }],
  [C1, '20260206', '杨一诺', { reach: 0.3, skill: 0.45, completed: false, startDaysAgo: 3 }],
  [C1, '20260207', '赵俊熙', { reach: 0, skill: 0, completed: false, startDaysAgo: 0 }],
  [C1, '20260208', '周雨桐', { reach: 1, skill: 0.55, completed: false, startDaysAgo: 12 }],
  [C2, '20260301', '孙嘉怡', { reach: 1, skill: 0.85, completed: true, startDaysAgo: 5 }],
  [C2, '20260302', '吴天佑', { reach: 0.64, skill: 0.6, completed: false, startDaysAgo: 4 }],
  [C2, '20260303', '郑可馨', { reach: 0.18, skill: 0.5, completed: false, startDaysAgo: 2 }],
  [C2, '20260304', '黄博文', { reach: 0, skill: 0, completed: false, startDaysAgo: 0 }],
]

const PROFILES = new Map<string, Profile>()
const NO_PROFILE: Profile = { reach: 0, skill: 0, completed: false, startDaysAgo: 0 }

const seedStudents: Student[] = SEED_STUDENTS.map(([classId, studentNumber, displayName, profile], i) => {
  const id = fid(2, i + 1)
  PROFILES.set(id, profile)
  const active = profile.reach > 0
  return {
    id,
    classId,
    studentNumber,
    displayName,
    createdAt: iso(NOW - 37 * DAY),
    lastActiveAt: active ? iso(NOW - (hashString(id) % 3) * DAY - (hashString(id) % 300) * MIN) : null,
  }
})

const SEED_UNIT = 'tb1-g3a-u1'
const SEED_UNIT_TITLE = 'Unit 1 On the Farm'
const seedAssignments: AssignmentRec[] = [
  { id: fid(3, 1), classId: C1, unitId: SEED_UNIT, unitTitle: SEED_UNIT_TITLE, dueAt: iso(endOfDay(NOW + 2 * DAY)), createdAt: iso(NOW - 12 * DAY) },
  { id: fid(3, 2), classId: C2, unitId: SEED_UNIT, unitTitle: SEED_UNIT_TITLE, dueAt: null, createdAt: iso(NOW - 5 * DAY) },
]

function endOfDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(23, 59, 0, 0)
  return d.getTime()
}

/** Move a timestamp to a plausible after-school time (16:00–19:59) on the same day, never in the future. */
function afterSchool(ms: number, seed: string): number {
  const h = hashString(seed)
  const d = new Date(ms)
  d.setHours(16 + (h % 4), (h >>> 3) % 60, 0, 0)
  let t = d.getTime()
  while (t > Date.now()) t -= DAY
  return t
}

const profileOf = (studentId: string) => PROFILES.get(studentId) ?? NO_PROFILE

// ---------------------------------------------------------------- store

export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError }

export interface TeacherMockState {
  classes: ClassRec[]
  students: Student[]
  assignments: AssignmentRec[]
  batches: CredentialSheet[]
  /** POST /classes */
  createClass: (body: ClassCreate) => ClassSummary
  /** POST /classes/{classId}/students */
  createStudent: (classId: string, body: StudentCreate) => Result<StudentCreated>
  /** POST /classes/{classId}/students:import */
  importStudents: (classId: string, body: StudentImportRequest) => StudentImportResult
  /** PATCH /students/{studentId} */
  updateStudent: (studentId: string, displayName: string) => Result<Student>
  /** POST /students/{studentId}/reset-password */
  resetPassword: (studentId: string, body: PasswordResetRequest) => Result<PasswordResetResult>
  /** DELETE /students/{studentId} */
  deleteStudent: (studentId: string) => void
  /** POST /classes/{classId}/assignments */
  createAssignment: (classId: string, body: AssignmentCreate, unitTitle?: string) => AssignmentRec
}

export const useTeacherMock = create<TeacherMockState>()((set, get) => {
  const className = (classId: string) => get().classes.find((c) => c.id === classId)?.name ?? ''

  const addBatch = (classId: string, items: Credential[]): string => {
    const now = Date.now()
    const batch: CredentialSheet = {
      batchId: uuid(),
      classId,
      className: className(classId),
      createdAt: iso(now),
      expiresAt: iso(now + CREDENTIAL_BATCH_TTL_MINUTES * MIN),
      items,
    }
    set((s) => ({ batches: [...s.batches, batch] }))
    return batch.batchId
  }

  const newStudent = (classId: string, studentNumber: string, displayName: string): Student => ({
    id: uuid(),
    classId,
    studentNumber,
    displayName,
    createdAt: iso(Date.now()),
    lastActiveAt: null,
  })

  return {
    classes: SEED_CLASSES,
    students: seedStudents,
    assignments: seedAssignments,
    batches: [],

    createClass: (body) => {
      const rec: ClassRec = {
        id: uuid(),
        name: body.name.trim(),
        textbookId: body.textbookId,
        classCode: generateClassCode(new Set(get().classes.map((c) => c.classCode))),
        createdAt: iso(Date.now()),
      }
      set((s) => ({ classes: [...s.classes, rec] }))
      return { ...rec, studentCount: 0 }
    },

    createStudent: (classId, body) => {
      const sn = body.studentNumber.trim()
      const name = body.displayName.trim()
      if (!STUDENT_NUMBER_RE.test(sn)) return { ok: false, error: { code: 'validation_failed', message: '学号只能包含字母、数字、- 和 _，最长 32 位' } }
      if (!name) return { ok: false, error: { code: 'validation_failed', message: '请填写显示名' } }
      if (body.password !== undefined && (body.password.length < 4 || body.password.length > 64))
        return { ok: false, error: { code: 'validation_failed', message: '密码长度需要在 4–64 位之间' } }
      const taken = takenMessage(get(), sn)
      if (taken) return { ok: false, error: { code: 'student_number_taken', message: taken } }
      const student = newStudent(classId, sn, name)
      const credential: Credential = {
        studentId: student.id,
        studentNumber: sn,
        displayName: name,
        password: body.password ?? generateStudentPassword(),
        generated: body.password === undefined,
      }
      set((s) => ({ students: [...s.students, student] }))
      return { ok: true, data: { student, credential, credentialBatchId: addBatch(classId, [credential]) } }
    },

    importStudents: (classId, body) => {
      const { rows, parsed } = validateCsv(get(), body.csv)
      const validRows = rows.filter((r) => r.status === 'valid').length
      const invalidRows = rows.filter((r) => r.status === 'invalid').length
      const summary = { totalRows: validRows + invalidRows, validRows, invalidRows }
      if (!body.confirm || invalidRows > 0 || validRows === 0) return { committed: false, rows, summary }
      const created: Student[] = []
      const credentials: Credential[] = []
      for (const p of parsed) {
        const st = newStudent(classId, p.studentNumber, p.displayName)
        created.push(st)
        credentials.push({
          studentId: st.id,
          studentNumber: st.studentNumber,
          displayName: st.displayName,
          password: p.password || generateStudentPassword(),
          generated: !p.password,
        })
      }
      set((s) => ({ students: [...s.students, ...created] }))
      return { committed: true, rows, summary, created, credentials, credentialBatchId: addBatch(classId, credentials) }
    },

    updateStudent: (studentId, displayName) => {
      const name = displayName.trim()
      if (!name || name.length > 64) return { ok: false, error: { code: 'validation_failed', message: '显示名需要 1–64 个字符' } }
      const st = get().students.find((s) => s.id === studentId)
      if (!st) return { ok: false, error: { code: 'not_found', message: '学生不存在' } }
      const next = { ...st, displayName: name }
      set((s) => ({ students: s.students.map((x) => (x.id === studentId ? next : x)) }))
      return { ok: true, data: next }
    },

    resetPassword: (studentId, body) => {
      const st = get().students.find((s) => s.id === studentId)
      if (!st) return { ok: false, error: { code: 'not_found', message: '学生不存在' } }
      if (body.password !== undefined && (body.password.length < 4 || body.password.length > 64))
        return { ok: false, error: { code: 'validation_failed', message: '密码长度需要在 4–64 位之间' } }
      const credential: Credential = {
        studentId,
        studentNumber: st.studentNumber,
        displayName: st.displayName,
        password: body.password ?? generateStudentPassword(),
        generated: body.password === undefined,
      }
      return { ok: true, data: { credential, credentialBatchId: addBatch(st.classId, [credential]) } }
    },

    deleteStudent: (studentId) => set((s) => ({ students: s.students.filter((x) => x.id !== studentId) })),

    createAssignment: (classId, body, unitTitle) => {
      const rec: AssignmentRec = { id: uuid(), classId, unitId: body.unitId, unitTitle, dueAt: body.dueAt ?? null, createdAt: iso(Date.now()) }
      set((s) => ({ assignments: [...s.assignments, rec] }))
      return rec
    },
  }
})

type DataSlice = Pick<TeacherMockState, 'classes' | 'students' | 'assignments' | 'batches'>

function takenMessage(s: DataSlice, studentNumber: string): string | null {
  const other = s.students.find((x) => x.studentNumber === studentNumber)
  if (!other) return null
  const cls = s.classes.find((c) => c.id === other.classId)?.name ?? '其他班级'
  return `学号 ${studentNumber} 已被「${cls}」的 ${other.displayName} 使用`
}

// ---------------------------------------------------------------- CSV

/** Minimal CSV line splitter: quotes with "" escapes, full-width comma tolerated. No multi-line cells. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',' || ch === '，') {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((c) => c.trim())
}

export function csvLines(csv: string): string[] {
  return csv.replace(/^﻿/, '').split(/\r\n|\n|\r/)
}

const HEADER_CELLS = new Set(['student_number', 'studentnumber', '学号'])

interface ParsedRow {
  studentNumber: string
  displayName: string
  password: string
}

function validateCsv(s: DataSlice, csv: string): { rows: ImportRow[]; parsed: ParsedRow[] } {
  const lines = csvLines(csv)
  // Drop trailing empty lines so a final newline doesn't show up as a row.
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  const rows: ImportRow[] = []
  const parsed: ParsedRow[] = []
  const firstSeen = new Map<string, number>()
  lines.forEach((line, i) => {
    const rowNumber = i + 1
    if (line.trim() === '') return rows.push({ rowNumber, status: 'blank', errors: [] })
    const cells = splitCsvLine(line)
    if (i === 0 && HEADER_CELLS.has(cells[0].toLowerCase())) return rows.push({ rowNumber, status: 'skipped_header', errors: [] })
    const [sn = '', name = '', pw = ''] = cells
    const errors: ImportRowError[] = []
    if (cells.length < 2 || cells.length > 3) errors.push({ code: 'wrong_column_count', field: 'row', message: `应为 2–3 列，实际 ${cells.length} 列` })
    if (!sn) errors.push({ code: 'missing_student_number', field: 'student_number', message: '缺少学号' })
    else if (!STUDENT_NUMBER_RE.test(sn)) errors.push({ code: 'invalid_student_number', field: 'student_number', message: '学号格式不正确（字母、数字、- 和 _，最长 32 位）' })
    else {
      const prev = firstSeen.get(sn)
      if (prev !== undefined) errors.push({ code: 'duplicate_in_file', field: 'student_number', message: `与第 ${prev} 行学号重复` })
      else firstSeen.set(sn, rowNumber)
      const taken = takenMessage(s, sn)
      if (taken) errors.push({ code: 'student_number_taken', field: 'student_number', message: taken })
    }
    if (!name) errors.push({ code: 'missing_display_name', field: 'display_name', message: '缺少显示名' })
    else if (name.length > 64) errors.push({ code: 'display_name_too_long', field: 'display_name', message: '显示名超过 64 个字符' })
    if (pw && (pw.length < 4 || pw.length > 64)) errors.push({ code: 'invalid_password', field: 'password', message: '密码需要 4–64 位（可留空自动生成）' })
    rows.push({ rowNumber, status: errors.length ? 'invalid' : 'valid', studentNumber: sn, displayName: name, passwordProvided: !!pw, errors })
    if (!errors.length) parsed.push({ studentNumber: sn, displayName: name, password: pw })
  })
  return { rows, parsed }
}

// ---------------------------------------------------------------- read endpoints (pure, over a store snapshot)

function summary(s: DataSlice, c: ClassRec): ClassSummary {
  return { ...c, studentCount: s.students.filter((x) => x.classId === c.id).length }
}

/** GET /classes */
export function getClassList(s: DataSlice): ClassList {
  return { items: s.classes.map((c) => summary(s, c)) }
}

/** GET /classes/{classId} */
export function getClassDetail(s: DataSlice, classId: string): ClassDetail | null {
  const c = s.classes.find((x) => x.id === classId)
  if (!c) return null
  return {
    class: summary(s, c),
    students: s.students.filter((x) => x.classId === classId).sort((a, b) => a.studentNumber.localeCompare(b.studentNumber)),
  }
}

/** GET /classes/{classId}/students:credentials?batchId= — null = 404, 'gone' = 410. */
export function getCredentialSheet(s: DataSlice, classId: string, batchId?: string): CredentialSheet | 'gone' | null {
  const list = s.batches.filter((b) => b.classId === classId)
  const batch = batchId ? list.find((b) => b.batchId === batchId) : list.filter((b) => Date.parse(b.expiresAt) > Date.now()).at(-1)
  if (!batch) return null
  if (Date.parse(batch.expiresAt) <= Date.now()) return 'gone'
  return batch
}

/** Most recent non-expired batch per class (for the "打印账号信息表" shortcut). */
export function latestBatch(s: DataSlice, classId: string): CredentialSheet | null {
  const r = getCredentialSheet(s, classId)
  return r && r !== 'gone' ? r : null
}

function assignmentCounts(s: DataSlice, a: AssignmentRec) {
  const students = s.students.filter((x) => x.classId === a.classId)
  const counts = { total: students.length, notStarted: 0, inProgress: 0, completed: 0 }
  for (const st of students) {
    const status = unitStatus(st.id)
    if (status === 'completed') counts.completed++
    else if (status === 'in_progress') counts.inProgress++
    else counts.notStarted++
  }
  return counts
}

function toAssignment(s: DataSlice, a: AssignmentRec): Assignment {
  return { ...a, counts: assignmentCounts(s, a) }
}

/** GET /classes/{classId}/assignments (newest first) */
export function getAssignmentList(s: DataSlice, classId: string): AssignmentList {
  return {
    items: s.assignments
      .filter((a) => a.classId === classId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((a) => toAssignment(s, a)),
  }
}

/** GET /classes/{classId}/dashboard?unitId= — `pack` must be the pack of `unitId` when given. */
export function getClassDashboard(s: DataSlice, classId: string, unitId: string | null, pack: Pack | null): ClassDashboard {
  const students = s.students.filter((x) => x.classId === classId).sort((a, b) => a.studentNumber.localeCompare(b.studentNumber))
  const wordIds = pack ? pack.words.map((w) => w.id) : null
  const assignments: AssignmentCompletion[] = s.assignments
    .filter((a) => a.classId === classId && (!unitId || a.unitId === unitId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((a) => ({
      assignment: toAssignment(s, a),
      students: students.map((st): StudentAssignmentStatus => {
        const p = unitProgress(st.id, a.unitId, a.unitTitle, wordIds)
        return {
          studentId: st.id,
          studentNumber: st.studentNumber,
          displayName: st.displayName,
          status: p.status,
          startedAt: p.startedAt,
          completedAt: p.completedAt,
          timeSpentMs: p.timeSpentMs,
        }
      }),
    }))
  return {
    classId,
    unitId,
    generatedAt: iso(Date.now()),
    assignments,
    wordGrid: unitId && pack ? buildWordGrid(students, unitId, pack) : undefined,
  }
}

const isMastered = (st: WordStatus) => st === 'mastered' || st === 'graduated'

function buildWordGrid(students: Student[], unitId: string, pack: Pack): WordGrid {
  const wordIds = pack.words.map((w) => w.id)
  const rows = students.map((st) => {
    const byWord = new Map(wordStates(st.id, unitId, wordIds).map((w) => [w.wordId, w.status]))
    const cells = wordIds.map((id) => byWord.get(id) ?? 'not_started')
    const masteredCount = cells.filter(isMastered).length
    return {
      studentId: st.id,
      studentNumber: st.studentNumber,
      displayName: st.displayName,
      cells,
      masteredCount,
      masteryRatio: cells.length ? masteredCount / cells.length : 0,
    }
  })
  const words = pack.words.map((w, j) => {
    const masteredCount = rows.filter((r) => isMastered(r.cells[j])).length
    return { wordId: w.id, text: w.text, zh: w.zh, masteredCount, masteryRatio: rows.length ? masteredCount / rows.length : 0 }
  })
  const total = rows.length * wordIds.length
  const mastered = rows.reduce((n, r) => n + r.masteredCount, 0)
  return { unitId, words, rows, classMasteryRatio: total ? mastered / total : 0 }
}

/**
 * Per-cell detail for the grid tooltip (status + next review). NOT part of the WordGrid schema —
 * in Phase B this either needs `nextReviewAt` added to the grid cells, or a per-student fetch.
 */
export function getWordStateMatrix(studentIds: readonly string[], pack: Pack): Map<string, Map<string, WordState>> {
  const wordIds = pack.words.map((w) => w.id)
  return new Map(studentIds.map((id) => [id, new Map(wordStates(id, pack.unit.id, wordIds).map((w) => [w.wordId, w]))]))
}

/** GET /students/{studentId}/progress — `packs` are the packs of units the student touched. */
export function getStudentProgress(s: DataSlice, studentId: string, packs: readonly Pack[], recentAttemptsLimit = 50): StudentProgressDetail | null {
  const student = s.students.find((x) => x.id === studentId)
  if (!student) return null
  const units = packs.map((p) => unitProgress(studentId, p.unit.id, p.unit.title, p.words.map((w) => w.id)))
  const states = packs.flatMap((p) => wordStates(studentId, p.unit.id, p.words.map((w) => w.id)))
  return {
    student,
    totalTimeSpentMs: units.reduce((n, u) => n + u.timeSpentMs, 0),
    units: units.filter((u) => u.status !== 'not_started'),
    wordStates: states,
    recentAttempts: packs
      .flatMap((p) => attempts(studentId, p))
      .sort((a, b) => b.clientTs.localeCompare(a.clientTs))
      .slice(0, recentAttemptsLimit),
    reviewHistory: reviewHistory(studentId),
  }
}

/** GET /students/{studentId}/recordings?unitId= */
export function getStudentRecordings(studentId: string, pack: Pack): RecordingList {
  const p = profileOf(studentId)
  if (p.reach < 0.8 && !p.completed) return { items: [] }
  const rand = mulberry32(hashString(`${studentId}|${pack.unit.id}|rec`))
  const start = NOW - p.startDaysAgo * DAY
  const items: Recording[] = []
  pack.texts.forEach((t, ti) => {
    const day = afterSchool(start + Math.min(p.startDaysAgo - 0.5, 4 + ti * 2) * DAY, `${studentId}|${t.id}`)
    t.sentences.forEach((sen, si) => {
      const push = (activity: Recording['activity'], offsetMin: number) => {
        const ts = day + (si * 2 + offsetMin) * MIN
        items.push({
          id: hid(`${studentId}|${sen.id}|${activity}`),
          unitId: pack.unit.id,
          textId: t.id,
          sentenceId: sen.id,
          activity,
          durationMs: 1400 + Math.floor(rand() * 2600),
          clientTs: iso(ts),
          serverTs: iso(ts + 2000),
          // Prototype stand-in: the textbook audio of the sentence, NOT the student's recording.
          playUrl: assetUrl(sen.audio),
          playUrlExpiresAt: iso(Date.now() + 15 * MIN),
        })
      }
      if (rand() < (p.completed ? 0.95 : 0.6)) push('T3_readalong', 0)
      if (t.kind === 'dialogue' && p.completed && rand() < 0.6) push('T4_roleplay', 20)
    })
  })
  return { items }
}

// ---------------------------------------------------------------- derived learning data

const stateCache = new Map<string, WordState[]>()

/** Word states of one student in one unit (only words with records — not_started words are omitted). */
function wordStates(studentId: string, unitId: string, wordIds: readonly string[]): WordState[] {
  const key = `${studentId}|${unitId}|${wordIds.length}`
  const hit = stateCache.get(key)
  if (hit) return hit
  const p = profileOf(studentId)
  const rand = mulberry32(hashString(`${studentId}|${unitId}`))
  const n = Math.round(p.reach * wordIds.length)
  const start = NOW - p.startDaysAgo * DAY
  const learnSpan = Math.min(p.startDaysAgo * 0.6, 6) * DAY
  const out = wordIds.slice(0, n).map((wordId, i): WordState => {
    const learnedAt = start + (n > 1 ? (i / (n - 1)) * learnSpan : 0) + 20 * MIN
    const r = rand()
    const g = rand()
    const d = rand()
    const d2 = rand()
    const k = rand()
    let status: WordStatus = r < p.skill ? 'mastered' : 'learning'
    if (status === 'mastered' && p.graduates && g < 0.55) status = 'graduated'
    let needsRelearn = false
    if (status === 'mastered' && d < 0.32 * (1 - p.skill) + 0.04) {
      status = 'dormant'
      needsRelearn = d2 < 0.5
    }
    const base = { wordId, unitId, status, needsRelearn, lapseCount: 0, updatedAt: iso(learnedAt) }
    switch (status) {
      case 'learning': {
        const inSchedule = i < n - 1 && k < 0.6
        return { ...base, hasMasteredOnce: false, reviewStage: inSchedule ? 0 : null, nextReviewAt: inSchedule ? iso(NOW + DAY) : null }
      }
      case 'mastered': {
        const last = Math.max(learnedAt, NOW - Math.floor(k * 3) * DAY)
        return {
          ...base,
          hasMasteredOnce: true,
          reviewStage: 1 + Math.floor(k * 3),
          firstMasteredAt: iso(learnedAt),
          lastCorrectAt: iso(last),
          nextReviewAt: iso(NOW + (1 + Math.floor(k * 9)) * DAY),
          updatedAt: iso(last),
        }
      }
      case 'graduated': {
        const at = NOW - (1 + Math.floor(k * 6)) * DAY
        return { ...base, hasMasteredOnce: true, reviewStage: 5, firstMasteredAt: iso(learnedAt), lastCorrectAt: iso(at), graduatedAt: iso(at), nextReviewAt: null, updatedAt: iso(at) }
      }
      case 'dormant': {
        const due = needsRelearn ? NOW - DAY : NOW - (2 + Math.floor(k * 4)) * DAY
        return { ...base, hasMasteredOnce: true, reviewStage: 1, firstMasteredAt: iso(learnedAt), lastCorrectAt: iso(learnedAt), nextReviewAt: iso(due), lapseCount: needsRelearn ? 1 : 0, updatedAt: iso(due) }
      }
      default:
        return { ...base, hasMasteredOnce: false }
    }
  })
  stateCache.set(key, out)
  return out
}

/** Prototype: one profile per student, applied to every unit. */
function unitStatus(studentId: string): UnitProgress['status'] {
  const p = profileOf(studentId)
  if (p.reach === 0) return 'not_started'
  return p.completed ? 'completed' : 'in_progress'
}

function unitProgress(studentId: string, unitId: string, unitTitle: string | undefined, wordIds: readonly string[] | null): UnitProgress {
  const p = profileOf(studentId)
  const status = unitStatus(studentId)
  if (status === 'not_started') return { unitId, unitTitle, status, startedAt: null, completedAt: null, timeSpentMs: 0, wordCounts: wordIds ? counts([], wordIds.length) : undefined }
  const rand = mulberry32(hashString(`${studentId}|${unitId}|time`))
  const total = wordIds?.length ?? 11
  const touched = Math.round(p.reach * total)
  const minutes = touched * (3.2 + rand() * 2.2) + (p.completed ? 14 + rand() * 8 : 0) + (p.graduates ? 25 : 0)
  const startedAt = NOW - p.startDaysAgo * DAY
  return {
    unitId,
    unitTitle,
    status,
    startedAt: iso(afterSchool(startedAt, `${studentId}|start`)),
    completedAt: p.completed ? iso(afterSchool(startedAt + Math.min(p.startDaysAgo - 1, 6 + rand() * 2) * DAY, `${studentId}|done`)) : null,
    timeSpentMs: Math.round(minutes * MIN),
    wordCounts: wordIds ? counts(wordStates(studentId, unitId, wordIds), wordIds.length) : undefined,
  }
}

function counts(states: WordState[], total: number): WordStatusCounts {
  const c: WordStatusCounts = { total, notStarted: 0, learning: 0, mastered: 0, dormant: 0, graduated: 0 }
  for (const s of states) {
    if (s.status === 'learning') c.learning++
    else if (s.status === 'mastered') c.mastered++
    else if (s.status === 'dormant') c.dormant++
    else if (s.status === 'graduated') c.graduated++
  }
  c.notStarted = total - c.learning - c.mastered - c.dormant - c.graduated
  return c
}

function attempts(studentId: string, pack: Pack): AttemptRecord[] {
  const states = wordStates(studentId, pack.unit.id, pack.words.map((w) => w.id))
  const rand = mulberry32(hashString(`${studentId}|${pack.unit.id}|att`))
  const out: AttemptRecord[] = []
  let seq = 0
  const add = (a: Omit<AttemptRecord, 'id' | 'serverTs' | 'unitId'>) => {
    seq++
    out.push({ ...a, id: hid(`${studentId}|${pack.unit.id}|${seq}`), unitId: pack.unit.id, serverTs: a.clientTs })
  }
  for (const s of states) {
    const word = pack.words.find((w) => w.id === s.wordId)
    if (!word) continue
    const learned = Date.parse(s.updatedAt ?? '') || NOW
    const firstLearn = afterSchool(s.firstMasteredAt ? Date.parse(s.firstMasteredAt) : learned, `${studentId}|${s.wordId}`)
    add({ wordId: word.id, context: 'learn', activity: 'S1_view', correct: true, clientTs: iso(firstLearn - 6 * MIN) })
    const s5ok = s.status !== 'learning'
    add({
      wordId: word.id,
      context: 'learn',
      activity: 'S5_spell',
      correct: s5ok,
      hintsUsed: s5ok ? 0 : 1 + Math.floor(rand() * 2),
      answer: s5ok ? word.text : (word.reviewDistractors.spelling[1] ?? word.text),
      responseMs: 3000 + Math.floor(rand() * 7000),
      clientTs: iso(firstLearn),
    })
    if (s.status === 'mastered' || s.status === 'graduated' || s.status === 'dormant') {
      const reviewOk = !(s.status === 'dormant' && s.needsRelearn)
      const ts = afterSchool(s.lastCorrectAt && s.lastCorrectAt !== s.firstMasteredAt ? Date.parse(s.lastCorrectAt) : firstLearn + DAY, `${studentId}|${s.wordId}|rev`)
      if (ts < NOW)
        add({
          wordId: word.id,
          context: 'review',
          activity: rand() < 0.5 ? 'MC_listen_spelling' : 'MC_meaning_word',
          correct: reviewOk,
          responseMs: 1500 + Math.floor(rand() * 4000),
          clientTs: iso(ts),
        })
    }
  }
  const p = profileOf(studentId)
  if (p.completed) {
    const t0 = afterSchool(NOW - Math.max(1, p.startDaysAgo - 6) * DAY, `${studentId}|texts`)
    pack.texts.forEach((_t, i) => {
      add({ wordId: null, context: 'learn', activity: 'T3_complete', correct: true, clientTs: iso(t0 + i * 30 * MIN) })
      add({ wordId: null, context: 'learn', activity: 'T4_order', correct: rand() < 0.8, clientTs: iso(t0 + i * 30 * MIN + 8 * MIN) })
    })
  }
  return out
}

function localDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function reviewHistory(studentId: string): ReviewDay[] {
  const p = profileOf(studentId)
  if (p.reach === 0) return []
  const rand = mulberry32(hashString(`${studentId}|reviews`))
  const days: ReviewDay[] = []
  const span = Math.min(14, p.startDaysAgo - 1)
  for (let back = span; back >= 0; back--) {
    const planned = Math.floor(rand() * 7)
    const noise = rand()
    if (planned === 0) continue
    const rate = back === 0 ? 0.4 * p.skill : 0.35 + 0.65 * p.skill
    const completed = Math.min(planned, Math.max(0, Math.round(planned * rate + (noise - 0.5))))
    days.push({ date: localDate(NOW - back * DAY), plannedCount: planned, completedCount: completed })
  }
  return days
}
