package httpapi

import (
	"context"
	"github.com/google/uuid"
	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
	"github.com/jackc/pgx/v5"
	"sort"
	"strings"
)

type readerBooks struct {
	ID             uuid.UUID
	Name, Textbook string
	Books          []string
}

func bookSet(readers []readerBooks) api.CommonResult {
	out := api.CommonResult{BookIds: []string{}, Missing: []api.BookGap{}}
	counts := map[string]int{}
	sameEdition := true
	for _, p := range readers {
		if p.Textbook != readers[0].Textbook {
			sameEdition = false
		}
		for _, b := range p.Books {
			counts[b]++
		}
	}
	all := []string{}
	for b, n := range counts {
		all = append(all, b)
		if sameEdition && n == len(readers) {
			out.BookIds = append(out.BookIds, b)
		}
	}
	sort.Strings(all)
	sort.Strings(out.BookIds)
	out.Missing = missingBooks(readers, all)
	return out
}
func missingBooks(readers []readerBooks, books []string) []api.BookGap {
	gaps := []api.BookGap{}
	for _, p := range readers {
		have := map[string]bool{}
		for _, b := range p.Books {
			have[b] = true
		}
		g := api.BookGap{StudentId: p.ID, Name: p.Name}
		for _, b := range books {
			if !have[b] {
				g.BookIds = append(g.BookIds, b)
			}
		}
		if len(g.BookIds) > 0 || len(books) == 0 && len(p.Books) == 0 {
			gaps = append(gaps, g)
		}
	}
	return gaps
}
func (s *Server) classGap(gaps []api.BookGap) *HTTPError {
	e := s.gapError(gaps)
	if len(gaps) > 0 {
		e.Message = "全班需要开通同一册教材。" + e.Message
	}
	return e
}
func (s *Server) gapError(gaps []api.BookGap) *HTTPError {
	e := &HTTPError{Status: 409, Code: "no_common_book"}
	names := map[string]string{}
	for _, id := range s.content.TextbookIDs() {
		tb, _ := s.content.Textbook(id)
		for _, b := range tb.Books() {
			names[b.ID] = b.Name
		}
	}
	var reasons []string
	for _, g := range gaps {
		var books []string
		for _, id := range g.BookIds {
			if name := names[id]; name != "" {
				books = append(books, name)
			}
		}
		message := g.Name + " 未开通" + strings.Join(books, "、")
		if len(books) == 0 {
			message += "教材"
		}
		reasons = append(reasons, message)
		e.Fields = append(e.Fields, api.FieldError{Field: "students." + g.StudentId.String(), Code: "missing_books", Message: message})
	}
	e.Message = strings.Join(reasons, "；")
	if len(gaps) == 0 {
		e.Message = "班级没有共同教材"

	}
	e.Message += "。请到「学生」开通教材。"
	return e
}
func (s *Server) readBooks(ctx context.Context, q *db.Queries, students []db.Student) ([]readerBooks, error) {
	if len(students) == 0 {
		return []readerBooks{}, nil
	}
	grants, err := q.ListBookGrantsForTeacher(ctx, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	byPupil := map[uuid.UUID][]string{}
	for _, g := range grants {
		if !s.content.VisibleBook(g.BookID) {
			continue
		}
		byPupil[g.StudentID] = append(byPupil[g.StudentID], g.BookID)
	}
	out := make([]readerBooks, 0, len(students))
	for _, st := range students {
		out = append(out, readerBooks{ID: st.ID, Name: st.DisplayName, Textbook: st.TextbookID, Books: byPupil[st.ID]})
	}
	return out, nil
}
func (s *Server) CommonBooks(ctx context.Context, req api.CommonBooksRequestObject) (api.CommonBooksResponseObject, error) {
	sts, err := s.ownStudents(ctx, req.Body.StudentIds)
	if err != nil {
		return nil, err
	}
	rows, err := s.readBooks(ctx, s.q, sts)
	if err != nil {
		return nil, err
	}
	return api.CommonBooks200JSONResponse(bookSet(rows)), nil
}

// Serialise roster and withdrawal checks within a teacher only. A legacy
// class without a shared edition may still lose members or gain grants.
func teacherLock(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, "SELECT id FROM teachers WHERE id=$1 FOR NO KEY UPDATE", mustTeacher(ctx))
	return err
}
func (s *Server) classBooks(ctx context.Context, q db.DBTX) (map[uuid.UUID][]readerBooks, error) {
	rows, err := q.Query(ctx, `SELECT m.group_id,s.id,s.display_name,s.textbook_id,coalesce(array_agg(b.book_id ORDER BY b.book_id) FILTER(WHERE b.book_id IS NOT NULL),'{}')
 FROM student_group_members m JOIN students s ON s.id=m.student_id JOIN student_groups g ON g.id=m.group_id
 LEFT JOIN book_grants b ON b.student_id=s.id
 WHERE s.teacher_id=$1 AND g.teacher_id=$1 AND s.deleted_at IS NULL GROUP BY m.group_id,s.id ORDER BY m.group_id,s.id`, mustTeacher(ctx))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := map[uuid.UUID][]readerBooks{}
	for rows.Next() {
		var group uuid.UUID
		var p readerBooks
		if err := rows.Scan(&group, &p.ID, &p.Name, &p.Textbook, &p.Books); err != nil {
			return nil, err
		}
		books := p.Books[:0]
		for _, id := range p.Books {
			if s.content.VisibleBook(id) {
				books = append(books, id)
			}
		}
		p.Books = books
		groups[group] = append(groups[group], p)
	}
	return groups, rows.Err()
}
func (s *Server) membershipTx(ctx context.Context, fn func(*db.Queries) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := teacherLock(ctx, tx); err != nil {
			return err
		}
		before, err := s.classBooks(ctx, tx)
		if err != nil {
			return err
		}
		if err := fn(db.New(tx)); err != nil {
			return err
		}
		after, err := s.classBooks(ctx, tx)
		if err != nil {
			return err
		}
		for id, people := range after {
			old := map[uuid.UUID]bool{}
			for _, p := range before[id] {
				old[p.ID] = true
			}
			for _, p := range people {
				if !old[p.ID] {
					if common := bookSet(people); len(common.BookIds) == 0 {
						return s.classGap(common.Missing)
					}
					break
				}
			}
		}
		return nil
	})
}
func (s *Server) checkWithdrawal(ctx context.Context, tx pgx.Tx, effects []api.RevocationEffect) error {
	groups, err := s.classBooks(ctx, tx)
	if err != nil {
		return err
	}
	lost := map[uuid.UUID]map[string]bool{}
	for _, e := range effects {
		if e.LosesAccess {
			if lost[e.StudentId] == nil {
				lost[e.StudentId] = map[string]bool{}
			}
			lost[e.StudentId][e.BookId] = true
		}
	}
	for _, ps := range groups {
		if len(bookSet(ps).BookIds) == 0 {
			continue
		}
		changed := false
		for i, p := range ps {
			if lost[p.ID] != nil {
				changed = true
				ps[i].Books = nil
				for _, b := range p.Books {
					if !lost[p.ID][b] {
						ps[i].Books = append(ps[i].Books, b)
					}
				}
			}
		}
		if changed {
			if c := bookSet(ps); len(c.BookIds) == 0 {
				return s.classGap(c.Missing)
			}
		}
	}
	return nil
}

func (s *Server) withBookAccess(ctx context.Context, students []db.Student, book string, fn func(*db.Queries) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := teacherLock(ctx, tx); err != nil {
			return err
		}
		q := db.New(tx)
		readers, err := s.readBooks(ctx, q, students)
		if err != nil {
			return err
		}
		if gaps := missingBooks(readers, []string{book}); len(gaps) > 0 {
			return s.gapError(gaps)
		}
		return fn(q)
	})
}
