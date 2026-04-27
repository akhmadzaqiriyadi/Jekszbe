# Jekszbe

> Production-ready Bun + ElysiaJS backend boilerplate. Ship fast, sleep well.

Built with a complete auth system, dynamic RBAC, audit trail, Redis-backed session management, rate limiting, correlation ID tracing, and a full integration test suite — out of the box.

---

## Feature Highlights

| Category | Features |
|---|---|
| **Runtime** | Bun — ultra-fast JS runtime + bundler |
| **Framework** | ElysiaJS — end-to-end type-safe HTTP |
| **Database** | PostgreSQL + Drizzle ORM (type-safe, migration-first) |
| **Cache / Session** | Redis via ioredis |
| **Auth** | JWT access token (15 min) + opaque refresh token (30 days) |
| **Session Management** | Multi-device sessions — list, revoke one, revoke all |
| **Token Security** | Token blacklist on logout + `tokenVersion` invalidation on password change |
| **RBAC** | Dynamic role + permission system with Redis-cached permission checks |
| **Audit Trail** | Immutable log of who did what and when |
| **Rate Limiting** | Redis sliding-window limiter — applied per IP per endpoint |
| **Correlation ID** | `X-Request-ID` per request — echoed in response, present in every log line |
| **Structured Logging** | Pino — pretty in dev, JSON in production |
| **Error Handling** | Global error handler plugin — consistent response shape |
| **Email** | Nodemailer (forgot/reset password flow) |
| **Bulk Import** | CSV / XLSX user import with transactional rollback |
| **Idempotency** | Key-based deduplication on critical write endpoints |
| **Soft Delete** | Archive + restore semantics on users |
| **API Docs** | Swagger UI auto-generated at `/docs` |
| **Health Check** | `/health` — checks DB + Redis connectivity |
| **Testing** | Bun test — integration + E2E suite across all modules |
| **Linting** | Biome — lint, format, and auto-fix |
| **Docker** | Multi-stage build, Alpine base, non-root user |
| **Graceful Shutdown** | SIGINT / SIGTERM handled — drains connections cleanly |

---

## Tech Stack

