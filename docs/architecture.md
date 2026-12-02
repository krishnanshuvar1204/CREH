# CREH architecture

Readers: developers joining the project and whoever operates it. API contract: [openapi.yaml](openapi.yaml). Operations: [runbook.md](runbook.md). Security review: [security-audit.md](security-audit.md).

## Components

```mermaid
flowchart LR
  B[Browser: React SPA<br/>Vite build] -->|HTTPS JSON /api| API[API: Express 5<br/>node dist/index.js]
  B -->|images| CDN[Cloudinary or /uploads]
  API --> PG[(PostgreSQL + PostGIS)]
  API --> R[(Redis)]
  W[Worker: node dist/worker.js] --> R
  W --> PG
  W -->|email| E[Resend]
  API -->|errors| S[Sentry, optional]
  W -->|errors| S
  B -->|errors| S
```

| Piece | Role |
|---|---|
| **API** | Routes → controllers → services. Zod validation, JWT auth, per-client rate limits, helmet headers. Stateless; run several behind a load balancer. |
| **Worker** | BullMQ consumers: notification email (retries + backoff), reminder sweep (overdue flagging, due-soon, overdue reminders, email outbox), reputation recompute. Run exactly one (more is safe but useless for the sweep). In dev it runs inside the API (`EMBED_WORKER=true`). |
| **PostgreSQL + PostGIS** | All durable state. `resources.location` is `geography(Point,4326)` with a GiST index. |
| **Redis** | BullMQ queues, discovery result cache, reputation cache. Losing Redis loses no data: queued emails stay `pending` in Postgres and are re-queued by the sweep; caches refill. |
| **Adapters** | `EmailProvider` (console / Resend), `ImageStorage` (local disk / Cloudinary), `Geocoder` (none / Mapbox), error tracking (none / Sentry). Each has a local implementation. |

## Request path

1. `helmet` headers, request id (`x-request-id`), JSON body (100 kB; 12 MB only on the three image routes).
2. `/api` router: per-client read/write budget → route middleware: `requireAuth` / `optionalAuth` → `requireVerified` / `requireAdmin` → content limiter → `validate(zod)`.
3. Controller → service. Services own every business rule (ownership, state machine, privacy).
4. Errors: `HttpError` → `{error, details?}` with its status; anything else → 500, logged with the request id and sent to Sentry.

## Data model

```mermaid
erDiagram
  users ||--o{ resources : owns
  users ||--o{ requests : "requests (requester)"
  users ||--o{ requests : "receives (owner_id)"
  resources ||--o{ requests : "is asked for"
  requests ||--o| disputes : "may have"
  requests ||--o{ messages : "chat"
  requests ||--o{ reviews : "reviewed in"
  users ||--o{ reviews : "writes / receives"
  users ||--o{ notifications : receives
  users ||--o{ refresh_tokens : sessions
  users ||--o{ email_verifications : codes
  users ||--o{ group_members : joins
  community_groups ||--o{ group_members : has
  community_groups ||--o{ group_announcements : posts
  users ||--o{ reports : files
  users ||--o{ audit_logs : "admin acts"

  users {
    int id PK
    string email UK
    string password_hash
    enum role "member|admin"
    enum verification_status
    decimal reputation_score "derived"
    geometry location "private home"
    timestamp suspended_at
    timestamp deleted_at
  }
  resources {
    int id PK
    int ownerId FK
    enum category
    enum resource_type "LOAN|DONATION"
    geography location "GiST"
    int sharing_radius_m
    enum availability
    text_array image_urls
    timestamptz hidden_at "moderation"
    timestamp deleted_at "soft delete"
  }
  requests {
    int id PK
    int resourceId FK
    int requesterId FK
    int owner_id FK
    enum status "state machine"
    timestamptz requested_start
    timestamptz requested_end
    timestamptz due_date
    decimal security_deposit_amount
  }
  reviews {
    int id PK
    int requestId FK
    int reviewerId FK
    int revieweeId FK
    int rating "1-5"
  }
  notifications {
    int id PK
    int user_id FK
    enum type
    string dedupe_key "unique per user"
    enum email_status
  }
  reports {
    int id PK
    int reporter_id FK
    enum target_type "user|resource"
    int target_id
    int target_user_id
    enum status
  }
  community_groups {
    int id PK
    string name_key UK
    int created_by FK
  }
  group_members {
    int group_id FK
    int user_id FK
    enum role "owner|member"
  }
  group_announcements {
    int id PK
    int group_id FK
    int author_id FK
  }
  disputes {
    int id PK
    int requestId FK
    string status
  }
  messages {
    int id PK
    int requestId FK
    int senderId FK
  }
  audit_logs {
    int id PK
    int admin_id FK
    string action
    string target_type
    int target_id
  }
  refresh_tokens {
    int id PK
    int user_id FK
    string token_hash
    uuid family_id
  }
  email_verifications {
    int id PK
    int user_id FK
    string code_hash
  }
```

### Integrity rules enforced by the database
- `UQ_requests_one_occupying_per_resource`: an item can be in at most one live exchange (approval race backstop).
- `UQ_reviews_request_reviewer`: one review per direction per exchange.
- `UQ_notifications_dedupe`: reminders and other repeatable notices are recorded once.
- `UQ_reports_open_per_reporter_target`: one open report per reporter and target.
- `UQ_group_members`, `UQ_community_groups_name_key`.

## Key flows

- **Exchange lifecycle**: one transition table in `services/requestStateMachine.ts`. Every action locks the resource row, then the request row (`FOR UPDATE`), re-checks the state, and commits; notifications, reputation recompute and discovery-cache invalidation run after commit.
- **Discovery**: `ST_DWithin` on the search radius *and* on each owner's sharing radius. Responses carry only an HMAC-offset pin (100-300 m) and a 50 m-rounded distance. Results are cached per geohash-8 cell with a generation counter that is bumped on any listing/availability/owner change.
- **Notifications**: row first (outbox), then a queued email. The sweep re-queues stale `pending` rows, so a Redis outage only delays email.
- **Reputation**: recomputed by a queued job (2 s debounce) after reviews and finished exchanges; read path cached 5 min.

## Schema management
- **Production**: migrations only. `src/migration/*ReleaseBaseline.ts` is the full v1 schema. New changes: edit entities → `npm run migration:generate -- src/migration/<Name>` against a database at the previous version → review → commit → `npm run db:migrate:prod` at deploy.
- **Local**: `npm run db:setup` (synchronize) is still available for disposable databases. To move a `db:setup` database onto migrations, run `npm run db:baseline` once (marks the baseline as applied).
- `legacy-migrations/` holds the pre-release history for reference; nothing runs it.
