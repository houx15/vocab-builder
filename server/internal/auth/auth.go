// Package auth holds password hashing, session tokens, CSRF tokens and the
// generators for human-readable passwords and class codes (SPEC 8.2, 10.9).
package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"golang.org/x/crypto/argon2"
)

// argon2id parameters (OWASP 2024 baseline: m=19MiB, t=2, p=1).
const (
	argonTime    = 2
	argonMemory  = 19 * 1024
	argonThreads = 1
	argonKeyLen  = 32
	saltLen      = 16
)

// HashPassword returns a PHC-formatted argon2id hash.
func HashPassword(password string) (string, error) {
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, argonMemory, argonTime, argonThreads, b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

var errBadHash = errors.New("auth: malformed password hash")

// VerifyPassword checks password against a hash produced by HashPassword (constant time).
func VerifyPassword(password, encoded string) (bool, error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false, errBadHash
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false, errBadHash
	}
	var m uint32
	var t uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false, errBadHash
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[4])
	if err != nil {
		return false, errBadHash
	}
	want, err := b64.DecodeString(parts[5])
	if err != nil {
		return false, errBadHash
	}
	got := argon2.IDKey([]byte(password), salt, t, m, p, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1, nil
}

// dummyHash is verified against when the account does not exist, so that a
// failed login takes the same time whether or not the user exists.
var dummyHash, _ = HashPassword("timing-equaliser")

// VerifyDummy burns the same CPU as a real verification.
func VerifyDummy(password string) { _, _ = VerifyPassword(password, dummyHash) }

// NewSessionToken returns a random token for the cookie and its SHA-256 hash for the database.
func NewSessionToken() (token string, hash []byte, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", nil, err
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token), nil
}

// HashToken hashes a session token for storage / lookup.
func HashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// CSRFToken derives the CSRF token from the session hash, so it needs no storage
// and changes with every session.
func CSRFToken(key, sessionHash []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte("csrf:"))
	m.Write(sessionHash)
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

// CheckCSRF compares a presented token with the expected one in constant time.
func CheckCSRF(key, sessionHash []byte, presented string) bool {
	want := CSRFToken(key, sessionHash)
	return presented != "" && subtle.ConstantTimeCompare([]byte(want), []byte(presented)) == 1
}

// Readable alphabets: no 0/O, 1/I/L (SPEC 8.2); passwords are lower-case for small children.
const (
	ClassCodeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
	passwordAlphabet  = "abcdefghjkmnpqrstuvwxyz23456789"
)

func randomString(alphabet string, n int) (string, error) {
	var sb strings.Builder
	max := big.NewInt(int64(len(alphabet)))
	for range n {
		i, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", err
		}
		sb.WriteByte(alphabet[i.Int64()])
	}
	return sb.String(), nil
}

// NewClassCode returns a 6-character class code.
func NewClassCode() (string, error) { return randomString(ClassCodeAlphabet, 6) }

// NewStudentPassword returns an easy-to-read 5-character password (SPEC 8.2: 4–6 chars).
func NewStudentPassword() (string, error) { return randomString(passwordAlphabet, 5) }
