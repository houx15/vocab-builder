package httpapi

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Only the three public aliases and the caller's own result leave this handler.
// Recompute after late offline submissions, using event time and the fixed roster.
const rankingSQL = `
WITH candidates AS (
 SELECT t.id,r.student_id,m.unit_id,m.word_ids,r.assigned_at,
 row_number() OVER (PARTITION BY t.id,m.unit_id ORDER BY r.student_id) AS alias
 FROM learning_tasks t JOIN task_recipients r ON r.task_id=t.id
 JOIN task_modules m ON m.task_id=t.id AND m.module='learn'
 JOIN students s ON s.id=r.student_id AND s.teacher_id=t.teacher_id AND s.deleted_at IS NULL
 WHERE t.teacher_id=$1 AND NOT t.legacy AND t.cancelled_at IS NULL AND
 ((t.id=$2 AND m.unit_id=$3 AND t.rank_enabled) OR (r.student_id=$4 AND m.unit_id<>$3))
), scores AS (
 SELECT c.id,c.student_id,c.unit_id,c.alias,q.accuracy,q.finished
 FROM candidates c JOIN LATERAL (
  SELECT count(*) n,100.0*avg(correct::int)::float8 accuracy,max(client_ts) finished
  FROM (SELECT DISTINCT ON (word_id) correct,client_ts FROM attempts
    WHERE student_id=c.student_id AND unit_id=c.unit_id AND word_id=ANY(c.word_ids)
    AND client_ts>=c.assigned_at AND context='unit_quiz'
    AND activity IN ('MC_listen_spelling','MC_meaning_word','MC_word_meaning')
    ORDER BY word_id,client_ts,server_ts,id) a
 ) q ON q.n=cardinality(c.word_ids) AND q.n>0
), ranked AS (
 SELECT *,rank() OVER(ORDER BY accuracy DESC) place,
 row_number() OVER(ORDER BY accuracy DESC,alias) slot,count(*) OVER() n
 FROM scores WHERE id=$2 AND unit_id=$3
)
SELECT alias,accuracy,place,student_id=$4,slot,
 CASE WHEN student_id=$4 THEN accuracy-(SELECT prev.accuracy FROM scores prev
 WHERE prev.student_id=$4 AND prev.unit_id<>$3 AND prev.finished<ranked.finished ORDER BY prev.finished DESC,prev.id LIMIT 1) END
FROM ranked WHERE n>=5 AND (slot<=3 OR student_id=$4) ORDER BY slot`

func (s *Server) GetTaskRanking(ctx context.Context, req api.GetTaskRankingRequestObject) (api.GetTaskRankingResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	var member uuid.UUID
	err = s.pool.QueryRow(ctx, `SELECT t.id FROM learning_tasks t JOIN task_recipients r ON t.id=r.task_id JOIN task_modules m ON m.task_id=t.id
 WHERE t.teacher_id=$1 AND t.id=$2 AND r.student_id=$3 AND m.unit_id=$4 AND m.module='learn' AND t.cancelled_at IS NULL`,
		st.TeacherID, req.Id, st.ID, req.UnitId).Scan(&member)
	if err != nil {
		return nil, notFoundIfNoRows(err, "任务")
	}
	rows, err := s.pool.Query(ctx, rankingSQL, st.TeacherID, req.Id, req.UnitId, st.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := api.TaskRanking{Top: []api.TopScore{}}
	for rows.Next() {
		var score api.TopScore
		var alias, slot int
		var mine bool
		var change *float64
		if err := rows.Scan(&alias, &score.Accuracy, &score.Place, &mine, &slot, &change); err != nil {
			return nil, err
		}
		out.Visible = true
		if mine {
			out.Accuracy = &score.Accuracy
			out.Place = &score.Place
			out.Change = change
		}
		if slot <= 3 {
			score.Nickname = fmt.Sprintf("小芽%02d", alias)
			out.Top = append(out.Top, score)
		}
	}
	return api.GetTaskRanking200JSONResponse(out), rows.Err()
}
