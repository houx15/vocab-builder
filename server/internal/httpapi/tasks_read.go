package httpapi

import (
	"context"
	"encoding/json"
	"sort"
	"time"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// Both dashboards use the same roster and cutoffs. First answers are ordered by
// occurrence, not arrival. Retries, spacing reviews and quiz relearning are excluded.
var selectedTasks = taskSelection("")

const gradedAnswer = "((context='learn' AND activity='S5_spell') OR (context='unit_quiz' AND activity IN ('MC_listen_spelling','MC_meaning_word','MC_word_meaning')))"

// A partial overlap keeps the surviving assignment. With no overlap, keep
// a genuinely completed roster, otherwise use today's words in pack order.
// Use the same answer criteria and time window as firstAnswers below.
func requiredWordsSQL(catalog, until string) string {
	return `CASE WHEN m.module='learn' AND ` + catalog + `::jsonb ? m.unit_id THEN
 COALESCE(NULLIF(ARRAY(SELECT w FROM unnest(m.word_ids) w WHERE (` + catalog + `::jsonb -> m.unit_id) ? w), '{}'),
 CASE WHEN (SELECT count(DISTINCT (word_id, context)) FROM attempts
   WHERE student_id=r.student_id AND unit_id=m.unit_id AND word_id=ANY(m.word_ids)
   AND client_ts>=r.assigned_at AND (` + until + ` IS NULL OR client_ts<` + until + `)
   AND ` + gradedAnswer + `) = 2*cardinality(m.word_ids)
 THEN m.word_ids ELSE ARRAY(SELECT jsonb_array_elements_text(` + catalog + `::jsonb -> m.unit_id)) END)
 ELSE m.word_ids END`
}

// Reports include prior work as well as the required words, without counting
// a word twice if it appears in both editions.
var reportWordsSQL = `SELECT DISTINCT m.unit_id, unnest(m.word_ids || (` + requiredWordsSQL("$3", "t.cancelled_at") + `)) AS id
 FROM task_modules m JOIN learning_tasks t ON t.id=m.task_id
 JOIN task_recipients r ON r.task_id=t.id AND r.student_id=$2
 WHERE m.task_id=$1 AND m.module='learn'`

func taskSelection(filter string) string {
	return `
WITH selected AS (
 SELECT t.id,t.group_id,t.group_name,t.assigned_at,t.due_at,t.cancelled_at,t.rank_enabled AND (NOT $8 OR ` + eligibleRoster + `) AS rank_enabled,t.weak_word_count,t.legacy,t.pace,t.shuffle,t.note,r.note AS pupil_note,
 r.student_id,r.assigned_at AS received,s.display_name,m.unit_id,m.module,m.ordinal,m.word_ids,m.version,
 ` + requiredWordsSQL("$10", "least(t.cancelled_at,$5::timestamptz)") + ` required_words,
 least(t.cancelled_at,$5::timestamptz) AS until
 FROM learning_tasks t JOIN task_recipients r ON r.task_id=t.id
 JOIN students s ON s.id=r.student_id AND s.teacher_id=t.teacher_id AND s.deleted_at IS NULL
 JOIN LATERAL (
  SELECT unit_id,module,ordinal,word_ids,version FROM task_modules WHERE task_id=t.id
  UNION ALL
  -- Anchor the single paper once, even if it spans several units.
  SELECT p.unit_id,'dictate',0,ARRAY(SELECT w->>'wordId' FROM jsonb_array_elements(d.words) w),'personal'
  FROM task_papers p JOIN dictations d ON d.id=p.dictation_id
  WHERE t.weak_word_count IS NOT NULL AND p.task_id=t.id AND p.student_id=r.student_id
    AND p.unit_id=d.words->0->>'unitId'
 ) m ON true
 WHERE t.teacher_id=$1 ` + filter + ` AND ($2::uuid IS NULL OR t.id=$2) AND ($3::uuid IS NULL OR r.student_id=$3)
 AND ($4::timestamptz IS NULL OR coalesce(t.due_at,'infinity')>$4 AND coalesce(t.cancelled_at,'infinity')>$4)
 AND ($5::timestamptz IS NULL OR r.assigned_at<$5)
 AND (NOT $6 OR t.cancelled_at IS NULL AND (t.due_at IS NULL OR t.due_at>$7))
 AND (NOT $8 OR t.cancelled_at IS NULL) AND ($9::uuid IS NULL OR t.group_id=$9)
)
`

}

const firstAnswers = `  SELECT DISTINCT ON (word_id,context) word_id,context,client_ts,correct,id,response_ms,answer,word_id=ANY(b.required_words) AS required
  FROM attempts WHERE b.module='learn' AND student_id=b.student_id AND unit_id=b.unit_id
  AND (word_id=ANY(b.word_ids) OR word_id=ANY(b.required_words) OR b.legacy) AND client_ts>=b.received AND (b.until IS NULL OR client_ts<b.until)
  AND ` + gradedAnswer + `
  ORDER BY word_id,context,client_ts,server_ts,id
`

// Withdrawal closes submissions. Only an explicit historical report cutoff
// can hide a later grade for work that was handed in on time.
const creditedPapers = ` FROM task_papers own
 JOIN dictations paper ON paper.id=own.dictation_id
 CROSS JOIN LATERAL (
  SELECT paper.id,
   CASE WHEN b.until IS NULL OR paper.submitted_at<b.until THEN paper.submitted_at END submitted_at,
   CASE WHEN ($5::timestamptz IS NULL OR paper.published_at<$5) AND NOT paper.verdicts @> '[{"spelling":"unclear"}]' THEN paper.published_at END published_at,
   CASE WHEN (paper.published_at IS NOT NULL OR paper.partial_marks IS NOT NULL) AND ($5::timestamptz IS NULL OR coalesce(paper.published_at,paper.submitted_at)<$5)
    AND (b.until IS NULL OR paper.submitted_at<b.until)
   THEN (SELECT jsonb_agg(jsonb_build_object('id',paper.id::text||':'||n,'unit',paper.words->(n::int-1)->>'unitId','word',paper.words->(n::int-1)->>'wordId','correct',v.value->>'spelling'='correct')) FROM jsonb_array_elements(CASE WHEN paper.published_at IS NULL THEN paper.partial_marks ELSE paper.verdicts END) WITH ORDINALITY AS v(value,n) WHERE v.value->>'spelling'<>'unclear') END answers
 ) d
 WHERE b.module='dictate' AND own.task_id=b.id AND own.student_id=b.student_id AND own.unit_id=b.unit_id
`

// Both list and detail include partial listening and active time, even
// before the first graded answer or completion receipt.
const partialEvidence = `
 (SELECT count(*) FROM task_sentence_plays x WHERE b.module='read' AND x.task_id=b.id AND x.student_id=b.student_id AND x.unit_id=b.unit_id AND (b.until IS NULL OR x.played_at<b.until)),
 (SELECT max(total) FROM task_sentence_plays x WHERE b.module='read' AND x.task_id=b.id AND x.student_id=b.student_id AND x.unit_id=b.unit_id AND (b.until IS NULL OR x.played_at<b.until)),
 EXISTS(SELECT FROM study_intervals i WHERE i.task_id=b.id AND i.student_id=b.student_id AND i.part=b.module AND (i.unit_id=b.unit_id OR i.unit_id IS NULL OR (b.module='dictate' AND EXISTS(SELECT FROM task_papers tp WHERE tp.task_id=b.id AND tp.student_id=b.student_id AND tp.unit_id=b.unit_id AND tp.dictation_id::text=i.unit_id))) AND (b.until IS NULL OR i.start_at<b.until))
 OR EXISTS(SELECT FROM attempts a WHERE b.module='learn' AND a.student_id=b.student_id AND a.unit_id=b.unit_id AND (a.word_id=ANY(b.word_ids) OR a.word_id=ANY(b.required_words)) AND a.context IN ('learn','unit_quiz','group_quiz','relearn') AND a.client_ts>=b.received AND (b.until IS NULL OR a.client_ts<b.until))`

func moduleStarted(finished *time.Time, submitted, answers, heard int, active bool) bool {
	return finished != nil || submitted > 0 || answers > 0 || heard > 0 || active
}

var boardSQL = selectedTasks + `SELECT b.id,b.group_id,b.group_name,b.assigned_at,b.due_at,b.cancelled_at,b.rank_enabled,b.weak_word_count,b.pace,b.shuffle,b.note,b.pupil_note,
 b.student_id,b.received,b.display_name,b.unit_id,b.module,b.legacy,
 ` + partialEvidence + `, b.required_words,up.completed_at,rr.at,rp.position,
 a.spelled,a.answered,a.correct,a.finished,a.answers,a.spelled_words,a.quizzed_words,
 p.ids,p.submitted,p.marked,p.finished,p.pending,p.answers,p.next_paper,
 (SELECT array_agg(jsonb_build_array(l.student_id,l.spelling,l.meaning)::text) FROM leaf_awards l WHERE
 (b.module='learn' OR (b.module='dictate' AND NOT EXISTS (SELECT 1 FROM task_modules lm WHERE lm.task_id=b.id AND lm.unit_id=b.unit_id AND lm.module='learn'))) AND l.student_id=b.student_id AND (b.weak_word_count IS NULL AND l.unit_id=b.unit_id OR b.weak_word_count IS NOT NULL AND EXISTS(
 SELECT FROM task_papers x JOIN dictations dx ON x.dictation_id=dx.id CROSS JOIN LATERAL jsonb_array_elements(dx.words) w
 WHERE x.task_id=b.id AND x.student_id=b.student_id AND x.unit_id=l.unit_id AND coalesce($11::jsonb->>(w->>'wordId'),w->>'zh')=l.meaning AND l.spelling=btrim(regexp_replace(lower(translate(btrim(regexp_replace(normalize(w->>'text', NFKC),
       '[[:space:]]+', ' ', 'g')), '’‘´'||chr(96), repeat(chr(39),4))), '[.]$', '')))) AND l.earned_at>=b.received AND ($5::timestamptz IS NULL OR l.earned_at<$5)
 AND (b.cancelled_at IS NULL OR l.earned_at<b.cancelled_at OR EXISTS (
 SELECT 1 FROM task_papers tp JOIN dictations dp ON dp.id=tp.dictation_id
 WHERE tp.task_id=b.id AND tp.student_id=b.student_id AND tp.unit_id=b.unit_id
 AND dp.submitted_at<b.cancelled_at AND dp.published_at=l.earned_at)))
FROM selected b
LEFT JOIN task_positions rp ON $8 AND rp.task_id=b.id AND rp.student_id=b.student_id AND rp.unit_id=b.unit_id
LEFT JOIN unit_progress up ON b.legacy AND up.student_id=b.student_id AND up.unit_id=b.unit_id
LEFT JOIN LATERAL (
 SELECT min(occurred_at) AS at FROM reading_receipts
 WHERE student_id=b.student_id AND unit_id=b.unit_id AND occurred_at>=b.received AND (b.until IS NULL OR occurred_at<b.until)
) rr ON true
LEFT JOIN LATERAL (
 SELECT count(*) FILTER(WHERE required AND context='learn') spelled,
 count(*) FILTER(WHERE required AND context='unit_quiz') answered,
 count(*) FILTER(WHERE required AND context='unit_quiz' AND correct) correct,
 max(client_ts) FILTER(WHERE required) finished,jsonb_agg(jsonb_build_object('id',id,'word',word_id,'correct',correct,'ms',response_ms,
 'answer',CASE WHEN context='learn' AND NOT correct THEN answer END)) answers,
 array_agg(word_id) FILTER(WHERE required AND context='learn') spelled_words,
 array_agg(word_id) FILTER(WHERE required AND context='unit_quiz') quizzed_words
 FROM (
` + firstAnswers + ` ) first_answers
) a ON true
LEFT JOIN LATERAL (
 SELECT array_agg(d.id ORDER BY own.part) ids,count(d.submitted_at) submitted,count(d.published_at) marked,
 max(d.submitted_at) finished,array_agg(d.id) FILTER(WHERE d.submitted_at IS NOT NULL AND d.published_at IS NULL) pending,
 array_agg(d.answers::text) FILTER(WHERE d.answers IS NOT NULL) answers,
 (array_agg(d.id ORDER BY own.part) FILTER(WHERE d.submitted_at IS NULL))[1] next_paper
` + creditedPapers + `) p ON true
ORDER BY b.assigned_at DESC,b.id,b.student_id,b.ordinal`

type taskFilter struct {
	ids                  []uuid.UUID
	teacher              uuid.UUID
	task, student, group *uuid.UUID
	from, to             *string
	active, studentView  bool
}

func (s *Server) taskDates(f taskFilter) (*time.Time, *time.Time, error) {
	var from, to *time.Time
	if f.from != nil {
		d, err := localDay(*f.from, s.mp.Location)
		if err != nil {
			return nil, nil, err
		}
		from = &d
	}
	if f.to != nil {
		d, err := localDay(*f.to, s.mp.Location)
		if err != nil {
			return nil, nil, err
		}
		d = d.AddDate(0, 0, 1)
		to = &d
	}
	if from != nil && to != nil && !from.Before(*to) {
		return nil, nil, errBadRequest("请核对日期范围。")
	}
	return from, to, nil
}

func (s *Server) taskBoard(ctx context.Context, f taskFilter) (api.TaskBoard, error) {
	out := api.TaskBoard{Timezone: s.mp.Location.String(), Tasks: []api.LearningTask{}}
	from, to, err := s.taskDates(f)
	if err != nil {
		return out, err
	}
	rows, err := s.pool.Query(ctx, boardSQL, f.teacher, f.task, f.student, from, to, f.active, s.now(), f.studentView, f.group, s.content.RevisedUnits(), s.content.LeafMeanings())
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var t *api.LearningTask
	var r *api.TaskRecipient
	var taskStats, pupilStats *studyTotals
	boardStats := newTotals()
	out.CheckedIn = []uuid.UUID{}
	out.Inactive = []uuid.UUID{}
	finishPupil := func() {
		if r != nil {
			r.Stats = pupilStats.summary()
		}
	}
	finishTask := func() {
		if t != nil {
			t.Stats = taskStats.summary()
			// The class brief and detail show pupil counts. Preserve error-count
			// ordering for ties and for the attempt-based overview.
			wrong := t.Stats.WrongWords
			sort.SliceStable(wrong, func(i, j int) bool {
				return len(wrong[i].StudentIds) > len(wrong[j].StudentIds)
			})
			t.Mistakes = wrong[:min(10, len(wrong))]
		}
	}
	for rows.Next() {
		var task api.LearningTask
		var who api.TaskRecipient
		item := api.ModuleResult{PendingMark: []uuid.UUID{}, DictationIds: []uuid.UUID{}}
		var legacy bool
		var wordIDs, spelledWords, quizzedWords []string
		var heard int
		var active bool
		var spell, answered, correct, submitted, marked int
		var prior, read, learned, handed *time.Time
		var answers []answerEvent
		var paperAnswers []string
		var leaves []string
		var papers, pending []uuid.UUID
		var nextPaper *uuid.UUID
		err = rows.Scan(&task.Id, &task.GroupId, &task.GroupName, &task.AssignedAt, &task.DueAt, &task.CancelledAt, &task.RankEnabled, &task.WeakWordCount, &task.Pace, &task.Shuffle, &task.Note, &who.Note,
			&who.StudentId, &who.AssignedAt, &who.Nickname, &item.UnitId, &item.Module, &legacy, &heard, &item.TurnTotal, &active, &wordIDs, &prior, &read, &item.Position,
			&spell, &answered, &correct, &learned, &answers, &spelledWords, &quizzedWords, &papers, &submitted, &marked, &handed, &pending, &paperAnswers, &nextPaper, &leaves)
		size := len(wordIDs)
		if err != nil {
			return out, err
		}
		if t == nil || t.Id != task.Id {
			finishPupil()
			finishTask()
			taskStats = newTotals()
			task.RankThreshold = rankThreshold
			task.PendingMark = []uuid.UUID{}
			task.Behind = []uuid.UUID{}
			task.Mistakes = []api.TaskMistake{}
			out.Tasks = append(out.Tasks, task)
			t = &out.Tasks[len(out.Tasks)-1]
			r = nil
		}
		if r == nil || r.StudentId != who.StudentId {
			finishPupil()
			pupilStats = newTotals()
			t.Recipients = append(t.Recipients, who)
			r = &t.Recipients[len(t.Recipients)-1]
		}
		switch {
		case legacy:
			item.Total = 1
			if prior != nil && (to == nil || prior.Before(*to)) && (t.CancelledAt == nil || prior.Before(*t.CancelledAt)) {
				item.Done = 1
				item.CompletedAt = prior
			}
		case item.Module == "read":
			item.Total = 1
			if read != nil {
				item.Done = 1
				item.CompletedAt = read
			}
		case item.Module == "learn":
			item.Total = size
			item.Done = spell
			sDone, qDone := spell, answered
			item.SpellDone = &sDone
			item.QuizDone = &qDone
			spelledSet := make(map[string]struct{}, len(spelledWords))
			for _, w := range spelledWords {
				spelledSet[w] = struct{}{}
			}
			quizzedSet := make(map[string]struct{}, len(quizzedWords))
			for _, w := range quizzedWords {
				quizzedSet[w] = struct{}{}
			}
			missingSpell := make([]string, 0, max(0, size-spell))
			missingQuiz := make([]string, 0, max(0, size-answered))
			for _, w := range wordIDs {
				if _, ok := spelledSet[w]; !ok {
					missingSpell = append(missingSpell, w)
				}
				if _, ok := quizzedSet[w]; !ok {
					missingQuiz = append(missingQuiz, w)
				}
			}
			item.MissingSpellWords = &missingSpell
			item.MissingQuizWords = &missingQuiz
			if size > 0 && answered == size {
				pct := 100 * float64(correct) / float64(size)
				item.Accuracy = &pct
			}
			if spell == size && answered == size {
				item.CompletedAt = learned
			}
		case item.Module == "dictate":
			item.Total = len(papers)
			item.Done = submitted
			item.DictationIds = append(item.DictationIds, papers...)
			item.NextDictationId = nextPaper
			if submitted == item.Total && item.Total > 0 {
				item.CompletedAt = handed
				item.Marked = marked == item.Total
			}
			item.PendingMark = append(item.PendingMark, pending...)
			t.PendingMark = append(t.PendingMark, pending...)
			for _, raw := range paperAnswers {
				var paper []answerEvent
				if err := json.Unmarshal([]byte(raw), &paper); err != nil {
					return out, err
				}
				answers = append(answers, paper...)
			}
		}
		totals := newTotals()
		for _, sum := range []*studyTotals{totals, pupilStats, taskStats, boardStats} {
			for _, leaf := range leaves {
				sum.leaves[leaf] = true
			}
			for _, event := range answers {
				sum.add(s, item.UnitId, who.StudentId, event)
			}
		}
		item.Stats = totals.summary()
		if item.Module == "dictate" {
			item.Accuracy = item.Stats.Accuracy
		}
		if heard > 0 {
			item.Heard = &heard
		}
		started := moduleStarted(item.CompletedAt, submitted, len(answers), heard, active)
		item.Started = &started
		r.Items = append(r.Items, item)
	}
	if err = rows.Err(); err != nil {
		return out, err
	}
	finishPupil()
	finishTask()
	out.Stats = boardStats.summary()
	out.WeakWords = out.Stats.WrongWords
	for i := range out.Tasks {
		t = &out.Tasks[i]
		t.Total = len(t.Recipients)
		for _, who := range t.Recipients {
			done := true
			for _, it := range who.Items {
				if it.CompletedAt == nil {
					done = false
					break
				}
			}
			if done {
				t.Done++
			} else {
				t.Behind = append(t.Behind, who.StudentId)
			}
		}
	}
	return out, nil
}

func (s *Server) teacherTask(ctx context.Context, id uuid.UUID, student *uuid.UUID) (api.LearningTask, error) {
	board, err := s.taskBoard(ctx, taskFilter{teacher: mustTeacher(ctx), task: &id, student: student})
	if err != nil {
		return api.LearningTask{}, err
	}
	if len(board.Tasks) == 0 {
		return api.LearningTask{}, errNotFound("任务")
	}
	return board.Tasks[0], nil
}

func (s *Server) ListTasks(ctx context.Context, req api.ListTasksRequestObject) (api.ListTasksResponseObject, error) {
	p := req.Params
	if p.GroupId != nil {
		if _, err := s.ownGroup(ctx, *p.GroupId); err != nil {
			return nil, err
		}
	}
	var board api.TaskOverview
	var err error
	if p.View != nil || p.Limit != nil || p.Cursor != nil || p.StudentId != nil || p.AssignedFrom != nil || p.AssignedTo != nil || p.DueFrom != nil || p.DueTo != nil || p.Incomplete != nil {
		board, err = s.desk(ctx, p)
	} else {
		board, err = s.taskOverview(ctx, taskFilter{teacher: mustTeacher(ctx), group: p.GroupId, from: p.From, to: p.To, active: p.From == nil && p.To == nil && (p.Scope == nil || *p.Scope == "active")})
		if err == nil {
			err = s.attendance(ctx, &board)
		}
	}
	// Count the global queue once, including when the selected page has no tasks.
	if err == nil {
		err = s.pool.QueryRow(ctx, "SELECT count(*)"+teacherPapers+pendingPaper, mustTeacher(ctx)).Scan(&board.PendingMark)
	}
	return api.ListTasks200JSONResponse(board), err
}

func (s *Server) GetTask(ctx context.Context, req api.GetTaskRequestObject) (api.GetTaskResponseObject, error) {
	t, err := s.teacherTask(ctx, req.Id, nil)
	return api.GetTask200JSONResponse(t), err
}

func (s *Server) TaskReport(ctx context.Context, req api.TaskReportRequestObject) (api.TaskReportResponseObject, error) {
	t, err := s.teacherTask(ctx, req.Id, req.Params.StudentId)
	if err == nil && req.Params.StudentId != nil && len(t.Recipients) == 1 {
		err = s.personalSummary(ctx, &t)
	}
	return api.TaskReport200JSONResponse(t), err
}

func (s *Server) PupilReport(ctx context.Context, req api.PupilReportRequestObject) (api.PupilReportResponseObject, error) {
	if _, err := s.ownStudent(ctx, req.StudentId); err != nil {
		return nil, err
	}
	board, err := s.taskBoard(ctx, taskFilter{teacher: mustTeacher(ctx), student: &req.StudentId, from: req.Params.From, to: req.Params.To})
	return api.PupilReport200JSONResponse(board), err
}

func (s *Server) MyTasks(ctx context.Context, _ api.MyTasksRequestObject) (api.MyTasksResponseObject, error) {
	st, err := s.currentStudent(ctx)
	if err != nil {
		return nil, err
	}
	board, err := s.taskBoard(ctx, taskFilter{teacher: st.TeacherID, student: &st.ID, studentView: true})
	if err != nil {
		return nil, err
	}
	reviews, _, err := s.ensureDailyReview(ctx, st.ID, s.now())
	if err != nil {
		return nil, err
	}
	count := 0
	for _, review := range reviews {
		if review.CompletedAt == nil {
			count++
		}
	}
	board.ReviewCount = &count
	return api.MyTasks200JSONResponse(board), nil
}
