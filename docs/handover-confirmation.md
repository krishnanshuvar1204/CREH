# Handover safety: what was, what changed

Problem: the handover could really happen while the system still saw an `APPROVED` request that nobody confirmed. Two
paths then gave the borrower a full refund while they kept the item:

1. **Timeout.** The owner forgot to press "Confirm pickup", so after the grace period the sweep cancelled the request and
   refunded the deposit.
2. **Borrower self-cancel.** A borrower with a paid deposit could press "Cancel request" after collecting the item. That
   cancelled the request and refunded the deposit.

The owner had no recourse in either case. Disputes only open from `ACTIVE`, `OVERDUE` or `RETURNED_PENDING_REVIEW`, and the
request was now `CANCELLED`.

## Fix 1: a paying borrower can no longer cancel after the pickup date has started

| | Before | After |
|---|---|---|
| Borrower cancels an `APPROVED` request | Always allowed, full refund | Allowed until the pickup date starts. **Blocked** once `requested_start` has passed and the deposit is paid, or once the borrower has said they received the item. They are told to ask the owner. |
| Owner cancels | Allowed | Unchanged. The owner can always cancel. |
| Unpaid deposit, or a donation with no deposit | Allowed | Allowed until the borrower claims receipt. No money is at risk. |

Code: the guard sits at the top of `cancelRequest` in [requestService.ts](../backend/src/services/requestService.ts).
The dashboard hides "Cancel request" under the same rule (`borrowerCanCancel`).

## Fix 2: two-sided handover confirmation

**Before:** only the owner could record a handover (`pickup`). If they did not, the request timed out and refunded.

**After:** either side can start the confirmation.

```
Owner presses "Confirm pickup" ........................ ACTIVE (as before)
Borrower presses "I received the item" (deposit paid)
   -> owner is notified (handover_claimed)
   -> owner presses "Confirm pickup" ................... ACTIVE
   -> owner presses "Not received" ..................... claim ignored, stays APPROVED
   -> owner does nothing for PICKUP_CONFIRM_WINDOW_HOURS (24)
        -> sweep records the handover for them ......... ACTIVE (a donation goes to COMPLETED)
```

New pieces:

| Piece | Where | What it does |
|---|---|---|
| `POST /requests/:id/received` | borrower | Records `borrower_confirmed_pickup_at`. The status does not change. Needs the deposit paid. |
| `POST /requests/:id/not-received` | owner | Records `pickup_denied_at`. Needs a pending claim. After this the claim never auto-activates, and the borrower cannot claim again. |
| `autoConfirmPickups` | [lifecycleService.ts](../backend/src/services/lifecycleService.ts) | Sweep step that records the handover once the owner has been silent for the window. It runs **before** the auto-cancel. |
| `applyPickup` / `afterPickup` | [requestService.ts](../backend/src/services/requestService.ts) | The old pickup logic, pulled out so the owner path and the system path share it exactly. No duplicate code and the same locking. |
| State-machine rules | [requestStateMachine.ts](../backend/src/services/requestStateMachine.ts) | `confirm_received` (borrower), `deny_received` (owner), `auto_pickup` and `auto_pickup_donation` (system) |

Interactions with the earlier changes:

- **Auto-cancel and reminders skip a request with a pending claim** (claimed and not objected to), so a claimed handover
  is never refunded away. If the owner objects, the normal timeout applies again and the borrower is refunded if nothing
  is handed over.
- **No-show report is blocked while a claim is pending.** An owner cannot report "never came" against a borrower who says
  they have the item. They must press "Not received" first.
- Notifications: `handover_claimed` goes to the owner, `handover_disputed` to the borrower after an objection, and a
  `pickup_confirmed` notice goes to both parties when the system records the handover.

## Everything that changed

| Area | File | Change |
|---|---|---|
| Config | `backend/src/config/env.ts`, `backend/.env.example`, `docs/runbook.md` | New `PICKUP_CONFIRM_WINDOW_HOURS` (24) |
| Database | `backend/src/migration/1796486700000-TwoSidedHandover.ts` | `requests.borrower_confirmed_pickup_at`, `requests.pickup_denied_at`, 2 notification enum values |
| Entities | `entity/Request.ts`, `entity/Notification.ts` | New columns; types `handover_claimed`, `handover_disputed` |
| State machine | `services/requestStateMachine.ts` | 4 new actions and rules |
| Service | `services/requestService.ts` | Cancel guard; `applyPickup`, `afterPickup`, `confirmReceived`, `denyReceived`; no-show guard |
| Sweep | `services/lifecycleService.ts` | `autoConfirmPickups`; claimed requests excluded from cancel and warning queries; sweep result includes `activated` |
| API | `controllers/RequestController.ts`, `routes/index.ts`, `docs/openapi.yaml` | Two new endpoints |
| Frontend | `frontend/src/pages/DashboardPage.tsx`, `frontend/src/types.ts` | "I received the item" and "Not received" buttons, banners, cancel hidden under the new rule |

## Deploying

Run `npm run db:migrate` in `backend/`. A fresh database gets everything through the full migration chain, or through
`npm run db:setup`, which builds from the entities. Existing requests get `NULL` in both new columns, so nothing
changes for them.

## Limits and open decisions

- **Not tested against a live database or in a browser.** Both TypeScript projects compile. The new SQL, the migration,
  the endpoints and the dashboard changes have not been run end to end.
- **Fix 3 is not built:** letting the owner dispute after an auto-cancel. It needs the refund held back for a few days,
  which is a bigger payments change. Today a handover that happened with nobody confirming it, and no claim from the
  borrower, still times out and refunds. The claim button makes it fixable, but only if the borrower presses it.
- **A false claim is possible.** A borrower can press "I received the item" without having it. The owner is notified and
  can press "Not received", and if they miss it the loan starts with the owner still holding the item. They can open a
  dispute after the due date passes. The window and the notification are the safeguards.
- **A borrower with a paid deposit cannot cancel on the pickup day.** If they genuinely change their mind they need the
  owner to cancel, or they wait for the timeout. This is intended.
- **Timing uses UTC dates.** `requested_start` is the start of a UTC day, so for users ahead of UTC the block begins a few
  hours into their local pickup day.
