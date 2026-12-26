package httpapi_test

import (
	"crypto/sha256"
	"os"
	"testing"
	"time"
)

// Run with GROWTH_LOAD=1 on an isolated PostgreSQL instance.
func TestOverviewYear(t *testing.T) {
	if os.Getenv("GROWTH_LOAD") == "" {
		t.Skip("year scale")
	}
	e := setupWithTimezone(t, "../../../content", nil, "Asia/Shanghai")
	e.setNow(time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC))
	e.createTeacher("year", "year-pass")
	c := e.client()
	c.loginTeacher("year", "year-pass")
	_, err := e.pool.Exec(t.Context(), `
 CREATE TEMP TABLE cohort AS SELECT i,md5('g'||i)::uuid gid,id teacher FROM teachers CROSS JOIN generate_series(1,3)i;
 INSERT INTO student_groups(id,teacher_id,name) SELECT gid,teacher,'group'||i FROM cohort;
 CREATE TEMP TABLE pupils AS SELECT gid,teacher,md5('s'||((i-1)*40+n))::uuid sid,(i-1)*40+n AS num FROM cohort CROSS JOIN generate_series(1,40)n;
 INSERT INTO students(id,teacher_id,student_number,display_name,password_hash,textbook_id)
 SELECT sid,teacher,'demo'||num,'demo'||num,'disabled','demo' FROM pupils;
 INSERT INTO student_group_members(group_id,student_id) SELECT gid,sid FROM pupils;
 CREATE TEMP TABLE tasks AS SELECT md5('t'||(i*100+n))::uuid tid,gid,teacher,'u'||(n%16) unit,
 '2026-11-30 00:00Z'::timestamptz - n*interval '10 days' d FROM cohort CROSS JOIN generate_series(0,35)n;
 INSERT INTO learning_tasks(id,teacher_id,group_id,group_name,assigned_at,due_at)
 SELECT tid,teacher,gid,'demo',d,d+interval '7 days' FROM tasks;
 INSERT INTO task_recipients(task_id,student_id,assigned_at) SELECT tid,sid,d FROM tasks JOIN pupils USING(gid);
 INSERT INTO task_modules(task_id,unit_id,module,ordinal,version,word_ids)
 SELECT tid,unit,'learn',1,'v',ARRAY(SELECT 'w'||w FROM generate_series(1,13)w) FROM tasks;
 INSERT INTO attempts(id,student_id,word_id,unit_id,context,activity,correct,client_ts)
 SELECT gen_random_uuid(),sid,'w'||w,unit,ctx,act,(num+w)%5<>0,d+interval '1 hour'
 FROM tasks JOIN pupils USING(gid) CROSS JOIN generate_series(1,13)w
 CROSS JOIN (VALUES('learn','S5_spell'),('unit_quiz','MC_word_meaning')) AS a(ctx,act);
 ANALYZE attempts; ANALYZE students; ANALYZE task_modules; ANALYZE task_recipients; ANALYZE learning_tasks;`)
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"tasks", "tasks?scope=all", "tasks?scope=all", "tasks?scope=all"} {
		start := time.Now()
		r := c.get(v1 + path)
		want(t, r, 200, "year")
		t.Logf("%s %d %v %x", path, len(r.raw), time.Since(start), sha256.Sum256([]byte(r.raw)))
		wantTasks := 108
		if path == "tasks" {
			wantTasks = 3
		}
		if len(r.body["tasks"].([]any)) != wantTasks {
			t.Fatal("task count")
		}
		for _, entry := range r.body["tasks"].([]any) {
			card := entry.(map[string]any)
			if card["done"] != float64(40) || card["accuracy"] != float64(80) {
				t.Fatal(card)
			}
		}
	}
}
