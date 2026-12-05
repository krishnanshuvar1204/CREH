# Community Resource Exchange Hub (CREH)

**Share more. Buy less.** CREH lets neighbours lend, borrow and give away physical items within a radius of where they live.

It covers:
- geospatial discovery with location privacy;
- a request lifecycle with an optional mock deposit;
- per-exchange chat;
- in-app and email notifications;
- reviews, reputation and badges;
- community groups;
- an admin console for moderation and analytics.

Development is spec-driven and phased. **[SPEC.md](SPEC.md)** tracks requirements, phases and decisions. Testing is manual by policy, using the checklists in **[docs/manual-tests/](docs/manual-tests/)**.

| Doc | What it covers |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Components, request path, ER diagram, key flows, schema management |
| [docs/openapi.yaml](docs/openapi.yaml) | API contract (also served at `GET /api/openapi.yaml`) |
| [docs/runbook.md](docs/runbook.md) | Deploying, monitoring, common operations, failure modes, backups |
| [docs/security-audit.md](docs/security-audit.md) | Route-by-route authorization review, fixed findings, residual risks |

## Tech stack
- **Frontend:** Vite, React 19 (TypeScript), Tailwind CSS v4, React Query, Zustand, react-map-gl + Mapbox, optional Sentry
- **Backend:** Node 22, Express 5 (TypeScript), TypeORM, Zod, pino, helmet, BullMQ, optional Sentry
- **Data:** PostgreSQL 16 + PostGIS, Redis 7 (queues and caches; nothing durable)

## Quick start (local)

Prerequisites: Node 22+, Docker.

```bash
# 1. Database (PostGIS) and Redis
docker compose up -d

# 2. Backend
cd backend
cp .env.example .env            # then set JWT_SECRET (see the comment in the file)
npm install
npm run db:migrate              # creates the schema from the release baseline migration
npm run seed                    # admin + test users and sample items (refuses in production)
npm run seed:discovery          # optional: listings at known distances for discovery checks
npm run dev                     # http://localhost:5000 (health: /api/health); runs the worker too

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env            # set VITE_MAPBOX_TOKEN
npm install
npm run dev                     # http://localhost:5173
```

### Database schema
- **Migrations are the source of truth.** `src/migration/*-ReleaseBaseline.ts` holds the full v1 schema. Use `npm run db:migrate` locally and `npm run db:migrate:prod` from the compiled build.
- **Changing the schema:** edit an entity, run `npm run migration:generate -- src/migration/<Name>`, review the generated SQL, and commit it.
- **`npm run db:setup`** (TypeORM `synchronize`) still exists as a shortcut for throwaway databases. `-- --reset` drops everything first and **destroys all data**. Never use it in production.
- **Upgrading an existing database:** run `npm run db:migrate` to apply `DepositsPaymentsDisputes` (adds `payments`, the listing deposit, richer disputes, the `EXPIRED` status). Existing requests keep their old deposit amount; listings start with no deposit until the owner sets one.
- **Existing database built with `db:setup`:** run `npm run db:baseline` once. It marks the baseline as applied, and from then on `db:migrate` works.
- **Legacy migrations:** the pre-release files are kept in `backend/legacy-migrations/` for reference only.

### Test accounts (after `npm run seed`)
| Role | Email | Password |
|---|---|---|
| Admin | `admin@creh.com` | `admin` |
| Member | `test@creh.com` | `test` |

Admin access comes from `users.role`, not from the email address. New registrations must verify their email before they can list, request, report, or create or join groups. With `EMAIL_PROVIDER=console` the 6-digit code is printed in the API terminal. Seeded accounts are pre-verified.

## Scripts
| Where | Command | What it does |
|---|---|---|
| backend | `npm run dev` | API with auto-reload (embedded worker when `EMBED_WORKER=true`) |
| backend | `npm run worker` | Standalone worker (emails, reminders, reputation) |
| backend | `npm run build` / `start:prod` / `worker:prod` | Compile to `dist/` and run the API / worker with plain `node` |
| backend | `npm run db:migrate` / `db:migrate:prod` | Apply pending migrations (ts / compiled) |
| backend | `npm run db:baseline` | Mark the baseline as applied on a `db:setup` database |
| backend | `npm run migration:generate -- src/migration/<Name>` | Generate a migration from entity changes |
| backend | `npm run db:setup` | Local-only `synchronize` (`-- --reset` drops everything) |
| backend | `npm run seed`, `seed:discovery` | Sample data |
| backend | `npm run reputation:recompute` | Recompute every user's reputation |
| backend | `npm run typecheck` | TypeScript check (`lint` is an alias) |
| frontend | `npm run dev` / `build` / `lint` | Dev server, production build, oxlint |

