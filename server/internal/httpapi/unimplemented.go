// Stub implementation of api.StrictServerInterface (generated once by a script from the interface).

package httpapi

import (
	"context"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Unimplemented satisfies api.StrictServerInterface and returns
// ErrNotImplemented (rendered as HTTP 501) for every operation. Real handlers
// will be added in later milestones by overriding methods on Server.
type Unimplemented struct{}

var _ api.StrictServerInterface = Unimplemented{}

func (Unimplemented) GetPupilHome(context.Context, api.GetPupilHomeRequestObject) (api.GetPupilHomeResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListAssignments(context.Context, api.ListAssignmentsRequestObject) (api.ListAssignmentsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateAssignment(context.Context, api.CreateAssignmentRequestObject) (api.CreateAssignmentResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) Logout(context.Context, api.LogoutRequestObject) (api.LogoutResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetCurrentUser(context.Context, api.GetCurrentUserRequestObject) (api.GetCurrentUserResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) StudentLogin(context.Context, api.StudentLoginRequestObject) (api.StudentLoginResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) TeacherLogin(context.Context, api.TeacherLoginRequestObject) (api.TeacherLoginResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListUnits(context.Context, api.ListUnitsRequestObject) (api.ListUnitsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetUnitManifest(context.Context, api.GetUnitManifestRequestObject) (api.GetUnitManifestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListGroups(context.Context, api.ListGroupsRequestObject) (api.ListGroupsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateGroup(context.Context, api.CreateGroupRequestObject) (api.CreateGroupResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) DeleteGroup(context.Context, api.DeleteGroupRequestObject) (api.DeleteGroupResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) UpdateGroup(context.Context, api.UpdateGroupRequestObject) (api.UpdateGroupResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) UpdateGroupMembers(context.Context, api.UpdateGroupMembersRequestObject) (api.UpdateGroupMembersResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) UploadAttemptsBatch(context.Context, api.UploadAttemptsBatchRequestObject) (api.UploadAttemptsBatchResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetStudentHome(context.Context, api.GetStudentHomeRequestObject) (api.GetStudentHomeResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateRecording(context.Context, api.CreateRecordingRequestObject) (api.CreateRecordingResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateRecordingUploadUrl(context.Context, api.CreateRecordingUploadUrlRequestObject) (api.CreateRecordingUploadUrlResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetRelearnList(context.Context, api.GetRelearnListRequestObject) (api.GetRelearnListResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetTodayReview(context.Context, api.GetTodayReviewRequestObject) (api.GetTodayReviewResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SaveUnitProgress(context.Context, api.SaveUnitProgressRequestObject) (api.SaveUnitProgressResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListMyWordStates(context.Context, api.ListMyWordStatesRequestObject) (api.ListMyWordStatesResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListStudents(context.Context, api.ListStudentsRequestObject) (api.ListStudentsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateStudent(context.Context, api.CreateStudentRequestObject) (api.CreateStudentResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) DeleteStudent(context.Context, api.DeleteStudentRequestObject) (api.DeleteStudentResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) UpdateStudent(context.Context, api.UpdateStudentRequestObject) (api.UpdateStudentResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) DeleteStudentAssignment(context.Context, api.DeleteStudentAssignmentRequestObject) (api.DeleteStudentAssignmentResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetStudentProgress(context.Context, api.GetStudentProgressRequestObject) (api.GetStudentProgressResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListStudentRecordings(context.Context, api.ListStudentRecordingsRequestObject) (api.ListStudentRecordingsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ResetStudentPassword(context.Context, api.ResetStudentPasswordRequestObject) (api.ResetStudentPasswordResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetStudentCredentials(context.Context, api.GetStudentCredentialsRequestObject) (api.GetStudentCredentialsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ImportStudents(context.Context, api.ImportStudentsRequestObject) (api.ImportStudentsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SetStudentsBook(context.Context, api.SetStudentsBookRequestObject) (api.SetStudentsBookResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetUnitDashboard(context.Context, api.GetUnitDashboardRequestObject) (api.GetUnitDashboardResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SetCompanion(context.Context, api.SetCompanionRequestObject) (api.SetCompanionResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListBookTests(context.Context, api.ListBookTestsRequestObject) (api.ListBookTestsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateBookTest(context.Context, api.CreateBookTestRequestObject) (api.CreateBookTestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetBookTest(context.Context, api.GetBookTestRequestObject) (api.GetBookTestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetBookProgress(context.Context, api.GetBookProgressRequestObject) (api.GetBookProgressResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetMyBookTest(context.Context, api.GetMyBookTestRequestObject) (api.GetMyBookTestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) AnswerMyBookTest(context.Context, api.AnswerMyBookTestRequestObject) (api.AnswerMyBookTestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CompleteMyBookTest(context.Context, api.CompleteMyBookTestRequestObject) (api.CompleteMyBookTestResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListMyBookWordStates(context.Context, api.ListMyBookWordStatesRequestObject) (api.ListMyBookWordStatesResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SetMyCurrentBook(context.Context, api.SetMyCurrentBookRequestObject) (api.SetMyCurrentBookResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GrantBooks(context.Context, api.GrantBooksRequestObject) (api.GrantBooksResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetStudentBookWordStates(context.Context, api.GetStudentBookWordStatesRequestObject) (api.GetStudentBookWordStatesResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetDictation(context.Context, api.GetDictationRequestObject) (api.GetDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListDictations(context.Context, api.ListDictationsRequestObject) (api.ListDictationsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) PublishDictation(context.Context, api.PublishDictationRequestObject) (api.PublishDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) RedoDictation(context.Context, api.RedoDictationRequestObject) (api.RedoDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateDictation(context.Context, api.CreateDictationRequestObject) (api.CreateDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListMyDictations(context.Context, api.ListMyDictationsRequestObject) (api.ListMyDictationsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SubmitDictation(context.Context, api.SubmitDictationRequestObject) (api.SubmitDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetMyDictation(context.Context, api.GetMyDictationRequestObject) (api.GetMyDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) UpdateDailyDefaults(context.Context, api.UpdateDailyDefaultsRequestObject) (api.UpdateDailyDefaultsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetDaily(context.Context, api.GetDailyRequestObject) (api.GetDailyResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SetCheckin(context.Context, api.SetCheckinRequestObject) (api.SetCheckinResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SuggestDictation(context.Context, api.SuggestDictationRequestObject) (api.SuggestDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ListTasks(context.Context, api.ListTasksRequestObject) (api.ListTasksResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CreateTask(context.Context, api.CreateTaskRequestObject) (api.CreateTaskResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetTask(context.Context, api.GetTaskRequestObject) (api.GetTaskResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ChangeTask(context.Context, api.ChangeTaskRequestObject) (api.ChangeTaskResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) AddTaskRecipients(context.Context, api.AddTaskRecipientsRequestObject) (api.AddTaskRecipientsResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) TaskReport(context.Context, api.TaskReportRequestObject) (api.TaskReportResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) PupilReport(context.Context, api.PupilReportRequestObject) (api.PupilReportResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetBookAccess(context.Context, api.GetBookAccessRequestObject) (api.GetBookAccessResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ChangeBookAccess(context.Context, api.ChangeBookAccessRequestObject) (api.ChangeBookAccessResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) MyTasks(context.Context, api.MyTasksRequestObject) (api.MyTasksResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) RecordReading(context.Context, api.RecordReadingRequestObject) (api.RecordReadingResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetGarden(context.Context, api.GetGardenRequestObject) (api.GetGardenResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) SetSprout(context.Context, api.SetSproutRequestObject) (api.SetSproutResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetTaskRanking(context.Context, api.GetTaskRankingRequestObject) (api.GetTaskRankingResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) StartUnitDictation(context.Context, api.StartUnitDictationRequestObject) (api.StartUnitDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CheckUnitDictation(context.Context, api.CheckUnitDictationRequestObject) (api.CheckUnitDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) TaskWordGrid(context.Context, api.TaskWordGridRequestObject) (api.TaskWordGridResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) MarkingQueue(context.Context, api.MarkingQueueRequestObject) (api.MarkingQueueResponseObject, error) {
	return nil, ErrNotImplemented
}
func (Unimplemented) GetStudyLog(context.Context, api.GetStudyLogRequestObject) (api.GetStudyLogResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetWordBank(context.Context, api.GetWordBankRequestObject) (api.GetWordBankResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetWordHistory(context.Context, api.GetWordHistoryRequestObject) (api.GetWordHistoryResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) GetWeeklyRanking(context.Context, api.GetWeeklyRankingRequestObject) (api.GetWeeklyRankingResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) ClassOverview(context.Context, api.ClassOverviewRequestObject) (api.ClassOverviewResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) StudentOverview(context.Context, api.StudentOverviewRequestObject) (api.StudentOverviewResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) RecordStudyTime(context.Context, api.RecordStudyTimeRequestObject) (api.RecordStudyTimeResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) CommonBooks(context.Context, api.CommonBooksRequestObject) (api.CommonBooksResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) PersonalDictation(context.Context, api.PersonalDictationRequestObject) (api.PersonalDictationResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) RecordActivity(context.Context, api.RecordActivityRequestObject) (api.RecordActivityResponseObject, error) {
	return nil, ErrNotImplemented
}

func (Unimplemented) AppealDictation(context.Context, api.AppealDictationRequestObject) (api.AppealDictationResponseObject, error) {
	return nil, ErrNotImplemented
}
