package httpapi

import (
	"context"
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/spelling"
	"github.com/jackc/pgx/v5"
	"sort"
	"time"
)

func (s *Server) ClassOverview(ctx context.Context, req api.ClassOverviewRequestObject) (api.ClassOverviewResponseObject, error) {
	if _, err := s.ownGroup(ctx, req.Id); err != nil {
		return nil, err
	}
	groups, err := s.classBooks(ctx, s.pool)
	if err != nil {
		return nil, err
	}
	out := api.ClassOverview200JSONResponse{Members: []api.ClassMember{}, Common: bookSet(groups[req.Id]), WeakWords: []api.TaskMistake{}}
	view := api.ListTasksParamsView("latest")
	latest, err := s.desk(ctx, api.ListTasksParams{View: &view, GroupId: &req.Id})
	if err != nil {
		return nil, err
	}
	out.Latest = latest.Tasks
	scores := []api.ClassScore{}
	out.UnitRanking = &scores
	var task uuid.UUID
	var unit string
	err = s.pool.QueryRow(ctx, `SELECT t.id,m.unit_id FROM learning_tasks t JOIN task_modules m ON m.task_id=t.id AND m.module='learn'
 WHERE t.teacher_id=$1 AND t.group_id=$2 AND t.rank_enabled AND t.cancelled_at IS NULL AND NOT t.legacy AND `+eligibleRoster+`
 ORDER BY t.assigned_at DESC,t.id,m.ordinal LIMIT 1`, mustTeacher(ctx), req.Id).Scan(&task, &unit)
	if err != nil && err != pgx.ErrNoRows {
		return nil, err
	}
	if err == nil {
		out.UnitTaskId = &task
		out.UnitId = &unit
		rows, err := s.pool.Query(ctx, rankingScores+`SELECT student_id,display_name,accuracy,place FROM ranked WHERE n>=$5 AND slot<=3 ORDER BY slot`, mustTeacher(ctx), task, unit, uuid.Nil, rankThreshold, s.now())
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var score api.ClassScore
			if err := rows.Scan(&score.StudentId, &score.Name, &score.Accuracy, &score.Place); err != nil {
				rows.Close()
				return nil, err
			}
			scores = append(scores, score)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	now := s.now().In(china)
	monday := time.Date(now.Year(), now.Month(), now.Day()-(int(now.Weekday())+6)%7, 0, 0, 0, 0, china)
	rows, err := s.pool.Query(ctx, `SELECT s.id,s.display_name,count(a.proven_at)
 FROM student_group_members m JOIN students s ON s.id=m.student_id
 LEFT JOIN leaf_awards a ON a.student_id=m.student_id AND a.proven_at BETWEEN greatest(m.created_at,$3) AND $4
 WHERE m.group_id=$1 AND s.teacher_id=$2 AND s.deleted_at IS NULL GROUP BY s.id ORDER BY 3 DESC,s.id`, req.Id, mustTeacher(ctx), monday, now)
	if err != nil {
		return nil, err
	}
	positive := 0
	for rows.Next() {
		var p api.ClassMember
		if err := rows.Scan(&p.StudentId, &p.Name, &p.NewWords); err != nil {
			rows.Close()
			return nil, err
		}
		if p.NewWords > 0 {
			positive++
			p.Place = positive
			if positive > 1 && out.Members[positive-2].NewWords == p.NewWords {
				p.Place = out.Members[positive-2].Place
			}
		}
		out.Members = append(out.Members, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var enabled bool
	if err := s.pool.QueryRow(ctx, `SELECT coalesce((SELECT rank_enabled FROM learning_tasks WHERE group_id=$1 AND teacher_id=$2 AND cancelled_at IS NULL AND NOT legacy AND weak_word_count IS NULL ORDER BY assigned_at DESC,id LIMIT 1),false)`, req.Id, mustTeacher(ctx)).Scan(&enabled); err != nil {
		return nil, err
	}
	out.RankingOpen = enabled && positive >= rankThreshold
	if !out.RankingOpen {
		for i := range out.Members {
			out.Members[i].Place = 0
		}
		sort.Slice(out.Members, func(i, j int) bool { return out.Members[i].Name < out.Members[j].Name })
	}
	// Latest two scored answers per spelling and meaning, after joining.
	rows, err = s.pool.Query(ctx, `SELECT a.student_id,a.unit_id,a.word_id,a.correct FROM student_group_members m
 JOIN students s ON s.id=m.student_id JOIN attempts a ON a.student_id=s.id
 WHERE m.group_id=$1 AND s.teacher_id=$2 AND s.deleted_at IS NULL AND a.word_id IS NOT NULL
 AND a.client_ts BETWEEN greatest(m.created_at,$3::timestamptz-interval '720 hours') AND $3
 AND a.activity NOT IN ('S1_view','T2_view','FLASHCARD_self') ORDER BY a.student_id,a.client_ts DESC,a.server_ts DESC,a.id DESC`, req.Id, mustTeacher(ctx), now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	weak := map[lexeme]*api.TaskMistake{}
	var previous uuid.UUID
	seen := map[lexeme]int{}
	for rows.Next() {
		var id uuid.UUID
		var unit, word string
		var correct bool
		if err := rows.Scan(&id, &unit, &word, &correct); err != nil {
			return nil, err
		}
		if id != previous {
			clear(seen)
			previous = id
		}
		u, ok := s.content.PublishedUnit(unit)
		if !ok {
			continue
		}
		w, ok := u.Word(word)
		if !ok {
			continue
		}
		k := lexeme{spelling.Normalize(w.Text), w.Zh}
		if seen[k] >= 2 {
			continue
		}
		seen[k]++
		m := weak[k]
		if m == nil {
			m = &api.TaskMistake{WordId: word, UnitId: unit, Word: w.Text, Meaning: w.Zh, Spellings: []string{}}
			weak[k] = m
		}
		m.Attempts++
		if !correct {
			m.Errors++
			if len(m.StudentIds) == 0 || m.StudentIds[len(m.StudentIds)-1] != id {
				m.StudentIds = append(m.StudentIds, id)
			}
		}
	}
	for _, m := range weak {
		if m.Errors > 0 {
			out.WeakWords = append(out.WeakWords, *m)
		}
	}
	sort.Slice(out.WeakWords, func(i, j int) bool {
		x, y := out.WeakWords[i], out.WeakWords[j]
		if len(x.StudentIds) != len(y.StudentIds) {
			return len(x.StudentIds) > len(y.StudentIds)
		}
		if x.Errors != y.Errors {
			return x.Errors > y.Errors
		}
		return x.WordId < y.WordId
	})
	return out, rows.Err()
}
