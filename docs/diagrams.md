# CREH UML diagrams

Derived from the code in `backend/src` (entities, services, routes) and `frontend/src` (routes, pages). Diagrams are Mermaid, so they render on GitHub and in VS Code's Markdown preview. See also [architecture.md](architecture.md) for the deployment view and ER diagram.

Contents: [1. Use case](#1-use-case-diagram) · [2. Class](#2-class-diagrams) · [3. Activity](#3-activity-diagrams) · [4. State](#4-state-diagrams) · [5. Sequence](#5-sequence-diagrams)

---

## 1. Use case diagram

Mermaid has no native use-case notation, so actors are drawn as boxes and use cases as ovals. Generalisation is shown with `--|>`-style dotted arrows: Verified Member inherits everything a Visitor / Registered Member can do. The `System` actor is the BullMQ worker running scheduled jobs.

```mermaid
flowchart LR
  V([Visitor])
  M([Registered Member<br/>email unverified])
  VM([Verified Member])
  A([Admin])
  SYS([System / Worker])
  PAY([Razorpay])
  MAIL([Email provider])

  M -. inherits .-> V
  VM -. inherits .-> M
  A -. inherits .-> VM

  subgraph CREH["CREH: community resource exchange hub"]
    direction TB

    subgraph ACC["Account"]
      UC1([Register])
      UC2([Log in / log out])
      UC3([Refresh session])
      UC4([Verify email with code])
      UC5([Edit profile and avatar])
      UC6([Set home location])
      UC7([Request community verification])
    end

    subgraph DISC["Discovery"]
      UC8([Browse landing page])
      UC9([Search nearby resources<br/>map / list / filters])
      UC10([View resource details])
      UC11([View public profile<br/>reputation, reviews, badges])
    end

    subgraph LIST["Listings"]
      UC12([Create listing])
      UC13([Edit / pause / resume listing])
      UC14([Upload or remove images])
      UC15([Delete listing])
    end

    subgraph EXCH["Exchange"]
      UC16([Request to borrow or take])
      UC17([Approve / reject request])
      UC18([Cancel request])
      UC19([Pay security deposit])
      UC20([Confirm pickup])
      UC21([Return item])
      UC22([Confirm return or report issue])
      UC23([Chat about an exchange])
      UC24([Review the other party])
    end

    subgraph COMM["Community"]
      UC25([Browse and join groups])
      UC26([Create group])
      UC27([Post group announcement])
      UC28([Read notifications])
      UC29([Report user or listing])
    end

    subgraph MOD["Administration"]
      UC30([View analytics])
      UC31([Suspend / unsuspend user])
      UC32([Approve / reject community verification])
      UC33([Hide / unhide / remove listing])
      UC34([Resolve report])
      UC35([Resolve dispute])
      UC36([View audit log])
    end

    subgraph AUTO["Automated"]
      UC37([Flag overdue loans])
      UC38([Send due-soon and overdue reminders])
      UC39([Deliver notification emails])
      UC40([Recompute reputation])
    end
  end

  V --- UC1 & UC2 & UC8 & UC9 & UC10 & UC11
  M --- UC3 & UC4 & UC5 & UC6 & UC7 & UC25 & UC28 & UC24 & UC23 & UC21 & UC15
  VM --- UC12 & UC13 & UC14 & UC16 & UC17 & UC18 & UC19 & UC20 & UC22 & UC26 & UC27 & UC29
  A --- UC30 & UC31 & UC32 & UC33 & UC34 & UC35 & UC36
  SYS --- UC37 & UC38 & UC39 & UC40
  UC19 --- PAY
  UC39 --- MAIL

  UC16 -. include .-> UC10
  UC19 -. include .-> PAY
  UC17 -. extend: supersedes others .-> UC18
  UC22 -. extend: dispute .-> UC35
  UC34 -. extend: hide / remove / suspend .-> UC31
  UC34 -. extend .-> UC33
  UC16 & UC17 & UC20 & UC21 & UC22 & UC24 -. include .-> UC39
  UC22 & UC24 & UC35 -. include .-> UC40
  UC37 -. include .-> UC38
```

**Access rules behind the actors** (from `routes/index.ts` and `middleware/auth.ts`)

| Actor | Guard | Examples |
|---|---|---|
| Visitor | none / `optionalAuth` | discovery, resource details, public reviews |
| Registered Member | `requireAuth` | profile, chat, notifications, cancel, return, review, join group, delete own listing |
| Verified Member | `requireAuth` + `requireVerified` (email not `unverified`) | create listing, request item, create group, report |
| Admin | `requireAuth` + `requireAdmin` | everything under `/admin/*` and `/disputes/*` |

Admins can also read the chat of an exchange, but only once it is `DISPUTED` or resolved.

---

## 2. Class diagrams

### 2.1 Domain model (TypeORM entities)

```mermaid
classDiagram
  direction LR

  class User {
    +int id
    +string name
    +string email
    -string password_hash
    +UserRole role
    +VerificationStatus verification_status
    +string phone
    +string address
    +string avatar_url
    +string bio
    +decimal reputation_score
    -Point location
    +Date email_verified_at
    +Date suspended_at
    +Date deleted_at
  }
  class Resource {
    +int id
    +string title
    +string description
    +ResourceCategory category
    +ResourceType resource_type
    +geography location
    +int sharing_radius_m
    +int lending_duration_days
    +bool is_donation
    +string[] image_urls
    +ResourceAvailability availability
    +Date hidden_at
    +string hidden_reason
    +Date deleted_at
  }
  class Request {
    +int id
    +RequestStatus status
    +Date requested_start
    +Date requested_end
    +Date due_date
    +Date approved_at
    +Date picked_up_at
    +Date returned_at
    +decimal security_deposit_amount
    +bool deposit_paid
  }
  class Dispute {
    +int id
    +string reason
    +string status
    +string admin_notes
  }
  class Message {
    +int id
    +string text
    +string image_url
    +Date created_at
  }
  class Review {
    +int id
    +int rating
    +string comment
  }
  class Notification {
    +int id
    +NotificationType type
    +string title
    +string body
    +int request_id
    +string dedupe_key
    +Date read_at
    +EmailStatus email_status
    +int email_attempts
  }
  class Report {
    +int id
    +ReportTargetType target_type
    +int target_id
    +int target_user_id
    +ReportReason reason
    +ReportStatus status
    +string action_taken
    +string resolution_note
  }
  class AuditLog {
    +int id
    +string action
    +string target_type
    +int target_id
    +string note
  }
  class RefreshToken {
    +int id
    +string token_hash
    +uuid family_id
    +Date expires_at
    +Date revoked_at
  }
  class EmailVerification {
    +int id
    +string code_hash
    +Date expires_at
    +int attempts
    +Date consumed_at
  }
  class CommunityGroup {
    +int id
    +string name
    +string name_key
    +string description
  }
  class GroupMember {
    +int id
    +GroupRole role
    +Date joined_at
  }
  class GroupAnnouncement {
    +int id
    +string title
    +string body
  }

  class UserRole {
    <<enumeration>>
    member
    admin
  }
  class VerificationStatus {
    <<enumeration>>
    unverified
    email_verified
    community_pending
    community_verified
  }
  class ResourceType {
    <<enumeration>>
    LOAN
    DONATION
  }
  class ResourceAvailability {
    <<enumeration>>
    AVAILABLE
    RESERVED
    BORROWED
    UNAVAILABLE
  }
  class RequestStatus {
    <<enumeration>>
    PENDING
    APPROVED
    REJECTED
    CANCELLED
    SUPERSEDED
    ACTIVE
    OVERDUE
    RETURNED_PENDING_REVIEW
    COMPLETED
    DISPUTED
    RESOLVED_REFUNDED
    RESOLVED_PAID_TO_OWNER
  }

  User "1" --> "*" Resource : owns
  Resource "1" --> "*" Request : is asked for
  User "1" --> "*" Request : requester
  User "1" --> "*" Request : owner_id
  Request "1" --> "0..1" Dispute : may have
  User "1" --> "*" Dispute : raised_by
  Request "1" --> "*" Message : chat
  User "1" --> "*" Message : sender
  Request "1" --> "*" Review : reviewed in
  User "1" --> "*" Review : reviewer
  User "1" --> "*" Review : reviewee
  User "1" --> "*" Notification : receives
  User "1" --> "*" RefreshToken : sessions
  User "1" --> "*" EmailVerification : codes
  User "1" --> "*" AuditLog : admin acts
  User "1" --> "*" Report : reporter
  User "1" --> "*" CommunityGroup : created_by
  CommunityGroup "1" *-- "*" GroupMember
  User "1" --> "*" GroupMember : joins
  CommunityGroup "1" *-- "*" GroupAnnouncement
  User "1" --> "*" GroupAnnouncement : author

  User ..> UserRole
  User ..> VerificationStatus
  Resource ..> ResourceType
  Resource ..> ResourceAvailability
  Request ..> RequestStatus
```

`Report` points at its target by `target_type` + `target_id` without a foreign key, so a hard-deleted target never blocks moderation. `Notification.request_id` is likewise a plain integer.

### 2.2 Backend layers

Routes → controllers → services → entities, with adapters hiding every third-party dependency. Controllers are thin function modules; services own business rules.

```mermaid
classDiagram
  direction TB

  namespace Middleware {
    class AuthMiddleware {
      +requireAuth()
      +optionalAuth()
      +requireVerified()
      +requireAdmin()
    }
    class RateLimit {
      +readLimiter
      +writeLimiter
      +loginLimiter
      +chatLimiter
      +reportLimiter
    }
    class Validate {
      +validate(zodSchema, source)
    }
    class ErrorHandler {
      +handle(err) HttpError or 500
    }
  }

  namespace Controllers {
    class AuthController
    class UserController
    class ResourceController
    class RequestController
    class PaymentController {
      +createOrder()
      +verifyPayment()
    }
    class DiscoveryController
    class ChatController
    class ReviewController
    class GroupController
    class NotificationController
    class AdminController
  }

  namespace Services {
    class TokenService {
      +signAccessToken()
      +startSession()
      +rotateRefreshToken()
      +revokeAllForUser()
    }
    class VerificationService {
      +sendVerificationCode()
      +verifyEmail()
      +resendVerificationCode()
    }
    class UserService
    class ResourceService {
      +createResource()
      +updateResource()
      +deleteResource()
      +addImage()
    }
    class RequestService {
      +createRequest()
      +approveRequest()
      +pickupRequest()
      +returnResource()
      +ownerReviewReturn()
      +resolveDispute()
      +markOverdueRequests()
      +payDeposit()
    }
    class RequestStateMachine {
      <<module>>
      +RULES
      +OCCUPYING
      +TERMINAL
      +transition(action, actor, current) RequestStatus
    }
    class DiscoveryService {
      +searchNearby()
    }
    class DiscoveryCache {
      +searchNearbyCached()
      +invalidateDiscovery()
    }
    class NotificationService {
      +notify()
      +notifyMany()
      +sendNotificationEmail()
      +requeuePendingEmails()
    }
    class ReminderService {
      +runReminderSweep()
      +runDueSoon()
    }
    class ReputationService {
      +computeScore()
      +recomputeReputation()
    }
    class ReviewService
    class GroupService
    class ReportService {
      +createReport()
      +resolveReport()
    }
    class AdminService {
      +suspendUser()
      +hideResource()
      +decideVerification()
      +audit()
    }
    class AnalyticsService
  }

  namespace Infrastructure {
    class AppDataSource {
      <<TypeORM + PostGIS>>
    }
    class Queues {
      +enqueueEmail()
      +scheduleDueSoon()
      +enqueueReputation()
      +registerSweep()
    }
    class Worker {
      +startWorkers()
    }
    class Cache {
      +cacheGet()
      +cacheSet()
      +cacheIncr()
    }
  }

  namespace Adapters {
    class EmailProvider {
      <<interface>>
      +send(message)
    }
    class ConsoleEmailProvider
    class GmailSmtpEmailProvider
    class ImageStorage {
      <<interface>>
      +signUpload()
      +save()
      +remove()
    }
    class LocalImageStorage
    class CloudinaryImageStorage
    class Geocoder {
      <<interface>>
      +forward()
      +reverse()
    }
    class NoopGeocoder
    class MapboxGeocoder
  }

  EmailProvider <|.. ConsoleEmailProvider
  EmailProvider <|.. GmailSmtpEmailProvider
  ImageStorage <|.. LocalImageStorage
  ImageStorage <|.. CloudinaryImageStorage
  Geocoder <|.. NoopGeocoder
  Geocoder <|.. MapboxGeocoder

  AuthController --> TokenService
  AuthController --> VerificationService
  UserController --> UserService
  ResourceController --> ResourceService
  RequestController --> RequestService
  PaymentController --> RequestService
  DiscoveryController --> DiscoveryCache
  ChatController --> RequestService : assertChatAccess
  ReviewController --> ReviewService
  GroupController --> GroupService
  NotificationController --> NotificationService
  AdminController --> AdminService
  AdminController --> ReportService
  AdminController --> AnalyticsService

  RequestService --> RequestStateMachine
  RequestService --> NotificationService
  RequestService --> DiscoveryCache
  RequestService --> Queues
  DiscoveryCache --> DiscoveryService
  DiscoveryCache --> Cache
  NotificationService --> Queues
  NotificationService --> EmailProvider
  ReminderService --> RequestService : markOverdueRequests
  ReminderService --> NotificationService
  ReviewService --> NotificationService
  ReviewService --> Queues
  ReputationService --> Cache
  GroupService --> NotificationService
  ReportService --> AdminService
  AdminService --> NotificationService
  AdminService --> TokenService
  AdminService --> DiscoveryCache
  VerificationService --> EmailProvider
  UserService --> Geocoder
  ResourceService --> ImageStorage
  ResourceService --> DiscoveryCache
  Worker --> NotificationService
  Worker --> ReminderService
  Worker --> ReputationService
  Queues ..> Worker : BullMQ jobs via Redis
```

### 2.3 Frontend structure

```mermaid
classDiagram
  direction LR

  class App {
    QueryClientProvider
    BrowserRouter
  }
  class Layout {
    <<component>>
    nav, NotificationBell, Outlet
  }
  class AuthStore {
    <<zustand>>
    +token
    +refreshToken
    +user
    +setSession()
    +setTokens()
    +clear()
  }
  class ApiClient {
    <<axios>>
    +request interceptor adds Bearer
    +response interceptor refreshes on 401
  }
  class MockFallback {
    withMockFallback()
  }

  class LandingPage
  class AuthPage
  class VerifyEmailPage
  class DiscoveryPage
  class DashboardPage {
    route /profile
  }
  class SettingsPage
  class UserProfilePage
  class GroupsPage
  class GroupDetailPage
  class AdminLayout
  class AdminOverview
  class AdminUsers
  class AdminListings
  class AdminReports
  class AdminDashboard {
    route /admin/disputes
  }

  class ChatModal
  class ResourceFormModal
  class ReviewModal
  class ReportModal
  class NotificationBell
  class ReputationBadges
  class VerifiedBadge

  App --> Layout
  App --> AuthPage
  Layout --> LandingPage
  Layout --> DiscoveryPage
  Layout --> DashboardPage
  Layout --> VerifyEmailPage
  Layout --> SettingsPage
  Layout --> UserProfilePage
  Layout --> GroupsPage
  Layout --> GroupDetailPage
  Layout --> AdminLayout
  Layout *-- NotificationBell
  AdminLayout --> AdminOverview
  AdminLayout --> AdminUsers
  AdminLayout --> AdminListings
  AdminLayout --> AdminReports
  AdminLayout --> AdminDashboard

  DashboardPage ..> ChatModal
  DashboardPage ..> ResourceFormModal
  DashboardPage ..> ReviewModal
  UserProfilePage ..> ReportModal
  UserProfilePage ..> ReputationBadges
  DiscoveryPage ..> VerifiedBadge

  AuthPage ..> AuthStore
  Layout ..> AuthStore
  ApiClient ..> AuthStore
  DiscoveryPage ..> ApiClient
  DashboardPage ..> ApiClient
  AdminOverview ..> MockFallback
  MockFallback ..> ApiClient
```

---

## 3. Activity diagrams

### 3.1 Exchange lifecycle (loan or donation)

Swim lanes show who performs each step. The decision nodes match `RequestService` and the transition table in `requestStateMachine.ts`.

```mermaid
flowchart TD
  start((Start)) --> find

  subgraph REQ["Requester"]
    find[Find item via nearby search] --> ask[Open item, choose dates, optionally offer deposit]
    ask --> submit[Submit request]
    pay[Pay deposit via Razorpay]
    arrive[Meet owner at the exact pickup spot]
    giveback[Press Return]
    cancelR[Cancel request]
  end

  subgraph SYSA["System checks"]
    v1{Verified email,<br/>not own item,<br/>item AVAILABLE,<br/>dates valid,<br/>no duplicate pending?}
    err1[/Reject with 400 / 403 / 409/]
    created[Create request PENDING<br/>notify owner]
    sup[Mark all other PENDING requests SUPERSEDED<br/>notify those requesters<br/>item becomes RESERVED]
    dep{Deposit required<br/>and unpaid?}
    block[/409: borrower has not paid/]
    typ{Donation?}
    due[Set due_date = end of last day<br/>item BORROWED<br/>schedule due-soon job]
    gone[Request COMPLETED<br/>item UNAVAILABLE]
    sweep{Now past due_date?}
    over[Sweep flags request OVERDUE<br/>notify both parties]
    ret[Request RETURNED_PENDING_REVIEW<br/>notify owner]
    ok[Request COMPLETED<br/>item AVAILABLE]
    disp[Request DISPUTED<br/>create Dispute]
    rep[Enqueue reputation recompute<br/>for both parties]
  end

  subgraph OWN["Owner"]
    decide{Approve?}
    reject[Reject request]
    handover[Hand item over<br/>press Confirm pickup]
    inspect{Item returned<br/>in good condition?}
  end

  subgraph ADM["Admin"]
    resolve{Rule in favour of}
    refund[RESOLVED_REFUNDED<br/>item AVAILABLE]
    toowner[RESOLVED_PAID_TO_OWNER<br/>item UNAVAILABLE]
  end

  submit --> v1
  v1 -- no --> err1 --> endx
  v1 -- yes --> created --> decide
  created -.-> cancelR
  cancelR --> cancelled[Request CANCELLED<br/>notify other party]
  decide -- no --> reject --> endx
  decide -- yes --> sup --> pay
  sup --> arrive
  pay --> arrive
  arrive --> handover --> dep
  dep -- yes --> block --> pay
  dep -- no --> typ
  typ -- yes --> gone --> rep
  typ -- no --> due --> sweep
  sweep -- yes --> over --> giveback
  sweep -- no, returned in time --> giveback
  giveback --> ret --> inspect
  inspect -- yes --> ok --> rep
  inspect -- no, report issue --> disp --> resolve
  resolve -- borrower --> refund --> rep
  resolve -- owner --> toowner --> rep
  rep --> review[Both parties may leave a 1 to 5 star review]
  review --> endx
  cancelled --> endx
  endx(((End)))
```

### 3.2 Registration, email verification and sign-in

```mermaid
flowchart TD
  s((Start)) --> reg[Submit name, email, password]
  reg --> dup{Email already used?}
  dup -- yes --> e1[/409 Email already in use/] --> done
  dup -- no --> create[Hash password with bcrypt, create user: unverified]
  create --> code[Generate 6-digit code, store SHA-256 hash,<br/>invalidate older codes, email the code]
  code --> sess[Issue access JWT + refresh token<br/>new rotation family]
  sess --> ver[Enter code on Verify page]
  ver --> chk{Active code?<br/>not expired, attempts under 5}
  chk -- no --> expired[/Code expired or too many attempts/]
  expired --> resend{Resend allowed?<br/>60 s cool-down}
  resend -- no --> wait[/429 wait a minute/] --> ver
  resend -- yes --> code
  chk -- yes --> match{Code matches?<br/>timing-safe compare}
  match -- no --> inc[Increment attempts] --> ver
  match -- yes --> ok[Consume code in a transaction<br/>user becomes email_verified]
  ok --> loc[Set home location by pin or address search]
  loc --> opt{Request community verification?}
  opt -- yes --> pend[Status community_pending<br/>admin approves or rejects later]
  opt -- no --> use
  pend --> use[Create listings, request items, join groups]
  use --> done(((End)))
```

### 3.3 Background reminder sweep

Repeats every `OVERDUE_SWEEP_MINUTES`. Everything is idempotent through notification dedupe keys.

```mermaid
flowchart TD
  t((Scheduler fires<br/>reminder-sweep)) --> a[UPDATE ACTIVE requests with due_date in the past<br/>to OVERDUE, returning ids]
  a --> b{Any newly overdue?}
  b -- yes --> c[Notify borrower and owner<br/>dedupe key overdue:id:role]
  b -- no --> d
  c --> d[Find ACTIVE requests due within DUE_SOON_HOURS]
  d --> e[Notify borrower<br/>dedupe key due_soon:id]
  e --> f[For each OVERDUE request compute days late]
  f --> g{1 day or more,<br/>within reminder cap?}
  g -- no --> j
  g -- yes --> h[Notify borrower daily<br/>dedupe key per day]
  h --> i{Days at least<br/>OVERDUE_ESCALATION_DAYS?}
  i -- yes --> i2[Also notify owner] --> j
  i -- no --> j
  j[Re-queue emails still pending after 2 minutes<br/>outbox safety net] --> k[Log counts]
  k --> u(((End)))
```

---

## 4. State diagrams

### 4.1 Request (exchange) status

Edge labels are `action [actor]` from the `RULES` table. `OVERDUE` is set only by the system sweep. `SUPERSEDED` is set when a different request for the same item is approved.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> PENDING : create

  PENDING --> APPROVED : approve [owner]
  PENDING --> REJECTED : reject [owner]
  PENDING --> CANCELLED : cancel [requester]
  PENDING --> SUPERSEDED : another request approved

  APPROVED --> ACTIVE : pickup, loan [owner]
  APPROVED --> COMPLETED : pickup, donation [owner]
  APPROVED --> CANCELLED : cancel [requester or owner]

  ACTIVE --> OVERDUE : mark_overdue [system]
  ACTIVE --> RETURNED_PENDING_REVIEW : return [requester]
  OVERDUE --> RETURNED_PENDING_REVIEW : return [requester]

  RETURNED_PENDING_REVIEW --> COMPLETED : confirm_return [owner]
  RETURNED_PENDING_REVIEW --> DISPUTED : report_issue [owner]

  DISPUTED --> RESOLVED_REFUNDED : resolve_refund [admin]
  DISPUTED --> RESOLVED_PAID_TO_OWNER : resolve_to_owner [admin]

  REJECTED --> [*]
  CANCELLED --> [*]
  SUPERSEDED --> [*]
  COMPLETED --> [*]
  RESOLVED_REFUNDED --> [*]
  RESOLVED_PAID_TO_OWNER --> [*]

  note right of APPROVED
    Occupying states (one request per item at a time,
    enforced by a partial unique index):
    APPROVED, ACTIVE, OVERDUE,
    RETURNED_PENDING_REVIEW, DISPUTED
  end note
```

### 4.2 Resource availability

Driven by request transitions; the owner can only pause or resume while no exchange is in flight. Soft deletion and admin hiding are orthogonal (`deleted_at`, `hidden_at`).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> AVAILABLE : listing created

  AVAILABLE --> RESERVED : request approved
  RESERVED --> AVAILABLE : approved request cancelled
  RESERVED --> BORROWED : pickup, loan
  RESERVED --> UNAVAILABLE : pickup, donation

  BORROWED --> AVAILABLE : return confirmed
  BORROWED --> AVAILABLE : dispute resolved for borrower
  BORROWED --> UNAVAILABLE : dispute resolved for owner

  AVAILABLE --> UNAVAILABLE : owner pauses
  UNAVAILABLE --> AVAILABLE : owner resumes

  AVAILABLE --> [*] : soft delete (no open exchange)
  UNAVAILABLE --> [*] : soft delete

  note right of BORROWED
    Stays BORROWED while the request is
    OVERDUE, RETURNED_PENDING_REVIEW or DISPUTED
  end note
```

### 4.3 User verification and account

```mermaid
stateDiagram-v2
  direction LR
  [*] --> unverified : register
  unverified --> email_verified : correct 6-digit code
  email_verified --> community_pending : submit note (needs home location)
  community_pending --> community_verified : admin approves
  community_pending --> email_verified : admin rejects
  email_verified --> community_verified : admin approves directly

  state Account {
    direction LR
    [*] --> Active
    Active --> Suspended : admin suspends\n(all refresh tokens revoked)
    Suspended --> Active : admin unsuspends
    Active --> Deleted : deleted_at set
  }

  note left of unverified
    Cannot create listings, requests,
    groups or reports (requireVerified)
  end note
```

### 4.4 Report, dispute and notification email

```mermaid
stateDiagram-v2
  direction LR

  state "Report" as RP {
    [*] --> OPEN : member files report\n(one open per reporter and target)
    OPEN --> RESOLVED : admin acts or confirms
    OPEN --> DISMISSED : admin dismisses, no action
    RESOLVED --> OPEN : follow-up action refused,\nreport reopened
  }

  state "Dispute" as DP {
    [*] --> D_OPEN : owner reports issue
    D_OPEN --> D_RESOLVED : admin rules
    D_RESOLVED --> [*]
  }

  state "Notification email" as NE {
    [*] --> pending : notify(), email wanted
    [*] --> skipped : notify(), email: false
    pending --> sent : provider accepted
    pending --> pending : failed, retry with backoff
    pending --> failed : retries exhausted
  }
```

---

## 5. Sequence diagrams

### 5.1 Sign-in and silent token refresh

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant FE as React SPA<br/>(AuthStore + axios)
  participant API as Express API
  participant TS as TokenService
  participant DB as PostgreSQL

  U->>FE: enter email + password
  FE->>API: POST /auth/login
  API->>DB: SELECT user (+ password_hash)
  API->>API: bcrypt.compare, check suspended_at
  API->>TS: startSession(userId)
  TS->>DB: INSERT refresh_token (hash, new family_id)
  TS-->>API: access JWT + opaque refresh token
  API-->>FE: 200 {token, refreshToken, user}
  FE->>FE: store in localStorage + AuthStore

  Note over FE,API: later, the access token expires
  FE->>API: GET /users/me/requests (Bearer expired)
  API-->>FE: 401
  FE->>API: POST /auth/refresh {refreshToken}
  API->>TS: rotateRefreshToken(raw)
  TS->>DB: find by token_hash
  alt token unknown or expired
    TS-->>API: 401
    API-->>FE: 401
    FE->>FE: AuthStore.clear(), go to /auth
  else token already revoked (reuse = theft)
    TS->>DB: revoke whole family_id
    TS-->>API: 401 "already used"
    API-->>FE: 401
  else valid
    TS->>DB: atomic UPDATE revoked_at WHERE revoked_at IS NULL
    TS->>DB: INSERT new refresh_token (same family)
    TS-->>API: new access + refresh token
    API-->>FE: 200
    FE->>API: retry original request with new token
    API-->>FE: 200 data
  end
```

### 5.2 Owner approves a request

The pessimistic locks (resource first, then request) make concurrent approvals for one item serialise, so exactly one request wins.

```mermaid
sequenceDiagram
  autonumber
  actor O as Owner
  participant FE as Dashboard
  participant API as Express API
  participant MW as Middleware
  participant RC as RequestController
  participant RS as RequestService
  participant SM as StateMachine
  participant DB as PostgreSQL
  participant DC as DiscoveryCache
  participant NS as NotificationService
  participant Q as BullMQ / Redis

  O->>FE: click Approve
  FE->>API: POST /requests/:id/approve
  API->>MW: rate limit, requireAuth, validate params
  MW-->>RC: req.user
  RC->>RS: approveRequest(userId, requestId)
  RS->>DB: loadRequest (resource, owner, requester)
  RS->>RS: actor = owner or requester, else 403

  rect rgb(235, 245, 255)
    Note over RS,DB: transaction
    RS->>DB: SELECT resource FOR UPDATE
    RS->>DB: SELECT request FOR UPDATE
    RS->>SM: transition("approve", owner, PENDING)
    SM-->>RS: APPROVED (or 403 / 409)
    RS->>DB: check resource AVAILABLE, not deleted
    RS->>DB: UPDATE request APPROVED, approved_at
    RS->>DB: UPDATE resource RESERVED
    RS->>DB: UPDATE other PENDING requests to SUPERSEDED RETURNING id
  end

  RS->>DC: invalidateDiscovery("request.approve")
  DC->>Q: INCR discovery:gen (Redis)
  RS->>NS: notify(requester, REQUEST_APPROVED)
  NS->>DB: INSERT notification ON CONFLICT DO NOTHING
  NS->>Q: enqueueEmail(notificationId)
  loop each superseded requester
    RS->>NS: notify(REQUEST_SUPERSEDED)
  end
  RS-->>RC: updated request
  RC->>RS: toViewerRequest(r, ownerId)
  RC-->>FE: 200 request (exact location visible to borrower)
  FE-->>O: card moves to Approved
```

### 5.3 Deposit payment (Razorpay)

```mermaid
sequenceDiagram
  autonumber
  actor B as Borrower
  participant FE as React SPA
  participant API as Express API
  participant PC as PaymentController
  participant RS as RequestService
  participant RZ as Razorpay
  participant DB as PostgreSQL
  participant NS as NotificationService

  B->>FE: Pay deposit on approved request
  FE->>API: POST /create-order {requestId, currency}
  API->>PC: createOrder
  PC->>RS: assertPayableDeposit(userId, requestId)
  RS->>DB: load request
  RS-->>PC: ok (APPROVED, requester, deposit > 0, unpaid)
  PC->>RZ: orders.create(amount in paise)
  RZ-->>PC: order id
  PC-->>FE: {order_id, amount, currency}

  FE->>RZ: open Checkout, user pays
  RZ-->>FE: order_id, payment_id, signature

  FE->>API: POST /verify-payment {ids, signature, requestId}
  API->>PC: verifyPayment
  PC->>PC: HMAC-SHA256(order_id|payment_id) vs signature (timing-safe)
  alt signature invalid
    PC-->>FE: 400 Invalid payment signature
  else valid
    PC->>RS: payDeposit(userId, requestId)
    RS->>DB: UPDATE request deposit_paid = true
    RS->>NS: notify(owner, DEPOSIT_PAID)
    PC-->>FE: 200 {success, request}
    FE-->>B: "Collect the item from the owner"
  end
```

### 5.4 Nearby discovery with cache

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant FE as DiscoveryPage
  participant API as Express API
  participant DC as DiscoveryCache
  participant R as Redis
  participant DS as DiscoveryService
  participant DB as PostgreSQL + PostGIS

  V->>FE: move map / change filters
  FE->>API: GET /discovery/nearby?lat&lng&radius&category&sort
  API->>API: validate query (zod)
  API->>DC: searchNearbyCached(params)
  DC->>DC: snap origin to geohash(8) cell centre
  DC->>R: GET discovery:gen
  alt cache off or Redis down
    DC->>DS: searchNearby(snapped)
    DC-->>API: result, X-Cache: BYPASS
  else Redis up
    DC->>R: GET key (gen, cell, radius, filters, sort, page)
    alt hit
      R-->>DC: cached result
      DC-->>API: result, X-Cache: HIT
    else miss
      DC->>DS: searchNearby(snapped)
      DS->>DB: ST_DWithin on location and on sharing_radius_m,<br/>exclude hidden, deleted, suspended owners
      DB-->>DS: rows
      DS->>DS: obfuscate coordinates, round distance to 50 m
      DS-->>DC: result
      DC->>R: SETEX key (TTL)
      DC-->>API: result, X-Cache: MISS
    end
  end
  API-->>FE: 200 items + total + has_more
  FE-->>V: pins and cards
```

### 5.5 Notification delivery and scheduled reminders

```mermaid
sequenceDiagram
  autonumber
  participant SVC as Any service
  participant NS as NotificationService
  participant DB as PostgreSQL
  participant Q as BullMQ (Redis)
  participant W as Worker
  participant RM as ReminderService
  participant EP as EmailProvider
  actor U as Recipient

  SVC->>NS: notify({userId, type, dedupeKey})
  NS->>DB: INSERT ... ON CONFLICT (user, dedupe_key) DO NOTHING
  alt duplicate
    NS-->>SVC: null (already notified)
  else new row, email_status = pending
    NS->>Q: add "send" job (attempts, exponential backoff)
    Note over NS,Q: Redis down? Log and continue, the sweep re-queues later
    NS-->>SVC: notification id
  end

  Q->>W: deliver job
  W->>NS: sendNotificationEmail(id)
  NS->>DB: load notification + user
  NS->>EP: send(to, subject, body)
  alt provider ok
    EP-->>U: email
    NS->>DB: email_status = sent
  else provider error
    NS->>DB: email_attempts + 1, email_error
    NS-->>W: throw, BullMQ retries
    Note over W,DB: after the last attempt: email_status = failed
  end

  loop every OVERDUE_SWEEP_MINUTES
    Q->>W: "sweep" job
    W->>RM: runReminderSweep()
    RM->>DB: flag ACTIVE past due as OVERDUE
    RM->>NS: notify overdue / due-soon / daily reminders
    RM->>NS: requeuePendingEmails() (older than 2 min)
    NS->>Q: re-add pending email jobs
  end
```

### 5.6 Admin resolves a report

```mermaid
sequenceDiagram
  autonumber
  actor M as Member
  actor A as Admin
  participant API as Express API
  participant RP as ReportService
  participant AD as AdminService
  participant TS as TokenService
  participant DC as DiscoveryCache
  participant NS as NotificationService
  participant DB as PostgreSQL

  M->>API: POST /reports {target, reason}
  API->>RP: createReport
  RP->>DB: INSERT (unique open report per reporter + target)
  API-->>M: 201

  A->>API: POST /admin/reports/:id/resolve {outcome, action, note}
  API->>API: requireAuth + requireAdmin + validate
  API->>RP: resolveReport(adminId, id, input)
  RP->>DB: load report, must be OPEN
  RP->>DB: UPDATE status WHERE status = 'OPEN' (claim)
  alt action = hide_resource / remove_resource
    RP->>AD: hideResource / removeResource
    AD->>DB: set hidden_at or soft delete
    AD->>DC: invalidateDiscovery
    AD->>DB: audit log row
  else action = suspend_user
    RP->>AD: suspendUser
    AD->>DB: set suspended_at
    AD->>TS: revokeAllForUser
    AD->>DC: invalidateDiscovery
    AD->>DB: audit log row
  end
  opt follow-up action refused (e.g. exchange in progress)
    RP->>DB: reopen report (status = OPEN)
    RP-->>API: error 409
  end
  RP->>DB: audit(report.resolved)
  RP->>NS: notify(reporter, MODERATION_NOTICE)
  RP-->>API: {id, status, action_taken}
  API-->>A: 200
```