- [Bun](https://bun.sh) — runtime, package manager, bundler, test runner
- [ElysiaJS](https://elysiajs.com) — fast, type-safe web framework
- [Drizzle ORM](https://orm.drizzle.team) — SQL-first ORM with migrations
- [PostgreSQL](https://www.postgresql.org) — primary database
- [Redis](https://redis.io) — sessions, rate limiting, permission cache
- [Pino](https://getpino.io) — structured JSON logger
- [Nodemailer](https://nodemailer.com) — transactional email
- [XLSX](https://sheetjs.com) — spreadsheet parsing for bulk import
- [Biome](https://biomejs.dev) — linter + formatter (ESLint + Prettier replacement)
- [TypeScript](https://www.typescriptlang.org) — full type safety

---

## Project Structure

```
src/
├── config/          # env, db, redis singletons
├── db/
│   ├── migrations/  # Drizzle migration files
│   ├── schema/      # Drizzle table definitions
│   └── seed.ts      # Seed permissions, roles, default users
├── modules/
│   ├── auth/        # Login, logout, refresh token, password reset
│   ├── user/        # User CRUD, soft delete, bulk import
│   ├── role/        # Role + permission management
│   └── audit/       # Audit log browsing
├── plugins/
│   ├── auth-guard.ts    # requirePermission() RBAC macro
│   ├── error-handler.ts # Global error handler
│   ├── logger.ts        # Pino logger + Correlation ID plugin
│   └── rate-limiter.ts  # Redis sliding-window rate limiter
└── shared/
    ├── services/    # Email service
    └── utils/       # Pagination helper, Swagger helpers

tests/
├── setup.ts         # Bootstrap: wipe DB, seed, mock email, token helper
├── auth.test.ts
├── rbac.test.ts
├── user.test.ts
├── role.test.ts
└── audit.test.ts
```

---

## Quick Start

### 1. Install dependencies

```bash
bun install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Fill in the required values:

```env
PORT=3000
NODE_ENV=development

DATABASE_URL=postgres://user:password@localhost:5432/mydb
REDIS_URL=redis://localhost:6379

JWT_SECRET=your-super-secret-key-min-32-chars

# SMTP — use Mailtrap for local dev: https://mailtrap.io
SMTP_HOST=smtp.mailtrap.io
SMTP_PORT=587
SMTP_USER=your_user
SMTP_PASS=your_pass
SMTP_FROM=no-reply@example.com
```

### 3. Prepare database

```bash
bun run db:generate   # generate migration files from schema
bun run db:migrate    # apply migrations
bun run db:seed       # seed permissions, roles, and default users
```

> For rapid local prototyping only: `bun run db:push` (skips migration files)

### 4. Start development server

```bash
bun run dev
```

- Server: http://localhost:3000
- Swagger UI: http://localhost:3000/docs
- Health check: http://localhost:3000/health

---

## Scripts

### App

| Command | Description |
|---|---|
| `bun run dev` | Start with hot reload |
| `bun run start` | Run production mode from source |
| `bun run build` | Bundle to `dist/` |
| `bun run start:build` | Run the built bundle |

### Quality

| Command | Description |
|---|---|
| `bun run lint` | Biome lint check |
| `bun run format` | Biome format with write |
| `bun run check` | Biome check + auto-fix |
| `bun run typecheck` | TypeScript type validation |

### Database

| Command | Description |
|---|---|
| `bun run db:generate` | Generate migration files |
| `bun run db:migrate` | Apply pending migrations |
| `bun run db:push` | Push schema directly (dev only) |
| `bun run db:studio` | Open Drizzle Studio UI |
| `bun run db:seed` | Seed default data |

### Testing

```bash
bun run test

# Show SQL queries during test run
VERBOSE_SQL=true bun run test
```

---

## Authentication

### Flow Overview

```
1. POST /api/v1/auth/login
   → returns accessToken (JWT, 15 min) + refreshToken (opaque, 30 days) + sessionId

2. Use Authorization: Bearer <accessToken> on all protected routes

3. When accessToken expires → POST /api/v1/auth/refresh-token
   → old refreshToken is deleted, new token pair is issued (rotation)

4. POST /api/v1/auth/logout
   → blacklists current accessToken in Redis + revokes refresh token session

5. POST /api/v1/auth/logout-all
   → revokes all sessions across all devices + bumps tokenVersion
   → all existing JWTs immediately invalid, even before expiry
```

### Security Layers

| Layer | Mechanism |
|---|---|
| Short-lived access token | JWT expires in 15 minutes |
| Refresh token rotation | Old token deleted on every refresh — reuse = replay detection |
| Token blacklist | Logout immediately invalidates token via Redis |
| Token version | Password change / logout-all bumps `tokenVersion` — all old JWTs rejected |
| Permission cache | RBAC check result cached in Redis for 5 min per role+action pair |
| Rate limiting | Login: 5 req/min per IP. Forgot password: 3 req/5 min per IP |

### Endpoints

```
POST   /api/v1/auth/login
GET    /api/v1/auth/session              # Inspect current token
GET    /api/v1/auth/sessions             # List all active sessions (multi-device)
DELETE /api/v1/auth/sessions/:sessionId  # Revoke a specific session
POST   /api/v1/auth/refresh-token        # Rotate token pair
POST   /api/v1/auth/logout               # Logout current session
POST   /api/v1/auth/logout-all           # Logout all devices
POST   /api/v1/auth/forgot-password
POST   /api/v1/auth/reset-password
```

### Example Requests

**Login**
```http
POST /api/v1/auth/login
Content-Type: application/json

{
  "email": "superadmin@example.com",
  "password": "SuperAdmin123!"
}
```

**Refresh Token**
```http
POST /api/v1/auth/refresh-token
Content-Type: application/json

{
  "refreshToken": "<refresh-token>"
}
```

**Logout (with refresh token revocation)**
```http
POST /api/v1/auth/logout
Authorization: Bearer <access-token>
Content-Type: application/json

{
  "refreshToken": "<refresh-token>"
}
```

---

## RBAC — Role-Based Access Control

Roles and permissions are fully dynamic — managed via API, not hardcoded.

### How It Works

```
User → has one Role → Role has many Permissions
Permission = { action: "users:read" }
```

Each protected route declares the required permission:

```typescript
app
  .use(requirePermission("users:read"))
  .get("/users", handler)
```

The `requirePermission` plugin:
1. Verifies the JWT
2. Checks the token blacklist
3. Validates `tokenVersion` against DB
4. Checks if the user's role has the required `action` — with Redis caching

### Endpoints

```
GET  /api/v1/permissions               # List all permissions
GET  /api/v1/roles                     # List all roles
POST /api/v1/roles                     # Create a role
POST /api/v1/roles/:id/permissions     # Assign permissions to a role
```

---

## Correlation ID (Request Tracing)

Every request is assigned a unique `X-Request-ID`. This ID:

- Is read from the incoming `X-Request-ID` header if provided (e.g. from an API gateway or frontend)
- Is auto-generated as a UUID if absent
- Is echoed back in the response `X-Request-ID` header
- Is included in **every log entry** for that request

```
→ POST /api/v1/auth/login                   (onBeforeHandle, debug)
← POST /api/v1/auth/login 200 — 42ms       (onAfterResponse, info)
✖ POST /api/v1/users — Forbidden: ...      (onError, error)
```

Example log entry (JSON in production):
```json
{
  "requestId": "a1b2c3d4-0000-0000-0000-abcdef123456",
  "method": "POST",
  "url": "http://localhost:3000/api/v1/auth/login",
  "status": 200,
  "durationMs": 42
}
```

To trace a full request: grep logs by `requestId` — all lifecycle entries appear together.

To propagate from a client or gateway:
```http
POST /api/v1/users
X-Request-ID: my-custom-trace-id-123
```

To read `requestId` inside a route handler:
```typescript
.get("/example", ({ requestId }) => {
  logger.info({ requestId }, "Processing something specific");
  return { ok: true };
})
```

---

## Users API

```
GET    /api/v1/users               # List users (paginated, filterable)
GET    /api/v1/users/:id           # Get user by ID
POST   /api/v1/users               # Create user
PUT    /api/v1/users/:id           # Update user
DELETE /api/v1/users/:id           # Soft delete (archive)
PUT    /api/v1/users/:id/restore   # Restore archived user
POST   /api/v1/users/bulk-import   # Import from CSV / XLSX
```

**Idempotency** — send header `Idempotency-Key: <unique-value>` on `POST /users` and `POST /users/bulk-import` to safely retry without creating duplicates.

**Soft Delete** — users are never hard-deleted. `deleted_at` timestamp is set. Restore sets it back to `null`.

**Bulk Import** — accepts multipart file upload (`.csv`, `.xls`, `.xlsx`). Passwords are hashed with `Bun.password.hash`. All rows are wrapped in a DB transaction — one failure rolls back the entire batch.

---

## Audit Log

Every write operation (create, update, delete, bulk import) emits an audit entry:

```
GET /api/v1/audit-logs
```

Query filters:

| Param | Example |
|---|---|
| `action` | `CREATE_USER`, `BULK_IMPORT_USERS`, `UPDATE_ROLE` |
| `entity` | `users`, `roles` |
| `userId` | `<uuid>` |
| `from` / `to` | ISO datetime range |
| `page` / `limit` | pagination |

---

## Health Check

```http
GET /health
```

Response:
```json
{
  "status": "healthy",
  "timestamp": "2026-04-27T12:00:00.000Z",
  "services": {
    "database": "ok",
    "redis": "ok"
  },
  "uptime": 3600.123
}
```

Status is `"degraded"` if either DB or Redis is unreachable.

---

## Docker

### Build and run

```bash
docker build -t jekszbe .
docker run -p 3000:3000 --env-file .env jekszbe
```

### Dockerfile highlights

- **Multi-stage build** — deps layer cached separately, runner image is minimal
- **Alpine base** — small image footprint
- **Non-root user** — runs as `bun` user for security

---

## Testing

Tests are integration/E2E level — they hit real HTTP endpoints against a test database.

```
tests/
├── setup.ts       # Wipes tables, seeds baseline data, mocks Nodemailer, exposes getToken()
├── auth.test.ts   # Login, logout, refresh, session management, forgot/reset password
├── rbac.test.ts   # Permission enforcement — authorized vs forbidden cases
├── user.test.ts   # CRUD, soft delete, restore, bulk import
├── role.test.ts   # Role and permission assignment
└── audit.test.ts  # Audit log entries after mutations
```

Run all tests:

```bash
bun run test
```

---

## Default Seeded Credentials

| Role | Email | Password |
|---|---|---|
| Super Admin | superadmin@example.com | SuperAdmin123! |
| Admin | admin@example.com | Admin123! |
| User | user@example.com | User123! |

> **Change these immediately in production.**

---

## Notes

- Main entrypoint: `src/index.ts`
- HTTP server only starts when the file is run directly (`import.meta.main`). Tests import the `app` instance without starting a server.
- Migration files live in `src/db/migrations/` — commit them to version control.
- Correlation IDs (`requestId`) are available on the Elysia context in every route.
