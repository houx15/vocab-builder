package auth

import (
	"strings"
	"testing"
)

func TestPasswordRoundTrip(t *testing.T) {
	h, err := HashPassword("abc12")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$") {
		t.Fatalf("unexpected hash format %q", h)
	}
	if ok, err := VerifyPassword("abc12", h); err != nil || !ok {
		t.Fatalf("correct password rejected: %v", err)
	}
	if ok, _ := VerifyPassword("abc13", h); ok {
		t.Fatal("wrong password accepted")
	}
	h2, _ := HashPassword("abc12")
	if h == h2 {
		t.Fatal("hashes must be salted")
	}
	if _, err := VerifyPassword("x", "garbage"); err == nil {
		t.Fatal("malformed hash must error")
	}
}

func TestSessionTokenAndCSRF(t *testing.T) {
	tok, hash, err := NewSessionToken()
	if err != nil {
		t.Fatal(err)
	}
	if string(HashToken(tok)) != string(hash) {
		t.Fatal("hash mismatch")
	}
	key := []byte(strings.Repeat("k", 32))
	c := CSRFToken(key, hash)
	if !CheckCSRF(key, hash, c) {
		t.Fatal("valid csrf rejected")
	}
	if CheckCSRF(key, hash, "") || CheckCSRF(key, hash, c+"x") {
		t.Fatal("invalid csrf accepted")
	}
	_, other, _ := NewSessionToken()
	if CheckCSRF(key, other, c) {
		t.Fatal("csrf token must be bound to the session")
	}
}

func TestReadableGenerators(t *testing.T) {
	for range 200 {
		c, _ := NewClassCode()
		if len(c) != 6 || strings.ContainsAny(c, "0O1IL") {
			t.Fatalf("bad class code %q", c)
		}
		p, _ := NewStudentPassword()
		if len(p) < 4 || len(p) > 6 || strings.ContainsAny(p, "0o1il") {
			t.Fatalf("bad password %q", p)
		}
	}
}
