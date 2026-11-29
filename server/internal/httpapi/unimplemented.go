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
