package httpapi

import (
	"context"
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/jackc/pgx/v5"

	"time"
)

// Select task IDs before joining attempts. Matching one recipient never narrows
// the class denominator. Incomplete is evaluated on entire cards, in batches.
func (s *Server) desk(ctx context.Context, p api.ListTasksParams) (api.TaskOverview, error) {
	out := api.TaskOverview{RankThreshold: rankThreshold, Timezone: "Asia/Shanghai", Tasks: []api.TaskCard{}, WeakWords: []api.TaskWeakWord{}, CheckedIn: []uuid.UUID{}, Inactive: []api.InactiveStudent{}}
	if p.StudentId != nil {
		if _, err := s.ownStudent(ctx, *p.StudentId); err != nil {
			return out, err
		}
	}
	var dates [4]*time.Time
	for i, d := range []*string{p.AssignedFrom, p.AssignedTo, p.DueFrom, p.DueTo} {
		if d == nil {
			continue
		}
		v, err := localDay(*d, china)
		if err != nil {
			return out, err
		}
		if i%2 == 1 {
			v = v.AddDate(0, 0, 1)
			if dates[i-1] != nil && !v.After(*dates[i-1]) {
				return out, errBadRequest("请核对日期。")
			}
		}
		dates[i] = &v
	}
	now := s.now()
	view := "history"
	if p.View != nil {
		view = string(*p.View)
	}
	limit := 20
	if p.Limit != nil {
		limit = *p.Limit
	}
	if view == "latest" {
		limit = 1
	}
	incomplete := p.Incomplete != nil && *p.Incomplete
	rows, err := s.pool.Query(ctx, `SELECT t.id FROM learning_tasks t
 WHERE teacher_id=$1 AND ($2::uuid IS NULL OR group_id=$2)
 AND EXISTS(SELECT 1 FROM task_recipients r JOIN students s ON s.id=r.student_id WHERE r.task_id=t.id AND s.deleted_at IS NULL AND s.teacher_id=t.teacher_id AND ($3::uuid IS NULL OR s.id=$3))
 AND ($4::timestamptz IS NULL OR assigned_at>=$4) AND ($5::timestamptz IS NULL OR assigned_at<$5)
 AND ($6::timestamptz IS NULL OR due_at>$6) AND ($7::timestamptz IS NULL OR due_at<=$7)
 AND (($8='history' AND NOT $9) OR cancelled_at IS NULL)
 AND ($8<>'desk' OR due_at IS NULL OR due_at>$10::timestamptz-interval '168 hours')
 ORDER BY CASE WHEN $8='desk' THEN CASE WHEN due_at IS NULL THEN 1 WHEN due_at>$10 THEN 0 ELSE 2 END END,
 CASE WHEN $8='desk' AND due_at>$10 THEN due_at END,
 CASE WHEN $8='desk' THEN due_at END DESC,assigned_at DESC,id`, mustTeacher(ctx), p.GroupId, p.StudentId, dates[0], dates[1], dates[2], dates[3], view, incomplete, now)
	if err != nil {
		return out, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return out, err
	}
	if p.Cursor != nil {
		found := false
		for i, id := range ids {
			if id == *p.Cursor {
				ids = ids[i+1:]
				found = true
				break
			}
		}
		if !found {
			return out, errBadRequest("任务列表已更新，请重新加载。")
		}
	}
	for len(ids) > 0 {
		n := min(len(ids), limit+1)
		page, err := s.taskOverview(ctx, taskFilter{teacher: mustTeacher(ctx), ids: ids[:n]})
		if err != nil {
			return out, err
		}
		cards := map[uuid.UUID]api.TaskCard{}
		for _, c := range page.Tasks {
			cards[c.Id] = c
		}
		for _, id := range ids[:n] {
			c, ok := cards[id]
			if !ok || incomplete && c.Done == c.Total {
				continue
			}
			if len(out.Tasks) == limit {
				out.NextCursor = &out.Tasks[limit-1].Id
				return out, nil
			}
			period := "active"
			if c.CancelledAt != nil {
				period = "cancelled"
			} else if c.DueAt != nil && !c.DueAt.After(now) {
				period = "recent"
				if now.Sub(*c.DueAt) >= 168*time.Hour {
					period = "past"
				}
			}
			c.Period = &period
			out.Tasks = append(out.Tasks, c)
		}
		ids = ids[n:]
	}
	return out, nil
}
