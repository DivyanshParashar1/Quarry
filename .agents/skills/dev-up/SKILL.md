---
name: dev-up
description: Bring the local dev stack up (Postgres + pgvector + migrations) and verify it. Use when the user says "start the stack", "bring up postgres", "run migrations", "is the db up", or when a task needs the DB and nothing is listening on 5432.
---

# dev-up

Local dev uses **native Postgres 17 from Homebrew** (`postgresql@17` + the `pgvector` formula) on `localhost:5432`, role/db `jobforge` (superuser, so the migrator can enable `vector` and the DB tests can create databases). It runs as a login service (`brew services`), so it is usually already up. `docker-compose.yml` (`pgvector/pgvector:pg16`, data in `./pgdata`) is kept as an alternative but is not used on this machine — don't start Docker.

## Steps (run in order, stop on first failure)

1. **Check Postgres.** `/opt/homebrew/opt/postgresql@17/bin/pg_isready -h localhost -p 5432`. If it isn't accepting connections: `brew services start postgresql@17`, then poll `pg_isready` for up to ~20s.
2. **Env.** If `.env` is missing, copy `.env.example` to `.env`. Don't overwrite an existing `.env`. `DATABASE_URL` is `postgres://jobforge:jobforge@localhost:5432/jobforge`.
3. **Migrate.** `pnpm db:migrate` (idempotent).
4. **Smoke test.** `QUARRY_REQUIRE_DB=1 pnpm test`. All green = stack is good.

## First-time setup on a new Mac

```sh
brew install postgresql@17 pgvector
brew services start postgresql@17
psql -h localhost -d postgres -c "create role jobforge with login superuser password 'jobforge'" -c "create database jobforge owner jobforge"
pnpm db:migrate
```

## When something is wrong

- Port 5432 already in use (e.g. an old Docker container) → ask the user before stopping the other process.
- `extension "vector" is not available` → `brew install pgvector` (it installs for `postgresql@17`; check `find /opt/homebrew/share/postgresql@17/extension -name vector.control`).
- `relation does not exist` after a schema change → run `pnpm --filter @quarry/db generate`, then `pnpm db:migrate`.
- `role "jobforge" does not exist` → run the first-time setup's `create role` / `create database`.

## Backups and tear-down

- Backup: `pg_dump -h localhost -U jobforge -d jobforge -Fc > data/backups/jobforge-$(date +%Y%m%d-%H%M).dump` (`data/backups/` is gitignored). Restore: `pg_restore -h localhost -U jobforge -d jobforge --no-owner <file>`.
- `brew services stop postgresql@17` stops it (data kept in `/opt/homebrew/var/postgresql@17`).
- Dropping the `jobforge` database wipes Quarry's data. **Confirm with the user before doing this.**
