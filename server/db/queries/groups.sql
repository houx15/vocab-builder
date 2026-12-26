-- name: ListGroupsForTeacher :many
SELECT g.*, (SELECT count(*) FROM student_group_members m JOIN students s ON s.id = m.student_id
             WHERE m.group_id = g.id AND s.deleted_at IS NULL)::int AS member_count
FROM student_groups g
WHERE g.teacher_id = $1
ORDER BY g.created_at, g.name;

-- name: GetGroupForTeacher :one
-- Ownership-scoped: returns no row for another teacher's group.
SELECT g.*, (SELECT count(*) FROM student_group_members m JOIN students s ON s.id = m.student_id
             WHERE m.group_id = g.id AND s.deleted_at IS NULL)::int AS member_count
FROM student_groups g
WHERE g.id = $1 AND g.teacher_id = $2;

-- name: CreateGroup :one
INSERT INTO student_groups (id, teacher_id, name) VALUES ($1, $2, $3) RETURNING *;

-- name: RenameGroup :execrows
UPDATE student_groups SET name = $3 WHERE id = $1 AND teacher_id = $2;

-- name: DeleteGroup :execrows
DELETE FROM student_groups WHERE id = $1 AND teacher_id = $2;

-- name: AddGroupMember :exec
INSERT INTO student_group_members (group_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING;

-- name: RemoveGroupMember :exec
DELETE FROM student_group_members WHERE group_id = $1 AND student_id = $2;

-- name: RemoveObsoleteMemberships :exec
DELETE FROM student_group_members WHERE student_id = $1 AND NOT (group_id = ANY(coalesce(sqlc.arg(keep_ids)::uuid[], ARRAY[]::uuid[])));

-- name: ListGroupMembershipsForTeacher :many
SELECT m.group_id, m.student_id FROM student_group_members m
JOIN student_groups g ON g.id = m.group_id
WHERE g.teacher_id = $1
ORDER BY g.created_at, g.name;
