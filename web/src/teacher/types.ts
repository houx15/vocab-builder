/**
 * Teacher-side API types — aliases of the types generated from `api/openapi.yaml`
 * (`npm run gen` → src/gen/api.ts). Pages import from here so they don't depend on the
 * generator's naming directly.
 */
import type { components } from '../gen/api'

type S = components['schemas']

export type Uuid = string
export type DateTime = string // ISO 8601
export type LocalDate = S['LocalDate']

export type ApiError = S['Error']

// auth
export type TeacherLoginRequest = S['TeacherLoginRequest']
export type CurrentUser = S['CurrentUser']
export type SessionInfo = S['SessionInfo']

// word state
export type WordStatus = S['WordStatus']
export type WordState = S['WordState']
export type WordStatusCounts = S['WordStatusCounts']

// attempts
export type AttemptContext = S['AttemptContext']
export type AttemptActivity = S['AttemptActivity']
export type AttemptRecord = S['AttemptRecord']

// progress
export type UnitProgressStatus = S['UnitProgressStatus']
export type UnitProgress = S['UnitProgress']

// recordings
export type RecordingActivity = S['RecordingActivity']
export type Recording = S['Recording']
export type RecordingList = S['RecordingList']

// students & groups
export type Student = S['Student']
export type StudentList = S['StudentList']
export type StudentSetBook = S['StudentSetBook']
export type Group = S['Group']
export type GroupList = S['GroupList']
export type StudentCreate = S['StudentCreate']
export type Credential = S['Credential']
export type StudentCreated = S['StudentCreated']
export type StudentUpdate = S['StudentUpdate']
export type PasswordResetRequest = S['PasswordResetRequest']
export type PasswordResetResult = S['PasswordResetResult']
export type CredentialSheet = S['CredentialSheet']
export type StudentImportRequest = S['StudentImportRequest']
export type ImportRowStatus = S['ImportRowStatus']
export type ImportRowErrorCode = S['ImportRowErrorCode']
export type ImportRowError = S['ImportRowError']
export type ImportRow = S['ImportRow']
export type ImportSummary = S['ImportSummary']
export type StudentImportResult = S['StudentImportResult']

// redesigned tasks & reports (commits 2098adc, 7fce7d0, 9da8c85)
export type TaskOverview = S['TaskOverview']
export type TaskCard = S['TaskCard']
export type TaskWeakWord = S['TaskWeakWord']
export type TaskAttention = S['TaskAttention']
export type InactiveStudent = S['InactiveStudent']
export type MarkingPaper = S['MarkingPaper']
export type RevocationEffect = S['RevocationEffect']
export type TaskUnitInput = S['TaskUnitInput']
export type LearningTaskInput = S['LearningTaskInput']
export type LearningTask = S['LearningTask']
export type TaskRecipient = S['TaskRecipient']
export type ModuleResult = S['ModuleResult']
export type TaskMistake = S['TaskMistake']
export type TaskChange = S['TaskChange']
export type StudyStats = S['StudyStats']
export type TaskBoard = S['TaskBoard']
export type AccessMatrix = S['AccessMatrix']
export type AccessRow = S['AccessRow']
export type AccessChange = S['AccessChange']
export type DictationPace = S['DictationPace']

// legacy assignments & dashboard (retained until Commit 6 cleanup)
export type AssignmentCreate = S['AssignmentCreate']
export type AssignmentCreateResult = S['AssignmentCreateResult']
export type StudentAssignment = S['StudentAssignment']
export type AssignmentCompletionCounts = S['AssignmentCompletionCounts']
export type Assignment = S['Assignment']
export type AssignmentList = S['AssignmentList']
export type UnitStudentStatus = S['UnitStudentStatus']
export type WordGridColumn = S['WordGridColumn']
export type WordGridRow = S['WordGridRow']
export type WordGrid = S['WordGrid']
export type UnitDashboard = S['UnitDashboard']

// student detail
export type ReviewDay = S['ReviewDay']
export type StudentProgressDetail = S['StudentProgressDetail']

// books (decisions.md #75)
export type BookGrant = S['BookGrant']
export type BookGrantResult = S['BookGrantResult']
export type StudentBookDetail = S['StudentBookDetail']
export type BookWordStates = S['BookWordStates']
export type BookProgress = S['BookProgress']
export type BookStudentProgress = S['BookStudentProgress']
export type BookTestSummary = S['BookTestSummary']
export type BookTestList = S['BookTestList']
export type BookTestDetail = S['BookTestDetail']
export type BookTestCreate = S['BookTestCreate']
export type StudentBookTestSummary = S['StudentBookTestSummary']
export type BookTestStatus = S['BookTestStatus']
