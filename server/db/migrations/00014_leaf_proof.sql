-- +goose Up
-- earned_at is immutable once awarded. proven_at is the first independent
-- evidence for the weekly board and may be absent for a self-checked leaf.
ALTER TABLE leaf_awards ADD COLUMN proven_at timestamptz;
UPDATE leaf_awards SET proven_at=earned_at WHERE NOT self_checked;

-- Older self-checks can already have later proof. The frozen paper supplies
-- the lexical identity, including word IDs for subsequent engine answers.
WITH words AS (
 SELECT d.student_id,d.submitted_at,coalesce(p.practice,false) AS practice,
        d.verdicts->(n::int-1)->>'spelling'='correct' AS correct,
        w->>'wordId' AS word_id,w->>'unitId' AS unit_id,w->>'zh' AS meaning,
        btrim(regexp_replace(lower(translate(btrim(regexp_replace(normalize(w->>'text', NFKC),
       '[[:space:]]+', ' ', 'g')), '’‘´`', repeat(chr(39),4))), '[.]$', '')) AS spelling
 FROM dictations d LEFT JOIN unit_papers p ON p.dictation_id=d.id
 CROSS JOIN LATERAL jsonb_array_elements(d.words) WITH ORDINALITY item(w,n)
 WHERE d.published_at IS NOT NULL
), proof AS (
 SELECT student_id,spelling,meaning,submitted_at AS at_time FROM words WHERE NOT practice AND correct
 UNION ALL
 SELECT w.student_id,w.spelling,w.meaning,a.client_ts FROM words w JOIN attempts a
 USING(student_id,unit_id,word_id) WHERE w.practice AND a.correct AND
 ((a.context IN ('learn','relearn') AND a.activity='S5_spell' AND a.hints_used=0)
  OR (a.context='review' AND a.activity IN ('S5_spell','MC_listen_spelling','MC_meaning_word','MC_word_meaning')))
), earliest AS (
 SELECT student_id,spelling,meaning,min(at_time) AS proven_at FROM proof GROUP BY 1,2,3
)
UPDATE leaf_awards l SET proven_at=e.proven_at FROM earliest e
 WHERE l.self_checked AND l.student_id=e.student_id AND l.spelling=e.spelling AND l.meaning=e.meaning;
CREATE INDEX leaf_awards_student_proven_idx ON leaf_awards(student_id,proven_at DESC) WHERE proven_at IS NOT NULL;

-- +goose Down
ALTER TABLE leaf_awards DROP COLUMN proven_at;
