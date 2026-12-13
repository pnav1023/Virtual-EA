# AGENTS.md

Project skills live in `.cursor/skills/`.

## Codebase

Packages are deep modules: see [src/packages/README.md](./src/packages/README.md) before adding or importing one.

Run `npm run check` (lint, typecheck, module boundaries, tests) before pushing. Tests need a Postgres database at `DATABASE_URL` (default `postgres://postgres:postgres@localhost:5432/virtual_ea_test`).

## Agent skills

### Issue tracker

Issues and specs are tracked as GitHub issues in `pnav1023/Virtual-EA`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created lazily. See `docs/agents/domain.md`.
