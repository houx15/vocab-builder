package httpapi

import (
	"context"
	"sort"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
)

// GetPupilHome consolidates the pupil home screen's data (home, garden, tasks, dictations,
// and active unit ranking) into ONE authenticated round-trip so polling stays light and
// task + ranking state are always atomically consistent (Codex 8 & 10).
func (s *Server) GetPupilHome(ctx context.Context, _ api.GetPupilHomeRequestObject) (api.GetPupilHomeResponseObject, error) {
	homeResp, err := s.GetStudentHome(ctx, api.GetStudentHomeRequestObject{})
	if err != nil {
		return nil, err
	}
	home := api.StudentHome(homeResp.(api.GetStudentHome200JSONResponse))

	gardenResp, err := s.GetGarden(ctx, api.GetGardenRequestObject{})
	if err != nil {
		return nil, err
	}
	garden := api.Garden(gardenResp.(api.GetGarden200JSONResponse))

	tasksResp, err := s.MyTasks(ctx, api.MyTasksRequestObject{})
	if err != nil {
		return nil, err
	}
	tasks := api.TaskBoard(tasksResp.(api.MyTasks200JSONResponse))

	dictResp, err := s.ListMyDictations(ctx, api.ListMyDictationsRequestObject{})
	if err != nil {
		return nil, err
	}
	dictList := api.DictationList(dictResp.(api.ListMyDictations200JSONResponse))
	dictations := dictList.Items
	if dictations == nil {
		dictations = []api.Dictation{}
	}

	weekly, err := s.GetWeeklyRanking(ctx, api.GetWeeklyRankingRequestObject{})
	if err != nil {
		return nil, err
	}
	bundle := api.PupilHomeBundle{
		WeeklyRanking: api.WeeklyRanking(weekly.(api.GetWeeklyRanking200JSONResponse)),
		Home:          home,
		Garden:        garden,
		Tasks:         tasks,
		Dictations:    dictations,
	}

	// Pick the same rank target as the client: active rank-enabled task (unfinished first, earliest due first).
	if targetTask, targetUnit, ok := pickRankingTarget(tasks.Tasks); ok {
		rankResp, err := s.GetTaskRanking(ctx, api.GetTaskRankingRequestObject{
			Id:     targetTask,
			UnitId: targetUnit,
		})
		if err != nil {
			return nil, err
		}
		r := api.TaskRanking(rankResp.(api.GetTaskRanking200JSONResponse))
		bundle.RankingTaskId = &targetTask
		bundle.RankingUnitId = &targetUnit
		bundle.Ranking = &r
	}

	return api.GetPupilHome200JSONResponse(bundle), nil
}

func pickRankingTarget(tasks []api.LearningTask) (uuid.UUID, string, bool) {
	type candidate struct {
		task api.LearningTask
		done bool
		due  int64
	}
	var list []candidate
	for _, t := range tasks {
		if t.CancelledAt != nil || !t.RankEnabled || len(t.Recipients) == 0 {
			continue
		}
		items := t.Recipients[0].Items
		done := len(items) > 0
		for _, it := range items {
			if it.CompletedAt == nil {
				done = false
				break
			}
		}
		due := int64(1<<62 - 1)
		if t.DueAt != nil {
			due = t.DueAt.UnixMilli()
		}
		list = append(list, candidate{task: t, done: done, due: due})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].done != list[j].done {
			return !list[i].done
		}
		if list[i].due != list[j].due {
			return list[i].due < list[j].due
		}
		return list[i].task.AssignedAt.After(list[j].task.AssignedAt)
	})
	for _, c := range list {
		items := c.task.Recipients[0].Items
		for _, it := range items {
			if it.Module == "learn" {
				return c.task.Id, it.UnitId, true
			}
		}

	}
	return uuid.Nil, "", false
}
