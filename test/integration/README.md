# Integration tests

Unlike `test/**/*.test.ts` (unit tests — every repository/service call to
`AppDataSource` is mocked), files in this folder exercise the **real** stack:
`createApp()` from `src/app.ts` wired to a real Postgres and Redis, through
the actual routers → middleware → controllers → services → repositories →
TypeORM. No `vi.mock()` on `AppDataSource`.

## Running locally

```bash
docker compose -f docker/docker-compose.test.yaml up -d
npm run test:integration
docker compose -f docker/docker-compose.test.yaml down
```

Connection details come from `test/.env.integration` (committed — it only
holds throwaway local container credentials, never real secrets) and are
loaded by `test/integration/setupEnv.ts` before any test file imports
`src/config`.

## Scope

Routes that call out to Authentik, the SMS/Telegram gateway, or S3/Minio are
**not** covered here — those are real third-party services with no
sandbox available in CI. Stick to routes whose full request path is
DB/Redis only (see `userVehicle.integration.test.ts`, which uses
`requireAuthForSetup`'s session-UUID auth path so no Authentik JWT is
needed). To cover an Authentik-backed route, mock `AuthentikClient` at the
module boundary (same technique as the unit tests) while keeping the DB and
app wiring real.

## CI

`.github/workflows/pr-check.yml`'s `integration-test` job starts Postgres
and Redis as GitHub Actions `services:` and runs `npm run test:integration`
against them.