CI (`.github/workflows/ci.yml`) runs typecheck, build, lint and `npm audit --audit-level=high` on production dependencies. It has no test job; testing is manual by policy.

## API overview
- All routes are under `/api`; the full contract is in [docs/openapi.yaml](docs/openapi.yaml).
- Identity always comes from the `Authorization: Bearer <token>` header, never from the request body.
- Errors use one shape: `{ "error": "message", "details"?: [...] }`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/{register,login,refresh,logout,verify,verify/resend}` |
| Users | `GET/PATCH /users/me`, `PUT /users/me/location`, `POST /users/me/verify-community`, `GET /users/me/{resources,requests,pending-reviews}` |
| Listings | `POST /resources`, `GET/PATCH/DELETE /resources/:id`, photo endpoints, `GET /discovery/nearby` (cached; `X-Cache` header) |
| Exchanges | `POST /requests`, `POST /requests/:id/{approve,reject,cancel,pickup,pay,return,review-return}`, chat `GET/POST /requests/:id/messages` |
| Notifications | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` |
| Trust | `POST /reviews`, `GET /users/:id/{reviews,reputation}` |
| Groups | `GET/POST /groups`, `GET /groups/:id`, `POST /groups/:id/{join,leave}`, `GET/POST /groups/:id/announcements` |
| Reports | `POST /reports` |
| Admin | `/admin/{analytics/summary,audit-log,users,resources,reports}` and their actions; `GET /disputes`, `POST /disputes/:id/resolve` |

## Configuration
See `backend/.env.example` and `frontend/.env.example`; each variable is commented there. In production the API refuses to start with unsafe settings: a short `JWT_SECRET`, dev routes on, rate limits off, open CORS, or console email. [docs/runbook.md](docs/runbook.md) lists everything a deployment needs.

### Mock data fallback
When the API is unreachable or returns a 5xx, read-only screens show sample data from `frontend/src/mocks/` with an amber **Demo data** badge. Actions never fake success. The fallback is on in `npm run dev` and off in production builds unless `VITE_ENABLE_MOCK_FALLBACK=true`.

## Project structure
```text
CREH/
├── SPEC.md                    # Spec-driven development tracker
├── docker-compose.yml         # PostGIS + Redis
├── docs/                      # architecture, OpenAPI, runbook, security audit, manual-tests/
├── backend/
│   ├── legacy-migrations/     # pre-release history (not run)
│   └── src/
│       ├── config/            # env loading + production safety checks
│       ├── middleware/        # auth, validation, rate limits, error handling
│       ├── routes/            # route table (single file)
│       ├── controllers/       # thin HTTP handlers
│       ├── services/          # business rules (state machine, discovery + cache, reputation, moderation…)
│       ├── adapters/          # email (console/Resend), geocoder (Mapbox)
│       ├── queue/             # BullMQ queues and workers
│       ├── lib/               # cache, geo/geohash, logger, error tracking
│       ├── schemas/           # Zod request schemas
│       ├── entity/            # TypeORM models
│       ├── migration/         # release baseline + future migrations
│       └── index.ts, worker.ts, seed.ts, dbSetup.ts
└── frontend/src/
    ├── lib/                   # axios instance, error tracking, resource metadata
    ├── stores/authStore.ts    # session state
    ├── mocks/                 # demo-data fixtures + withMockFallback
    ├── components/, pages/ (pages/admin/ = admin console)
    └── types.ts
```

## Exchange lifecycle
- **Main path:** `PENDING → APPROVED → ACTIVE → RETURNED_PENDING_REVIEW → COMPLETED`.
- **Disputes:** after a return the owner can raise a dispute (`DISPUTED`). An admin resolves it as `RESOLVED_REFUNDED` or `RESOLVED_PAID_TO_OWNER`.
- **Other endings:**
  - a pending request can end as `REJECTED` or `CANCELLED`;
  - it becomes `SUPERSEDED` when another request for the same item is approved first;
  - a loan past its due date becomes `OVERDUE`;
  - donations complete at pickup.

Every transition is defined once in `backend/src/services/requestStateMachine.ts`. Approval locks the item row, so only one request per item can win. The borrower sees the exact pickup location only from `APPROVED` onward.
