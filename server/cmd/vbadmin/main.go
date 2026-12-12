// Command vbadmin is the operator CLI (teacher accounts are created here; there
// is no public sign-up, SPEC 8.1).
//
//	vbadmin create-teacher -username alice -display-name "Alice"
//	vbadmin publish-content ./content
//
// The password is read from the VBADMIN_PASSWORD environment variable or, if
// unset, from the first line of stdin (never from a flag, to keep it out of
// shell history and process listings).
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/houx15/vocab-builder/server/internal/auth"
	"github.com/houx15/vocab-builder/server/internal/config"
	"github.com/houx15/vocab-builder/server/internal/db"
)

func main() {
	if len(os.Args) < 2 {
		usage(os.Stderr)
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "seed-demo":
		err = seedDemo(os.Args[2:], os.Stdout)
	case "dictation-bench":
		err = dictationBench(os.Args[2:], os.Stdout)
	case "create-teacher":
		err = createTeacher(os.Args[2:])
	case "publish-content":
		err = publishContent(os.Args[2:])
	case "publish-preview":
		err = publishPreview(os.Args[2:])
	case "-h", "--help", "help":
		usage(os.Stdout)
		return
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n", os.Args[1])
		usage(os.Stderr)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func usage(w io.Writer) {
	fmt.Fprintln(w, `usage: vbadmin <command> [flags]

commands:
  seed-demo        add six fictional PEP students (-teacher USER -photo FILE.jpg -credentials NEW_FILE)
  dictation-bench  compare anonymous answer sheets against transcriptions (offline unless -live)
  create-teacher   create a teacher account (-username, -display-name; password via VBADMIN_PASSWORD or stdin)
  publish-content  upload a built content directory to the content storage (STORAGE_BACKEND);
                   an optional second argument receives the uploaded keys (for CDN prewarming);
                   then send SIGHUP to the API (systemctl --user kill -s HUP vocab-api)
  publish-preview  upload verified textbook preview bundles to private OSS (same arguments)`)
}

func createTeacher(args []string) error {
	fs := flag.NewFlagSet("create-teacher", flag.ContinueOnError)
	username := fs.String("username", "", "login username (required)")
	displayName := fs.String("display-name", "", "display name (defaults to username)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *username == "" {
		return errors.New("-username is required")
	}
	if *displayName == "" {
		*displayName = *username
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	password, err := readPassword()
	if err != nil {
		return err
	}
	if len([]rune(password)) < cfg.TeacherPasswordMinLength {
		return fmt.Errorf("password must be at least %d characters", cfg.TeacherPasswordMinLength)
	}

	hash, err := auth.HashPassword(password)
	if err != nil {
		return err
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	t, err := db.New(conn).CreateTeacher(ctx, db.CreateTeacherParams{ID: uuid.New(), Username: *username, PasswordHash: hash, DisplayName: *displayName})
	var pe *pgconn.PgError
	if errors.As(err, &pe) && pe.Code == "23505" {
		return fmt.Errorf("username %q already exists", *username)
	}
	if err != nil {
		return err
	}
	fmt.Printf("created teacher %s (%s)\n", t.Username, t.ID)
	return nil
}

func readPassword() (string, error) {
	if p, ok := os.LookupEnv("VBADMIN_PASSWORD"); ok && p != "" {
		return p, nil
	}
	fmt.Fprint(os.Stderr, "password: ")
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return "", err
	}
	return strings.TrimRight(line, "\r\n"), nil
}
