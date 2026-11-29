-- name: InsertCredentialBatch :one
INSERT INTO credential_batches (id, teacher_id, ciphertext, nonce, expires_at)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetCredentialBatch :one
SELECT * FROM credential_batches WHERE id = $1 AND teacher_id = $2;

-- name: GetLatestCredentialBatch :one
SELECT * FROM credential_batches WHERE teacher_id = $1 ORDER BY created_at DESC LIMIT 1;

-- name: DeleteExpiredCredentialBatches :execrows
DELETE FROM credential_batches WHERE expires_at <= now();

-- name: DeleteCredentialBatch :exec
DELETE FROM credential_batches WHERE id = $1;
