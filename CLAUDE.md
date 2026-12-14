# Bookmarks app

## Stack
- TypeScript everywhere (ESM). npm workspaces: `server`, `web`.
- /server: Express 4 + SQLite (better-sqlite3) + zod. Port `PORT` (default 3001), DB file `DB_PATH` (default `data.db`).
- /web: React 18 + Vite 5. Dev proxy sends `/bookmarks` and `/health` to :3001.
- Vitest for unit/integration (`*.test.ts(x)` next to the code), Playwright for E2E (/tests/e2e).

## Layout
- /specs feature specs (PM-owned)
- /contracts openapi.yaml + shared types (architect-owned)
- /tasks task briefs, one file per task
- /server backend code, /web frontend code, /tests cross-cutting tests
- .claude/agents one agent per role

## Commands
- `npm run dev` | `npm run test:server` | `npm run test:web` | `npm test`
- `npm run test:e2e` (first time on a machine: `npm run e2e:install`)
- No lint or typecheck script. Web only: `npm run build -w web` (tsc + vite build).

## Rules
- Run the relevant tests before saying a task is done. Paste the result.
- Never change files in /contracts unless you are the architect.
- If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
- Small commits with clear messages; never commit failing tests.

## Gotchas
- `contracts/openapi.yaml` and `contracts/types.ts` are kept in sync by hand.
- No migration tool: schema changes in `server/src/db.ts` must be idempotent and work on older DB files (fixtures in `tests/e2e/fixtures/`).
- E2E runs serially (1 worker) and needs ports 5173, 3001 and 3002 free.

## Read on demand
- API: `contracts/openapi.yaml`, `contracts/types.ts`
- Task format: `tasks/TEMPLATE.md`
- UI decisions: `tasks/ui-decisions.md`
- E2E setup and reports: `tests/e2e/playwright.config.ts`
- Agent roles: `.claude/agents/*.md`
