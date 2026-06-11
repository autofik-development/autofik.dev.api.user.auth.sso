# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Authentik SSO REST API — an Express + TypeORM + PostgreSQL service that provides
authentication (Telegram OTP, phone OTP, Telegram account linking) backed by an
external Authentik instance for identity provisioning/OAuth2 token issuance.

## Commands

```bash
npm run dev              # run the server with ts-node (src/app.ts)
npm run build            # tsc compile to dist/
npm run lint             # eslint src/**/*.{js,ts}, --max-warnings 0
npm run lint:fix         # eslint --fix
npm run format            # prettier --write src
npm run format:check     # prettier --check src

npm run db:create        # create database schema
npm run db:migrate       # run TypeORM migrations
npm run db:seed          # seed initial data
npm run db:reset         # create + migrate + seed
```

There is no test suite configured (`npm test` is a placeholder that exits 1).

Local server runs at `http://localhost:4000`, with all routes mounted under `/api/user`.

## Architecture

Layered structure under `src/`:

- `app.ts` — Express bootstrap. Initializes `AppDataSource` (TypeORM), constructs
  `AuthentikClient` from required env vars (throws on startup if missing), mounts
  `userRouter` at `/api/user`, and exposes `GET /health`.
- `routers/` — route registration, delegates to `controller/`.
- `controller/` — request/response handling: validates input, calls `services/`,
  shapes HTTP responses.
- `services/` — business logic (OTP flow, session/JWT issuance, Telegram linking,
  Authentik provisioning). Services compose `repositories/` and `config/authentikConfigs`.
- `repositories/` — TypeORM `Repository<Entity>` wrappers (data access only, no business logic).
- `entities/` — TypeORM entities. File names are `userX.ts` but exported class names
  often differ (e.g. `userAuthIdentity.ts` exports `AuthIdentity`, `userVerifyOtp.ts`
  exports `OtpVerification`). Always check the actual export name before importing.
- `config/` — `authentikConfigs.ts` (`AuthentikClient`: register/login/refresh/userinfo/revoke
  against the Authentik OAuth2 + Core API) and `postgresqlConfigs.ts` (`AppDataSource`,
  `createDataSource`, `getDatabaseConfig`, reads `DB_*` env vars).
- `database/config.ts` re-exports `AppDataSource` from `postgresqlConfigs`.
- `utils/errors.ts` — `AuthError` class and `AuthErrors` catalog of standard auth error codes.

In `NODE_ENV=development`, `AppDataSource.synchronize()` runs on startup, so the schema
is auto-generated from entities — migrations are mainly for non-dev environments.

## Current State / Caveats

Several files on this branch are scaffolded but commented out wholesale (e.g.
`src/controller/user/createLoginTelegramController.ts`, `src/services/userAuthService.ts`,
`src/controller/index.ts`). `src/routers/user.ts` imports controller functions
(`requestOtp`, `verifyOtp`, `requestTelegramOtp`, etc.) from `../controller`, which
currently exports nothing — the router will fail to compile until these are
re-enabled/implemented. When working on auth/OTP/Telegram features, check whether the
relevant controller/service code already exists commented out before writing new code.

## Module/Style Conventions

- TypeScript with `module`/`moduleResolution: NodeNext`, `strict: true`,
  decorators enabled (TypeORM entities use `experimentalDecorators`/`emitDecoratorMetadata`).
- Prettier: single quotes, semicolons, trailing commas, 100-char width, LF line endings.
- ESLint enforces alphabetized `import/order` (builtin → external → internal → parent → sibling → index)
  and warns on unused vars (prefix with `_` to ignore).
- TypeORM columns use `name: 'snake_case'` for DB columns while entity properties stay camelCase.
