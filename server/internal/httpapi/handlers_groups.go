package httpapi

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Optional student groups (decisions.md #66): a teacher's own labels such as 周六小组, used to filter
// the student list and the data page and as a quick selection when assigning.

const maxGroupName = 32

func (s *Server) ownGroup(ctx context.Context, id uuid.UUID) (db.GetGroupForTeacherRow, error) {
	g, err := s.q.GetGroupForTeacher(ctx, db.GetGroupForTeacherParams{ID: id, TeacherID: mustTeacher(ctx)})
	return g, notFoundIfNoRows(err, "分组")
}

func groupName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || utf8.RuneCountInString(name) > maxGroupName {
		return "", errBadRequest("请填写分组名称（不超过 32 个字）。")
	}
	return name, nil
}

func (s *Server) ListGroups(ctx context.Context, _ api.ListGroupsRequestObject) (api.ListGroupsResponseObject, error) {
	rows, err := s.q.ListGroupsForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	out := api.GroupList{Items: []api.Group{}}
	for _, g := range rows {
		out.Items = append(out.Items, api.Group{Id: g.ID, Name: g.Name, MemberCount: int(g.MemberCount), CreatedAt: g.CreatedAt})
	}
	return api.ListGroups200JSONResponse(out), nil
}

func (s *Server) CreateGroup(ctx context.Context, req api.CreateGroupRequestObject) (api.CreateGroupResponseObject, error) {
	name, err := groupName(req.Body.Name)
	if err != nil {
		return nil, err
	}
	g, err := s.q.CreateGroup(ctx, db.CreateGroupParams{ID: uuid.New(), TeacherID: mustTeacher(ctx), Name: name})
	if err != nil {
		return nil, err
	}
	return api.CreateGroup201JSONResponse(api.Group{Id: g.ID, Name: g.Name, CreatedAt: g.CreatedAt}), nil
}

func (s *Server) UpdateGroup(ctx context.Context, req api.UpdateGroupRequestObject) (api.UpdateGroupResponseObject, error) {
	name, err := groupName(req.Body.Name)
	if err != nil {
		return nil, err
	}
	n, err := s.q.RenameGroup(ctx, db.RenameGroupParams{ID: req.GroupId, TeacherID: mustTeacher(ctx), Name: name})
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, errNotFound("分组")
	}
	g, err := s.ownGroup(ctx, req.GroupId)
	if err != nil {
		return nil, err
	}
	return api.UpdateGroup200JSONResponse(api.Group{Id: g.ID, Name: g.Name, MemberCount: int(g.MemberCount), CreatedAt: g.CreatedAt}), nil
}

func (s *Server) DeleteGroup(ctx context.Context, req api.DeleteGroupRequestObject) (api.DeleteGroupResponseObject, error) {
	n, err := s.q.DeleteGroup(ctx, db.DeleteGroupParams{ID: req.GroupId, TeacherID: mustTeacher(ctx)})
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, errNotFound("分组")
	}
	return api.DeleteGroup204Response{}, nil
}

func (s *Server) UpdateGroupMembers(ctx context.Context, req api.UpdateGroupMembersRequestObject) (api.UpdateGroupMembersResponseObject, error) {
	g, err := s.ownGroup(ctx, req.GroupId)
	if err != nil {
		return nil, err
	}
	add, remove := derefIDs(req.Body.Add), derefIDs(req.Body.Remove)
	if len(add)+len(remove) == 0 {
		return nil, errBadRequest("请选择要加入或移出的学生。")
	}
	if _, err := s.ownStudents(ctx, append(append([]uuid.UUID{}, add...), remove...)); err != nil {
		return nil, err
	}
	err = s.membershipTx(ctx, func(q *db.Queries) error {
		for _, id := range remove {
			if err := q.RemoveGroupMember(ctx, db.RemoveGroupMemberParams{GroupID: g.ID, StudentID: id}); err != nil {
				return err
			}
		}
		for _, id := range add {
			if err := q.AddGroupMember(ctx, db.AddGroupMemberParams{GroupID: g.ID, StudentID: id}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	g, err = s.ownGroup(ctx, g.ID)
	if err != nil {
		return nil, err
	}
	return api.UpdateGroupMembers200JSONResponse(api.Group{Id: g.ID, Name: g.Name, MemberCount: int(g.MemberCount), CreatedAt: g.CreatedAt}), nil
}
