# Community Resource Exchange Hub (CREH)

**Share more. Buy less.** CREH is a full-stack web app that lets neighbours lend, borrow and share physical resources within a radius of their location. It includes geospatial discovery, a request lifecycle with a mock security deposit, per-request chat, and admin dispute resolution.

Development is spec-driven and phased. See **[SPEC.md](SPEC.md)** for the PRD-to-code tracker, current phase and decisions, and **[docs/manual-tests/](docs/manual-tests/)** for the manual test checklists (testing is manual by policy).

## Tech stack
- **Frontend:** Vite, React 19 (TypeScript), Tailwind CSS v4, React Query, Zustand, react-map-gl + Mapbox
- **Backend:** Node.js, Express 5 (TypeScript), TypeORM, Zod, pino
- **Data:** PostgreSQL + PostGIS (Redis is provisioned for later phases)

## Quick start

Prerequisites: Node 22+, Docker (or your own PostgreSQL with PostGIS).

```bash
# 1. Database (PostGIS) and Redis
docker compose up -d

# 2. Backend
cd backend
cp .env.example .env            # then set JWT_SECRET (see the comment in the file)
npm install
npm run db:setup                # enables PostGIS and builds the schema from the entities
npm run seed                    # admin + test users and sample items
npm run seed:discovery          # optional: listings at known distances for discovery checks
npm run dev                     # http://localhost:5000  (health: /api/health)

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env            # set VITE_MAPBOX_TOKEN
npm install
npm run dev                     # http://localhost:5173
```

### Database setup
The schema is built directly from the TypeORM entities by `npm run db:setup` (TypeORM `synchronize`, plus `CREATE EXTENSION postgis`). It is safe to re-run: it only creates what is missing.

- **Start over from scratch:** `npm run db:setup -- --reset` drops every table first (**destroys all data**), then re-run `npm run seed`.
- **Connection:** `DB_*` values in `backend/.env` must match the database. The defaults in `.env.example` match `docker-compose.yml` (`postgres` / `postgres`, database `creh`).
- **Migrations are not used.** The files in `backend/src/migration/` are the old history and are not run by any setup step. Do not run `migration:run` against a database created by `db:setup`. `db:setup` is for local and disposable databases; before deploying to production, replace it with a generated baseline migration, because `synchronize` can drop columns when an entity changes.

### Test accounts (after `npm run seed`)
| Role | Email | Password |
|---|---|---|
| Admin | `admin@creh.com` | `admin` |
| Member | `test@creh.com` | `test` |

Admin access is controlled by the `role` column on `users`, not by email.

New registrations must verify their email before listing items or sending requests. With the default `EMAIL_PROVIDER=console`, the 6-digit code is printed in the API terminal. Seeded accounts are pre-verified.

## Scripts
| Where | Command | What it does |
|---|---|---|
| backend | `npm run dev` | Start API with auto-reload (`ts-node-dev --files`, needed to load `src/types/express.d.ts`) |
| backend | `npm run db:setup` | Create the extension and schema from the entities (`-- --reset` drops everything first) |
| backend | `npm run typecheck` | TypeScript check (also `lint` alias) |
| backend | `npm run migration:*` | Legacy migration commands, not part of the current setup |
| backend | `npm run seed` | Insert sample data |
| backend | `npm run seed:discovery [lat lng]` | Add `[P3]` listings at known distances for discovery checks |
| frontend | `npm run dev` / `build` / `lint` | Dev server, production build, oxlint |

## API overview
All routes are under `/api`. Everything except register, login, refresh, logout, discovery search, public item pages and a user's public reviews requires `Authorization: Bearer <token>`. Identity always comes from the token, never from the request body.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/verify`, `POST /auth/verify/resend` |
| Users | `GET/PATCH /users/me`, `PUT /users/me/location`, `POST /users/me/verify-community` |
| Resources | `GET /discovery/nearby?lat&lng&radius_m&category&availability&sort&limit&offset`, `POST /resources`, `GET /users/me/resources` |
| Requests | `POST /requests` (with `requested_start`/`requested_end`), `GET /users/me/requests`, `POST /requests/:id/{approve,reject,cancel,pickup,pay,return,review-return}` |
| Chat | `GET/POST /requests/:id/messages` (participants; admins only for disputed exchanges) |
| Reviews | `POST /reviews`, `GET /users/:id/reviews` |
| Admin | `GET /disputes`, `POST /disputes/:id/resolve` |
| Dev only | `POST /resources/seed` (when `ENABLE_DEV_ROUTES=true`) |

Errors use one shape: `{ "error": "message", "details"?: [...] }`.

## Configuration
Backend (`backend/.env`, see `.env.example`): DB settings, **`JWT_SECRET` (required)**, `JWT_EXPIRES_IN` (15m), `REFRESH_TOKEN_TTL_DAYS`, `EMAIL_PROVIDER` (`console` prints verification codes in the API log; `resend` needs `RESEND_API_KEY`), `MAPBOX_ACCESS_TOKEN` (optional, address search), `RATE_LIMIT_ENABLED`, `CORS_ORIGIN`, `ENABLE_DEV_ROUTES`, `LOG_LEVEL`.
Frontend (`frontend/.env`): `VITE_API_URL`, `VITE_MAPBOX_TOKEN`, `VITE_ENABLE_MOCK_FALLBACK`.

### Mock data fallback
When the API is unreachable or returns a 5xx, read-only screens show sample data from `frontend/src/mocks/` with an amber **Demo data** badge. Actions (create, accept, pay...) never fake success. It is on in `npm run dev` and off in production builds unless `VITE_ENABLE_MOCK_FALLBACK=true`.

## Project structure
```text
CREH/
├── SPEC.md                    # Spec-driven development tracker
├── docker-compose.yml         # PostGIS + Redis
├── docs/manual-tests/         # Per-phase manual checklists
├── backend/src/
│   ├── config/                # env loading and validation
│   ├── middleware/            # auth, validation, error handling
│   ├── routes/                # route table
│   ├── controllers/           # thin HTTP handlers
│   ├── services/              # business rules (requests + requestStateMachine, resources, tokens, verification, users, image storage)
│   ├── adapters/              # third-party seams: email (console/Resend), geocoder (Mapbox/none)
│   ├── schemas/               # Zod request schemas
│   ├── entity/                # TypeORM models
│   ├── migration/             # legacy migrations (unused; schema comes from db:setup)
│   ├── dbSetup.ts             # fresh-database bootstrap
│   └── seed.ts, seedDiscovery.ts
└── frontend/src/
    ├── lib/api.ts             # axios instance (auth header, 401 handling)
    ├── stores/authStore.ts    # session state
    ├── mocks/                 # demo-data fixtures + withMockFallback
    ├── components/, pages/
    └── types.ts
```

## Exchange lifecycle
`PENDING -> APPROVED -> ACTIVE -> RETURNED_PENDING_REVIEW -> COMPLETED`, or `-> DISPUTED -> RESOLVED_REFUNDED / RESOLVED_PAID_TO_OWNER`. A pending request can also end as `REJECTED` or `CANCELLED`, or become `SUPERSEDED` when another request for the same item is approved first. An `ACTIVE` loan past its due date is flagged `OVERDUE` by a periodic sweep (`OVERDUE_SWEEP_MINUTES`). Donations go from `APPROVED` straight to `COMPLETED` on pickup. A security deposit is optional (mock).

Every transition is defined once in `backend/src/services/requestStateMachine.ts` (action, who may do it, from-state, to-state). Approval runs in a transaction that locks the item, so only one request per item can win. The exact pickup location is shown to the borrower from `APPROVED` onward.
