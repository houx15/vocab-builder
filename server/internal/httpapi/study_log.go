package httpapi

import (
	"context"
	"encoding/json"
	"time"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Calendar membership uses the same event view as the garden. Count awards
// separately so that reviews, duplicate attempts and retries never mint words.
const calendarSQL = learningCalendar + `student_id=$1
), leaves AS (
 SELECT (earned_at AT TIME ZONE 'Asia/Shanghai')::date d,count(*) n FROM leaf_awards
 WHERE student_id=$1 AND earned_at>=$3 AND earned_at<$4 AND earned_at<=$2 GROUP BY 1
)
SELECT (SELECT count(*) FROM days),coalesce(json_agg(json_build_object(
 'date',d,'level','normal','leavesEarned',coalesce(n,0)) ORDER BY d),'[]')
 FROM days LEFT JOIN leaves USING(d)
 WHERE d>=($3::timestamptz AT TIME ZONE 'Asia/Shanghai')::date AND d<($4::timestamptz AT TIME ZONE 'Asia/Shanghai')::date`

const logSQL = `
WITH answers AS (
 SELECT (client_ts AT TIME ZONE 'Asia/Shanghai')::date d,unit_id,word_id,context,correct,
 row_number() OVER(PARTITION BY (client_ts AT TIME ZONE 'Asia/Shanghai')::date,unit_id,word_id,context ORDER BY client_ts,server_ts,id) seq
 FROM attempts WHERE student_id=$1 AND client_ts>=$2 AND client_ts<$3 AND client_ts<=$4
 AND (context<>'unit_quiz' OR activity IN ('MC_listen_spelling','MC_meaning_word','MC_word_meaning'))
 AND context NOT IN ('dictation','book_test') AND activity NOT IN ('S1_view','T2_view','FLASHCARD_self')
), first_quiz AS (
 SELECT unit_id, (max(client_ts) AT TIME ZONE 'Asia/Shanghai')::date d,
 count(*) n,count(*) FILTER(WHERE correct) correct
 FROM (SELECT DISTINCT ON (unit_id,word_id) unit_id,word_id,client_ts,correct
 FROM attempts WHERE student_id=$1 AND context='unit_quiz' AND client_ts<$3 AND client_ts<=$4 AND word_id IS NOT NULL
 AND activity IN ('MC_listen_spelling','MC_meaning_word','MC_word_meaning')
 ORDER BY unit_id,word_id,client_ts,server_ts,id) firsts
 GROUP BY unit_id HAVING max(client_ts)>=$2
), events AS (
 SELECT (occurred_at AT TIME ZONE 'Asia/Shanghai')::date d,
 jsonb_build_object('type','read','unitId',unit_id) ||
 CASE WHEN bool_or(complete) THEN '{}'::jsonb ELSE '{"status":"in_progress"}'::jsonb END event
 FROM (SELECT student_id,unit_id,occurred_at,true complete FROM reading_receipts
 UNION ALL SELECT student_id,unit_id,occurred_at,false FROM (` + heardEvents + `) h WHERE $5::boolean) readings
 WHERE student_id=$1 AND occurred_at>=$2 AND occurred_at<$3 AND occurred_at<=$4 GROUP BY 1,unit_id
 UNION ALL
 SELECT d,jsonb_build_object('type','learn','unitId',unit_id,'wordsLearned',count(distinct word_id),
 'quizTotal',count(*) FILTER(WHERE context='unit_quiz' AND seq=1 AND word_id IS NOT NULL),
 'quizCorrect',count(*) FILTER(WHERE context='unit_quiz' AND seq=1 AND word_id IS NOT NULL AND correct))
 FROM answers WHERE context NOT IN ('review','practice') GROUP BY d,unit_id
 UNION ALL
 SELECT d,jsonb_build_object('type','review','totalCount',count(*),'correctCount',count(*) FILTER(WHERE correct))
 FROM answers WHERE context IN ('review','practice') GROUP BY d
 UNION ALL
 SELECT (submitted_at AT TIME ZONE 'Asia/Shanghai')::date,jsonb_build_object(
 'type','dictation','dictationId',id,'unitId',u.unit_id,'totalCount',CASE WHEN published_at IS NULL THEN jsonb_array_length(words)
 ELSE (SELECT count(*) FROM jsonb_array_elements(verdicts) v WHERE v->>'spelling'<>'unclear') END,
 'status',CASE WHEN published_at IS NULL THEN 'submitted' ELSE 'published' END,
 'correctCount',CASE WHEN published_at IS NOT NULL THEN (SELECT count(*) FROM jsonb_array_elements(verdicts) v WHERE v->>'spelling'='correct') END,
 'wrongWords',CASE WHEN published_at IS NOT NULL THEN ARRAY(SELECT words->(i::int-1)->>'text' FROM jsonb_array_elements(verdicts) WITH ORDINALITY v(value,i) WHERE value->>'spelling' IN ('wrong','blank')) END)
 FROM (SELECT id, student_id, submitted_at, words,
 CASE WHEN published_at IS NULL THEN partial_marks ELSE verdicts END verdicts,
 coalesce(published_at,CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(partial_marks) v
 WHERE v->>'spelling'<>'unclear') THEN submitted_at END) published_at
 FROM dictations) d LEFT JOIN unit_papers u ON u.dictation_id=d.id
 WHERE d.student_id=$1 AND submitted_at>=$2 AND submitted_at<$3 AND submitted_at<=$4
 UNION ALL
 SELECT (completed_at AT TIME ZONE 'Asia/Shanghai')::date,jsonb_build_object('type','book_test','bookId',b.book_id,
 'testId',test_id,'correctCount',correct_count,'totalCount',total_count)
 FROM book_test_takers k JOIN book_tests b ON b.id=k.test_id
 WHERE student_id=$1 AND completed_at>=$2 AND completed_at<$3 AND completed_at<=$4
)
SELECT event||jsonb_build_object('date',e.d),q.n,q.correct FROM events e
 LEFT JOIN first_quiz q ON e.d=q.d AND event->>'type'='learn' AND event->>'unitId'=q.unit_id
 ORDER BY e.d DESC,event`

func (s *Server) GetStudyLog(ctx context.Context, req api.GetStudyLogRequestObject) (api.GetStudyLogResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	now := s.now().In(china)
	month := now.Format("2006-01")
	if req.Params.Month != nil {
		month = *req.Params.Month
	}
	start, err := time.ParseInLocation("2006-01", month, china)
	if err != nil || start.Year() < 1 || start.Year() > 9998 {
		return nil, errBadRequest("月份格式应为 YYYY-MM。")
	}
	end := start.AddDate(0, 1, 0)
	out := api.StudyLog{Month: month, Events: []api.StudyEvent{}}
	if err := s.pool.QueryRow(ctx, calendarSQL, st.ID, now, start, end).Scan(&out.TotalDays, &out.Days); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, logSQL, st.ID, start, end, now, req.Params.IncludePartial != nil && *req.Params.IncludePartial)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	milestones := map[string]bool{}
	for rows.Next() {
		var raw []byte
		var firstTotal, firstCorrect *int
		if err := rows.Scan(&raw, &firstTotal, &firstCorrect); err != nil {
			return nil, err
		}
		var e api.StudyEvent
		if err := json.Unmarshal(raw, &e); err != nil {
			return nil, err
		}
		if e.Type == "dictation" || e.Type == "book_test" {
			milestones[e.Date] = true
		}
		if e.QuizTotal != nil {
			// A first round may span midnight. Later full-day rounds also count,
			// but don't display a partial round as a completed quiz.
			u, ok := s.content.Unit(*e.UnitId)
			if ok && firstTotal != nil && *firstTotal == len(u.Words) {
				e.QuizTotal = firstTotal
				e.QuizCorrect = firstCorrect
			}
			if ok && *e.QuizTotal > 0 && *e.QuizTotal == len(u.Words) {
				milestones[e.Date] = true
			} else {
				e.QuizTotal = nil
				e.QuizCorrect = nil
			}
		}
		out.Events = append(out.Events, e)
	}
	for i, d := range out.Days {
		if milestones[d.Date] {
			out.Days[i].Level = "milestone"
		}
	}
	return api.GetStudyLog200JSONResponse(out), rows.Err()
}
