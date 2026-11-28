/**
 * Teacher-side API types. These mirror `api/openapi.yaml` → components.schemas one-to-one
 * (same names, same field names, same optionality) so the Phase A mock can be swapped for
 * the generated openapi-typescript client in Phase B without touching the pages.
 */

export type Uuid = string
export type DateTime = string // ISO 8601
export type LocalDate = string // YYYY-MM-DD

export interface ApiError {
  code: string
  message: string
}

// ---------------------------------------------------------------- auth
export interface TeacherLoginRequest {
  username: string
  password: string
}

export interface CurrentUser {
  id: Uuid
  userType: 'teacher' | 'student'
  displayName: string
  username?: string
}

export interface SessionInfo {
  user: CurrentUser
  csrfToken: string
  expiresAt: DateTime
}

// ---------------------------------------------------------------- word state
export type WordStatus = 'not_started' | 'learning' | 'mastered' | 'dormant' | 'graduated'

export interface WordState {
  wordId: string
  unitId: string
  status: WordStatus
  hasMasteredOnce: boolean
  reviewStage?: number | null
  nextReviewAt?: DateTime | null
  needsRelearn: boolean
  lastCorrectAt?: DateTime | null
  firstMasteredAt?: DateTime | null
  graduatedAt?: DateTime | null
  lapseCount: number
  updatedAt?: DateTime | null
}

export interface WordStatusCounts {
  total: number
  notStarted: number
  learning: number
  mastered: number
  dormant: number
  graduated: number
}

// ---------------------------------------------------------------- attempts
export type AttemptContext = 'learn' | 'group_quiz' | 'unit_quiz' | 'review' | 'relearn'
export type AttemptActivity =
  | 'S1_view'
  | 'S2_tap'
  | 'S3_blank'
  | 'S4_assemble'
  | 'S5_spell'
  | 'S6_discriminate'
  | 'FLASHCARD_self'
  | 'MC_listen_spelling'
  | 'MC_meaning_word'
  | 'MC_word_meaning'
  | 'T1_find'
  | 'T2_view'
  | 'T3_complete'
  | 'T4_order'
  | 'T4_cloze'
  | 'T4_roleplay'

export interface AttemptRecord {
  id: Uuid
  wordId?: string | null
  unitId: string
  context: AttemptContext
  activity: AttemptActivity
  correct: boolean
  hintsUsed?: number
  errorBlockIndex?: number | null
  errorGrapheme?: string | null
  answer?: string | null
  responseMs?: number | null
  clientTs: DateTime
  serverTs: DateTime
}

// ---------------------------------------------------------------- progress
export type UnitProgressStatus = 'not_started' | 'in_progress' | 'completed'

export interface UnitProgress {
  unitId: string
  unitTitle?: string
  status: UnitProgressStatus
  position?: Record<string, unknown> | null
  startedAt?: DateTime | null
  completedAt?: DateTime | null
  timeSpentMs: number
  wordCounts?: WordStatusCounts
}

// ---------------------------------------------------------------- recordings
export type RecordingActivity = 'T3_readalong' | 'T4_roleplay'

export interface Recording {
  id: Uuid
  unitId: string
  textId: string
  sentenceId: string
  activity: RecordingActivity
  durationMs?: number | null
  clientTs: DateTime
  serverTs: DateTime
  playUrl?: string
  playUrlExpiresAt?: DateTime
}

export interface RecordingList {
  items: Recording[]
}

// ---------------------------------------------------------------- classes & students
export interface ClassCreate {
  name: string
  textbookId: string
}

export interface ClassSummary {
  id: Uuid
  name: string
  classCode: string
  textbookId: string
  studentCount: number
  createdAt: DateTime
}

export interface ClassList {
  items: ClassSummary[]
}

export interface ClassDetail {
  class: ClassSummary
  students: Student[]
}

