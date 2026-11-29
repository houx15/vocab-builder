# One-stop commands. See docs/decisions.md for context.
.PHONY: generate generate-schema generate-server generate-web check-generated content content-pep-test test dev up down web-build

generate: generate-schema generate-server generate-web ## regenerate all code from the contracts

generate-schema: ## Pydantic models -> schemas/*.schema.json
	cd pipeline && uv run python -m vocab_pipeline.export_schema

generate-server: ## openapi.yaml -> Go server interfaces; SQL -> sqlc
	cd server/internal/api && go tool oapi-codegen -config oapi-codegen.yaml ../../../api/openapi.yaml
	cd server && go tool sqlc generate

generate-web: ## JSON Schema -> Zod; openapi.yaml -> TS types
	cd web && pnpm gen

check-generated: generate ## CI: fail if generated code is out of date
	git diff --exit-code schemas server/internal/api server/internal/db web/src/gen

content: ## build the fake unit content pack
	cd pipeline && uv run python -m vocab_pipeline.package fixtures/tb1-g3a-u1.enriched.json

content-pep-test: ## build the PEP practice packs into data/pep-test/content
	cd pipeline && uv run python -m vocab_pipeline.pep_test

test:
	cd server && go test ./...
	cd web && pnpm test

dev: ## front-end dev server only (prototype)
	cd web && pnpm dev

up: ## local stack: postgres + api + web dev server
	docker compose up --build

down:
	docker compose down

web-build:
	cd web && pnpm build
