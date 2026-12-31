package httpapi

import (
	"context"
	"strconv"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Only the three leading display names and the caller's own result leave this handler.
// Recompute after late offline submissions, using event time and the fixed roster.
var rankingScores = `
WITH candidates AS (
 SELECT t.id,r.student_id,m.unit_id,` + requiredWordsSQL("$7", "t.cancelled_at") + ` AS word_ids,r.assigned_at,
 s.display_name
 FROM learning_tasks t JOIN task_recipients r ON r.task_id=t.id
 JOIN task_modules m ON m.task_id=t.id AND m.module='learn'
 JOIN students s ON s.id=r.student_id AND s.teacher_id=t.teacher_id AND s.deleted_at IS NULL
 WHERE t.teacher_id=$1 AND NOT t.legacy AND t.cancelled_at IS NULL AND
 ((t.id=$2 AND m.unit_id=$3 AND t.rank_enabled) OR (r.student_id=$4 AND m.unit_id<>$3))
), scores AS (
 SELECT c.id,c.student_id,c.unit_id,c.display_name,q.accuracy,q.finished
 FROM candidates c JOIN LATERAL (
  SELECT count(*) n,100.0*avg(correct::int)::float8 accuracy,max(client_ts) finished
  FROM (SELECT DISTINCT ON (word_id) correct,client_ts FROM attempts
    WHERE student_id=c.student_id AND unit_id=c.unit_id AND word_id=ANY(c.word_ids)
    AND client_ts<=$6 AND client_ts>=c.assigned_at AND context='unit_quiz'
    AND activity IN ('MC_listen_spelling','MC_meaning_word','MC_word_meaning')
    ORDER BY word_id,client_ts,server_ts,id) a
 ) q ON q.n=cardinality(c.word_ids) AND q.n>0
), ranked AS (
 SELECT *,rank() OVER(ORDER BY accuracy DESC) place,
 row_number() OVER(ORDER BY accuracy DESC,student_id) slot,count(*) OVER() n
 FROM scores WHERE id=$2 AND unit_id=$3
)
`
var rankingSQL = rankingScores + `SELECT display_name,accuracy,place,student_id=$4,slot,n>=$5,
 CASE WHEN student_id=$4 THEN accuracy-(SELECT prev.accuracy FROM scores prev
 WHERE prev.student_id=$4 AND prev.unit_id<>$3 AND prev.finished<ranked.finished ORDER BY prev.finished DESC,prev.id LIMIT 1) END
FROM ranked WHERE (n>=$5 AND slot<=3) OR student_id=$4 ORDER BY slot`

func (s *Server) GetTaskRanking(ctx context.Context, req api.GetTaskRankingRequestObject) (api.GetTaskRankingResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	var enabled bool
	err = s.pool.QueryRow(ctx, `SELECT t.rank_enabled AND NOT t.legacy AND `+eligibleRoster+` FROM learning_tasks t JOIN task_recipients r ON t.id=r.task_id JOIN task_modules m ON m.task_id=t.id
 WHERE t.teacher_id=$1 AND t.id=$2 AND r.student_id=$3 AND m.unit_id=$4 AND m.module='learn' AND t.cancelled_at IS NULL`,
		st.TeacherID, req.Id, st.ID, req.UnitId).Scan(&enabled)
	if err != nil {
		return nil, notFoundIfNoRows(err, "任务")
	}
	rows, err := s.pool.Query(ctx, rankingSQL, st.TeacherID, req.Id, req.UnitId, st.ID, rankThreshold, s.now(), s.content.RevisedUnits())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := api.TaskRanking{Threshold: rankThreshold, RankEnabled: enabled, Top: []api.TopScore{}}
	for rows.Next() {
		var score api.TopScore
		var slot int
		var mine bool
		var change *float64
		if err := rows.Scan(&score.Nickname, &score.Accuracy, &score.Place, &mine, &slot, &out.Visible, &change); err != nil {
			return nil, err
		}

		if mine {
			out.Accuracy = &score.Accuracy
			if out.Visible {
				out.Place = &score.Place
			}
			out.Change = change
		}
		if out.Visible && slot <= 3 {
			score.IsMe = mine
			out.Top = append(out.Top, score)
		}
	}
	return api.GetTaskRanking200JSONResponse(out), rows.Err()
}

const rankThreshold = 3

// This predicate is only applied to pupil responses. A teacher can add more recipients later.
var eligibleRoster = `(SELECT count(*) FROM task_recipients tr JOIN students pupil
 ON pupil.id=tr.student_id AND pupil.deleted_at IS NULL AND pupil.teacher_id=t.teacher_id
 WHERE tr.task_id=t.id)>=` + strconv.Itoa(rankThreshold)

var china = time.FixedZone("Asia/Shanghai", 8*3600)

// Membership is live. The newest class assignment controls the switch, including
// when off. A transfer never brings pre-transfer awards into the new class.
const weeklySQL = `
WITH chosen AS (
 SELECT t.group_id,t.rank_enabled FROM student_group_members me
 JOIN learning_tasks t ON t.group_id=me.group_id AND t.teacher_id=$2
 WHERE me.student_id=$1 AND t.weak_word_count IS NULL AND NOT t.legacy AND t.cancelled_at IS NULL
 ORDER BY t.assigned_at DESC,t.id LIMIT 1
), scores AS (
 SELECT s.id,s.display_name,
 count(*) FILTER(WHERE a.proven_at >= $3) words,
 count(*) FILTER(WHERE a.proven_at < $3 AND a.proven_at <= $4::timestamptz-interval '168 hours') previous
 FROM chosen c JOIN student_group_members m USING(group_id)
 JOIN students s ON s.id=m.student_id AND s.teacher_id=$2 AND s.deleted_at IS NULL
 LEFT JOIN leaf_awards a ON a.student_id=s.id AND a.proven_at>=greatest(m.created_at,$3::timestamptz-interval '168 hours') AND a.proven_at<=$4
 WHERE c.rank_enabled GROUP BY s.id
), ranked AS (
 SELECT *,rank() OVER(ORDER BY words DESC) place,row_number() OVER(ORDER BY words DESC,id) slot,
 count(*) FILTER(WHERE words>0) OVER() >= $5 opened FROM scores
)
SELECT display_name,words,place,slot,opened,id=$1,words-previous FROM ranked
WHERE id=$1 OR (opened AND slot<=3) ORDER BY slot`

func (s *Server) GetWeeklyRanking(ctx context.Context, _ api.GetWeeklyRankingRequestObject) (api.GetWeeklyRankingResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now().In(china)
	monday := time.Date(now.Year(), now.Month(), now.Day()-(int(now.Weekday())+6)%7, 0, 0, 0, 0, china)
	rows, err := s.pool.Query(ctx, weeklySQL, st.ID, st.TeacherID, monday, now, rankThreshold)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := api.WeeklyRanking{Threshold: rankThreshold, Top: []api.WeeklyScore{}}
	for rows.Next() {
		var score api.WeeklyScore
		var slot, delta int
		var mine bool
		if err := rows.Scan(&score.Nickname, &score.Words, &score.Place, &slot, &out.Visible, &mine, &delta); err != nil {
			return nil, err
		}
		out.RankEnabled = true
		if mine {
			out.MyWords = score.Words
			out.DeltaFromLastWeek = delta
			if out.Visible && score.Words > 0 {
				out.MyPlace = &score.Place
			}
		}
		if out.Visible && slot <= 3 {
			score.IsMe = mine
			out.Top = append(out.Top, score)
		}
	}
	return api.GetWeeklyRanking200JSONResponse(out), rows.Err()
}
