package httpapi

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"

	"github.com/google/uuid"

	"github.com/houx15/vocab-builder/server/internal/api"
	"github.com/houx15/vocab-builder/server/internal/db"
)

// Plaintext passwords exist only (a) in the response that created them and (b) in a
// short-lived, AES-GCM encrypted credential batch for printing account cards
// (SPEC 8.2/10.8, decisions.md #15). The key is derived from SIGNING_KEY.
func (s *Server) credentialKey() []byte {
	m := hmac.New(sha256.New, s.cfg.SigningKey)
	m.Write([]byte("credential-batches"))
	return m.Sum(nil)
}

// saveCredentialBatch stores new credentials for the teacher's sheet. While the previous batch is
// still valid, its entries are carried over (newer passwords replace older ones for the same
// student), so a teacher who adds students one by one or resets several passwords can still print
// one sheet with everyone (QA finding: only the very last student used to be printable).
func (s *Server) saveCredentialBatch(ctx context.Context, q *db.Queries, teacherID uuid.UUID, items []api.Credential) (uuid.UUID, error) {
	if prev, err := q.GetLatestCredentialBatch(ctx, teacherID); err == nil && prev.ExpiresAt.After(s.now()) {
		if old, err := s.openCredentialBatch(prev); err == nil {
			old, err = activeCredentials(ctx, q, teacherID, old)
			if err != nil {
				return uuid.Nil, err
			}
			fresh := map[uuid.UUID]bool{}
			for _, c := range items {
				fresh[c.StudentId] = true
			}
			merged := make([]api.Credential, 0, len(old)+len(items))
			for _, c := range old {
				if !fresh[c.StudentId] {
					merged = append(merged, c)
				}
			}
			items = append(merged, items...)
			if err := q.DeleteCredentialBatch(ctx, prev.ID); err != nil {
				return uuid.Nil, err
			}
		}
	}
	plain, err := json.Marshal(items)
	if err != nil {
		return uuid.Nil, err
	}
	block, err := aes.NewCipher(s.credentialKey())
	if err != nil {
		return uuid.Nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return uuid.Nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return uuid.Nil, err
	}
	id := uuid.New()
	// bind the ciphertext to its batch + teacher so rows can't be swapped
	aad := append(id[:], teacherID[:]...)
	ct := gcm.Seal(nil, nonce, plain, aad)
	_, err = q.InsertCredentialBatch(ctx, db.InsertCredentialBatchParams{
		ID: id, TeacherID: teacherID, Ciphertext: ct, Nonce: nonce, ExpiresAt: s.now().Add(s.cfg.CredentialBatchTTL),
	})
	return id, err
}

// A sheet can outlive a student or a rename. Filter at print time and before
// carrying credentials into another batch. Student numbers can be reused.
func activeCredentials(ctx context.Context, q *db.Queries, teacherID uuid.UUID, items []api.Credential) ([]api.Credential, error) {
	ids := make([]uuid.UUID, len(items))
	for i, c := range items {
		ids[i] = c.StudentId
	}
	students, err := q.ListStudentsForTeacherByIDs(ctx, db.ListStudentsForTeacherByIDsParams{TeacherID: teacherID, Ids: ids})
	if err != nil {
		return nil, err
	}
	names := make(map[uuid.UUID]string, len(students))
	for _, st := range students {
		names[st.ID] = st.DisplayName
	}
	active := items[:0]
	for _, c := range items {
		if name, ok := names[c.StudentId]; ok {
			c.DisplayName = name
			active = append(active, c)
		}
	}
	return active, nil
}

func (s *Server) openCredentialBatch(b db.CredentialBatch) ([]api.Credential, error) {
	block, err := aes.NewCipher(s.credentialKey())
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	aad := append(b.ID[:], b.TeacherID[:]...)
	plain, err := gcm.Open(nil, b.Nonce, b.Ciphertext, aad)
	if err != nil {
		return nil, err
	}
	var items []api.Credential
	return items, json.Unmarshal(plain, &items)
}
