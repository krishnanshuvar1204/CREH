# No-show handling and pickup reminders: what was, what changed

Scope: the "paid but uncollected item (no-show)" part of the deposits and payments lifecycle
([deposits-payments-lifecycle.md](deposits-payments-lifecycle.md)).

## 1. Who decides that an item was uncollected?

| | Before | After |
|---|---|---|
| Decider | Nobody. The system **inferred** a no-show: the request was still `APPROVED` after the pickup window, so the sweep cancelled it. | Two separate paths. **Timeout**: still automatic, but it only cancels and refunds. It never blames anyone. **Owner report**: the owner explicitly says "they never came". Only this path can affect reputation. |
| Evidence of fault | None. A borrower who never showed and an owner who forgot to press "confirm pickup" ended the same way. | The owner's report is recorded (`no_show_reported_at`), separate from a plain timeout (which leaves it empty). |
| Reputation | "Reputation penalties for no-shows" was listed as **not built**. | A no-show lowers reputation **only if the owner opts in** when reporting. Never automatic. |
| Deposit | Full refund on timeout. | Full refund on both paths. Nothing changed hands, so no money is kept. |

## 2. Part 1: reminders before the window closes

**Before:** the reminder sweep sent only "due soon" (borrower) and "overdue" (both). Nobody was warned about an `APPROVED`
request nearing its auto-cancel. The first message anyone got was the cancellation itself, for both the unpaid-deposit
window and the pickup window.

**After:** `remindApprovedDeadlines()` in [lifecycleService.ts](../backend/src/services/lifecycleService.ts) runs on every sweep,
just before `cancelStaleApprovals`.

- It finds `APPROVED` requests whose cancel time falls within the next `PICKUP_WARN_HOURS` (default 24).
- The cancel time is the **earliest** of the payment deadline (unpaid deposit only) and the pickup deadline. It uses the
  same rules as the cancel query.
- Who is told what:

| Situation | Owner | Borrower |
|---|---|---|
| Deposit unpaid | nothing (nothing to do) | `payment_reminder`: pay or it is cancelled in about N hours |
| Paid / no deposit, not handed over | `pickup_reminder`: confirm the handover, or report a no-show before it auto-cancels | `pickup_reminder`: collect it or it is cancelled and refunded |

- Each notice is sent once per user per request (dedupe keys `pay_warn:<id>:borrower`, `pickup_warn:<id>:owner|borrower`),
  so repeated sweeps never duplicate them.

## 3. Part 2: owner-reported no-show with an optional reputation penalty

**New action** `report_no_show` (owner only, `APPROVED` to `CANCELLED`) in
[requestStateMachine.ts](../backend/src/services/requestStateMachine.ts), exposed as `POST /requests/:requestId/no-show`
with body `{ "penalize": boolean }` (default `false`).

Rules, in [requestService.ts](../backend/src/services/requestService.ts) `reportNoShow`:

- Only the owner can do it (others get 403). The request must still be `APPROVED` (otherwise 409).
- Not allowed until `NO_SHOW_REPORT_AFTER_HOURS` (default 24) after the requested start. For donations, which have no start
  date, the clock starts at approval. The borrower may still turn up on the day. This is always earlier than the
  automatic cancel, which gives the owner a window to decide before the system does.
- Cancels the request, refunds the deposit in full, and makes the item `AVAILABLE` again.
- Sets `no_show_reported_at`. Sets `no_show_penalty = true` **only if** the owner ticked "Also lower their reputation score".
- Tells the borrower what happened, whether the deposit is refunded, and whether the owner chose to lower their score.

### How the penalty works

Reputation formula ([reputationService.ts](../backend/src/services/reputationService.ts)):

```
Before: score = clamp( bayesianRating + completionBonus + verificationBonus , 0, 5 )
After : score = clamp( bayesianRating + completionBonus + verificationBonus - noShowPenalty , 0, 5 )
```

- Only requests with `no_show_penalty = true` count. A timeout or a report without the checkbox never does.
- Each penalised no-show removes `NO_SHOW_REPUTATION_PENALTY` (default 0.25). It fades with the same 365-day half-life as
  reviews, so an old mistake matters less.
- The total is capped at `NO_SHOW_PENALTY_CAP` (default 1.0), so a borrower can never be driven to zero by repeated reports.
- Example (email-verified, no history, base 4.05): one fresh penalised no-show gives 3.80. After a year about 3.93. Ten
  reports give 3.05 (the cap).

## 4. Everything that changed

| Area | File | Change |
|---|---|---|
| Config | `backend/src/config/env.ts`, `backend/.env.example`, `docs/runbook.md` | New: `PICKUP_WARN_HOURS` (24), `NO_SHOW_REPORT_AFTER_HOURS` (24), `NO_SHOW_REPUTATION_PENALTY` (0.25), `NO_SHOW_PENALTY_CAP` (1) |
| Database | `backend/src/migration/1796486600000-NoShowReportAndReminders.ts` | `requests.no_show_reported_at`, `requests.no_show_penalty`, partial index, 3 new notification enum values |
| Entities | `entity/Request.ts`, `entity/Notification.ts` | New columns; types `pickup_reminder`, `payment_reminder`, `no_show_reported` |
| State machine | `services/requestStateMachine.ts` | New `report_no_show` action and rule |
| Reminders | `services/lifecycleService.ts` | `remindApprovedDeadlines`; the sweep result now includes `warned` |
| No-show | `services/requestService.ts`, `controllers/RequestController.ts`, `schemas/index.ts`, `routes/index.ts` | `reportNoShow` and the `POST /requests/:id/no-show` route |
| Reputation | `services/reputationService.ts` | `noShowPenalty` term in `computeScore`; penalised no-shows loaded per borrower |
| API docs | `docs/openapi.yaml` | New endpoint |
| Frontend | `frontend/src/pages/DashboardPage.tsx`, `frontend/src/types.ts` | "Report no-show" button and dialog with the opt-in checkbox, hint text, and an outcome note on the cancelled card |

## 5. Deploying

1. Run `npm run db:migrate` in `backend/`. Existing rows get `no_show_penalty = false`, so no score changes.
2. Optional: set the four new env vars. The defaults are listed above.

## 6. Limits and open decisions

- **Not tested against a live database or in a browser.** Both TypeScript projects compile, and the score arithmetic was
  checked in isolation. The migration, the reminder SQL, the new endpoint and the new dialog have not been run end to end.
- **No contest path.** A borrower cannot dispute a penalised no-show. The safeguards are that it is opt-in, small, fades
  and is capped, and the borrower is told. A "contest, then an admin rules" flow would be the natural follow-up. Say if
  you want it.
- **Reports must come before the timeout.** The owner has from `NO_SHOW_REPORT_AFTER_HOURS` until `NO_SHOW_GRACE_HOURS` (default 24h to 48h
  after the start). After the system cancels, a no-show can no longer be reported or penalised.
- **No fee.** A no-show costs the borrower reputation only. The deposit is always refunded in full.
- **Reminders depend on the sweep interval** (`OVERDUE_SWEEP_MINUTES`). A warning can arrive that much later than the
  exact warn time.
- **Unpaid, then no-show.** An owner can report a no-show on an approved request whose deposit was never paid. There is
  nothing to refund in that case. The same time rule applies.
