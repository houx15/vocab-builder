# 芽芽单词 · Vocab Builder

芽芽单词 is a Chinese-language web app for learning English on a computer or tablet. Students practice words and passages from their textbooks. Teachers assign work, review submissions, and track progress across a class.

**[Teacher sign-in · 教师登录](https://vocab.kookat.icu/teacher/login)** · **[Student sign-in · 学生登录](https://vocab.kookat.icu/login)**

Teachers sign in with a username. Students use the student number on their account card. The links above open the shared test site. Local accounts work only on the server that created them.

## Run locally

Choose the **sample unit** for a fresh checkout or the **demo class** if you already have the private textbook assets. Each uses its own database and credentials.

### Sample unit

The repository includes a fictional unit with audio and illustrations in [content/tb1](content/tb1). No cloud account or textbook download is needed.

Use Go 1.27.4 or newer, Node.js 22.12+ with pnpm, Make, and a running PostgreSQL 17 instance. The local database role needs permission to create databases. Check that `psql` and `createdb` are on your path.

From the repository root, install the web dependencies and start the API.

```sh
(cd web && pnpm install --frozen-lockfile)
bash scripts/dev-api.sh
```

In a second terminal, run `make dev`. Open the URL printed by Vite, normally [localhost:5173](http://localhost:5173).

| Role | Local sign-in | Account | Password |
| --- | --- | --- | --- |
| Teacher | [/teacher/login](http://localhost:5173/teacher/login) | `teacher` | `teacher-pass-1` |
| Student | [/login](http://localhost:5173/login) | Student number created by the teacher | Password from the account card |

The [development script](scripts/dev-api.sh) creates `vocab_dev`, applies migrations, and attempts to create the teacher a few seconds after startup. It preserves existing passwords. To try the student side on a new database, add a student under **学生** and save the account card. Use a private window for the second role so the sessions stay separate.

### Demo class

The [demo launcher](scripts/today-demo.sh) runs the built web app and API on one local port. It requires the tools above, Chromium for Playwright, OpenSSL, and staged PEP content with a `pep-test/preview/` directory. See the [textbook preparation guide](docs/textbook-ingestion-sop.md) for the content workflow.

```sh
(cd web && pnpm exec playwright install chromium)
DEMO_CONTENT=/absolute/path/to/content bash scripts/today-demo.sh
```

If the content is already at `data/vb-qa-1212/pep-test-content`, omit the `DEMO_CONTENT` override. Wait for the launcher to print `Ready`.

- [Teacher login](http://127.0.0.1:5370/teacher/login) and [student login](http://127.0.0.1:5370/login) are available on this computer only.
- The launcher writes the teacher and six student logins to `data/teacher-demo/accounts.txt`. Keep this file private.
- Stop the launcher with Ctrl+C. Restarting preserves progress in `vb_daily_demo_1212` and reuses the generated credentials.

## How the project fits together

| Directory | Responsibility |
| --- | --- |
| [web/](web/) | React, TypeScript, and Vite. Student and teacher views share the API client. The built PWA caches versioned learning assets. |
| [server/](server/) | Go HTTP server, authentication, assignments, review scheduling, grading, and file access. The `vbadmin` CLI manages accounts and content publication. |
| [server/db/](server/db/) | PostgreSQL migrations and SQL queries used by sqlc. |
| [pipeline/](pipeline/) | Python tools for preparing, validating, and packaging textbook material. |
| [api/](api/) and [schemas/](schemas/) | OpenAPI contract and generated JSON Schemas for the content catalog and unit packs. |
| [scripts/](scripts/) and [deploy/](deploy/) | Local environments, browser tests, and deployment scripts. |

During development, Vite proxies `/api`, `/content`, and `/blob` to the Go server on port 8080. The server reads the content catalog, checks access, and stores learning records in PostgreSQL. Recordings and dictation photos use local storage or private OSS. The production build can be served directly by Go with `WEB_DIR` pointing to `web/dist`.

## Content and generated code

Install [uv](https://docs.astral.sh/uv/) and Python 3.12+ for pipeline work. Run the following targets from the repository root.

| Command | When to use it |
| --- | --- |
| `make content` | Rebuild the sample pack from the [enriched fixture](pipeline/fixtures/tb1-g3a-u1.enriched.json). |
| `make content-pep-test` | Build practice packs in `data/pep-test/content` when the private source files are available. |
| `make generate` | Regenerate JSON Schemas, Go API and database code, and TypeScript API types and Zod validators. |
| `make check-generated` | Regenerate and compare the outputs against Git. This rewrites generated files. |

Edit [OpenAPI](api/openapi.yaml), [SQL queries](server/db/queries/), or [Python models](pipeline/src/vocab_pipeline/) at the source. Commit corresponding generated changes together. Keep private textbook inputs, recordings, student data, and credentials out of Git.

## Tests and builds

| Command | Coverage |
| --- | --- |
| `make test` | Go tests and web tests with Vitest |
| `(cd web && pnpm lint)` | Frontend lint checks |
| `make web-build` | TypeScript checks and a production build in `web/dist` |
| `bash scripts/e2e.sh` | Playwright against a local API and Vite on ports 8081 and 5174 |
| `E2E_PWA=1 bash scripts/e2e.sh offline.spec` | Offline behavior with the built service worker |

**The local browser test script drops and recreates its test database on every run.** The default is `vocab_e2e`. Only set `E2E_DB` to a disposable database. Install Playwright Chromium first. Tests that exercise private books also need the matching content. The separate [online test script](scripts/e2e-online.sh) creates and removes data on a live deployment.

## Configuration and deployment

The [server configuration](server/internal/config/config.go) defines the supported settings and defaults.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SIGNING_KEY` | Stable secret of at least 32 bytes for signed URLs and encrypted account cards |
| `CONTENT_DIR`, `STORAGE_DIR` | Content root and writable upload directory for local storage |
| `LISTEN_ADDR`, `WEB_DIR` | HTTP listener and optional built frontend directory |
| `AUTO_MIGRATE`, `COOKIE_SECURE` | Startup migrations and HTTPS-only session cookies |
| `APP_TIMEZONE` | Local day boundaries for assignments and reports |

Use a unique signing key and HTTPS for a shared deployment. Keep secure cookies enabled. Back up PostgreSQL and uploads together. The local development scripts use predictable credentials and HTTP, so keep them on a trusted machine.

Review the [deployment script](deploy/deploy.sh), [database service](deploy/compose.yml), and [nginx configuration](deploy/nginx-vocab.conf) before deploying. The script targets a specific SSH host by default and can publish local content. For an existing deployment, `APP_ONLY=1` retains the published content. Verify the target and content source before running it.

## Troubleshooting

- **The UI loads but sign-in fails.** Check [API health](http://localhost:8080/healthz) for the sample setup. Confirm that PostgreSQL is running and that the login page and account belong to the same environment.
- **The demo reports missing books.** Point `DEMO_CONTENT` at the directory containing `pep-test/`. A fresh checkout supports the sample setup without these files.
- **One role replaces the other.** Use a normal window and a private window. Two tabs in the same browser profile share cookies.

## Further reading

[Product specification](docs/SPEC.md) · [Engineering decisions](docs/decisions.md) · [Teacher dashboard](docs/teacher-today.md) · [Book access](docs/book-access-design.md) · [Dictation](docs/dictation-design.md) · [QA notes](docs/qa-2026-12-12-round2.md)