export interface Student {
  id: Uuid
  classId: Uuid
  studentNumber: string
  displayName: string
  createdAt: DateTime
  lastActiveAt?: DateTime | null
}

export interface StudentCreate {
  studentNumber: string
  displayName: string
  password?: string
}

export interface Credential {
  studentId: Uuid
  studentNumber: string
  displayName: string
  password: string
  generated: boolean
}

export interface StudentCreated {
  student: Student
  credential: Credential
  credentialBatchId: Uuid
}

export interface StudentUpdate {
  displayName: string
}

export interface PasswordResetRequest {
  password?: string
}

export interface PasswordResetResult {
  credential: Credential
  credentialBatchId: Uuid
}

export interface CredentialSheet {
  batchId: Uuid
  classId: Uuid
  className: string
  createdAt: DateTime
  expiresAt: DateTime
  items: Credential[]
}

export interface StudentImportRequest {
  csv: string
  confirm: boolean
}

export type ImportRowStatus = 'valid' | 'invalid' | 'skipped_header' | 'blank'
export type ImportRowErrorCode =
  | 'wrong_column_count'
  | 'missing_student_number'
  | 'invalid_student_number'
  | 'duplicate_in_file'
  | 'student_number_taken'
  | 'missing_display_name'
  | 'display_name_too_long'
  | 'invalid_password'

export interface ImportRowError {
  code: ImportRowErrorCode
  field?: 'student_number' | 'display_name' | 'password' | 'row'
  message: string
}

export interface ImportRow {
  rowNumber: number
  status: ImportRowStatus
  studentNumber?: string
  displayName?: string
  passwordProvided?: boolean
  errors: ImportRowError[]
}

export interface ImportSummary {
  totalRows: number
  validRows: number
  invalidRows: number
}

export interface StudentImportResult {
  committed: boolean
  rows: ImportRow[]
  summary: ImportSummary
  created?: Student[]
  credentials?: Credential[]
  credentialBatchId?: Uuid
}

// ---------------------------------------------------------------- assignments
export interface AssignmentCreate {
  unitId: string
  dueAt?: DateTime | null
}

export interface AssignmentCompletionCounts {
  total: number
  notStarted: number
  inProgress: number
  completed: number
}

export interface Assignment {
  id: Uuid
  classId: Uuid
  unitId: string
  unitTitle?: string
  dueAt?: DateTime | null
  createdAt: DateTime
  counts: AssignmentCompletionCounts
}

export interface AssignmentList {
  items: Assignment[]
}

// ---------------------------------------------------------------- dashboard
export interface StudentAssignmentStatus {
  studentId: Uuid
  studentNumber: string
  displayName: string
  status: UnitProgressStatus
  startedAt?: DateTime | null
  completedAt?: DateTime | null
  timeSpentMs: number
}

export interface AssignmentCompletion {
  assignment: Assignment
  students: StudentAssignmentStatus[]
}

export interface WordGridColumn {
  wordId: string
  text: string
  zh?: string
  masteredCount: number
  masteryRatio: number
}

export interface WordGridRow {
  studentId: Uuid
  studentNumber: string
  displayName: string
  cells: WordStatus[]
  masteredCount: number
  masteryRatio: number
}

export interface WordGrid {
  unitId: string
  words: WordGridColumn[]
  rows: WordGridRow[]
  classMasteryRatio: number
}

export interface ClassDashboard {
  classId: Uuid
  unitId?: string | null
  generatedAt: DateTime
  assignments: AssignmentCompletion[]
  wordGrid?: WordGrid
}

// ---------------------------------------------------------------- student detail
export interface ReviewDay {
  date: LocalDate
  plannedCount: number
  completedCount: number
}

export interface StudentProgressDetail {
  student: Student
  totalTimeSpentMs: number
  units: UnitProgress[]
  wordStates: WordState[]
  recentAttempts: AttemptRecord[]
  reviewHistory: ReviewDay[]
}
