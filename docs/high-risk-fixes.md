# High-risk fixes: what was, what changed

These are the five high-severity findings from the design review. Each section says how it behaved **before**, what
**changed**, and what is **still open**.

All changes compile (backend and frontend). The new migrations and SQL were run against a local database inside a
transaction that was rolled back, and the reputation rules were checked with synthetic data (see "Verification").

---

## 1. A self-declared return refunded the deposit without anyone checking the item

**Before**
- The borrower pressed "Return item" and the request moved to `RETURNED_PENDING_REVIEW`.
- If the owner did nothing for 72 h, the sweep completed the request, refunded the deposit in full and marked the item
  `AVAILABLE`.
- A borrower could press "Return" while still holding the item and simply wait. The owner had to notice within 72 h.

**Changed**
| Piece | Behaviour now |
|---|---|
| Evidence | When a deposit is held, "Return item" asks for **at least one photo** (up to 3). The server rejects the return without one. The owner sees the photos on their card. Stored in `requests.return_evidence_urls`. |
| Silence window | A return with a **held deposit** is only auto-completed after **`OWNER_REVIEW_MAX_DAYS` (14 days)**, not 72 h. A return with no deposit keeps the short `OWNER_REVIEW_WINDOW_HOURS` (72 h), since no money is at stake. |
| Reminders | The owner is reminded on days **1, 3, 7 and 12** that the deposit will be released automatically, and told what to do if they do not have the item (`remindPendingReturnReviews`). Deduplicated per milestone. |
| Copy | The return notification, the owner's card and the borrower's card now say the deposit is released when the owner confirms, or after the long window. |

Code: `returnResource` in [requestService.ts](../backend/src/services/requestService.ts); `autoCompleteReturns`,
`remindPendingReturnReviews` in [lifecycleService.ts](../backend/src/services/lifecycleService.ts); return modal in
[DashboardPage.tsx](../frontend/src/pages/DashboardPage.tsx).

**Still open:** this makes a false return slower and more traceable. It cannot be fully prevented while silence has to
resolve somehow. A borrower whose owner stays silent for 14 days still gets the deposit back. Photos can be faked, but they
leave a record for an admin.

---

## 2. Winning a dispute did not require the item to come back

**Before**
- A borrower could open a case while holding the item (`ACTIVE`/`OVERDUE`).
- An admin ruling of "0% to the owner" refunded the deposit and set the item `AVAILABLE`, even if no return was ever
  recorded.

**Changed**
- Ruling a **full refund** (`ownerPercent = 0`) when the borrower never recorded a return now **requires the admin to
  confirm the owner has the item back** (`itemRecovered: true`). Without it the call fails with 409. The admin's
  alternative is to award the owner part or all of the deposit.
- The admin dialog shows a required "I confirmed the owner has the item" checkbox in exactly that case.
- Afterwards the item goes back to `AVAILABLE` **only if the item is known to be back** (a recorded return, or the admin's
  confirmation) **and** nothing is owed. Otherwise it stays `UNAVAILABLE` until the owner resumes it. This also applies
  to negotiated settlements.
- The admin confirmation is recorded in the audit log and stamps `returned_at`.

Code: `finalize` and `adminResolve` in [disputeService.ts](../backend/src/services/disputeService.ts); `resolveDisputeSchema`;
the ruling dialog in [AdminDashboard.tsx](../frontend/src/pages/AdminDashboard.tsx).

**Still open:** a negotiated settlement at 0% with no recorded return is still allowed (the owner agreed to it), but the
item stays off the listings. Opening a case still stops the overdue flag; the long-lived `DISPUTED` state needs its own
deadline (finding 7 of the review, not in this batch).

---

## 3. A late payment could be taken and never refunded

**Before**
- The sweep marked any unpaid order older than 7 days `FAILED`, but the Razorpay order stays payable.
- If the user paid afterwards, `applyCapture` saw "not `CREATED`" and returned `already_processed`. The money was taken,
  never held and never refunded.

**Changed**
- `CREATED` **and** `FAILED` orders can now receive a capture. A late payment goes through the normal path: it is held if
  the request can still take a deposit, otherwise it is marked `RETURNED` and refunded in full.
- Applies to both the verify endpoint and the webhook, since they share `confirmAndApply`.

Code: `ACCEPTS_CAPTURE` in [paymentService.ts](../backend/src/services/paymentService.ts).

---

## 4. Losing a dispute still raised your reputation

**Before**
- `COMPLETED`, `RESOLVED_REFUNDED` and `RESOLVED_PAID_TO_OWNER` all counted as a "completed exchange" for both parties,
  so someone ruled against for a non-return got the completion bonus and badges.
- There was no negative signal for losing a dispute.

**Changed**
- **Definition of losing:** the *other* side raised the case, an **admin** decided it (a negotiated settlement is not a
  verdict), and the raiser got **more than half** the deposit. Raising a case is never penalised.
- A lost ruling gives **no completion credit** to the loser for that exchange.
- Each lost ruling takes **`DISPUTE_LOSS_PENALTY` (0.3)** off the score. It fades with the same 365-day half-life as
  reviews and is capped in total at `DISPUTE_LOSS_PENALTY_CAP` (1.0). This is separate from the no-show penalty and its
  own cap.
- Both parties' scores are recomputed when a case is resolved (this already happened).

Code: `lostAdminDispute`, `loadStats`, `computeScore` in
[reputationService.ts](../backend/src/services/reputationService.ts).

**Still open:** only admin rulings count, so two users can still avoid a verdict by settling.

---

## 5. Reputation was easy to farm

**Before**
- Two accounts could trade a free donation back and forth (it completes instantly) and review each other 5 stars.
  Completion bonus, badges ("Reliable neighbour", "Community pillar", "Top rated") and the score all rose at no cost.
- Reviews were visible immediately, so the second reviewer could retaliate or copy.

**Changed**
| Rule | Behaviour now |
|---|---|
| Per-person cap | At most **`REPUTATION_MAX_PER_COUNTERPARTY` (2)** exchanges from any one other person count toward completions, "given" and "donated". |
| Review cap | At most 2 reviews from any one reviewer count toward a user's score, rating and badges. |
| Blind reviews | A review is **hidden and not counted** until both sides have reviewed, or **`REVIEW_REVEAL_DAYS` (14)** pass. The notice sent when someone reviews you contains no rating. When the pair completes, both are revealed together; otherwise the sweep reveals old ones (`revealDueReviews`) and recomputes the score. |
| Existing data | The migration marks every existing review as already revealed, so nothing disappears. |

Code: [reviewService.ts](../backend/src/services/reviewService.ts) (`createReview`, `revealDueReviews`),
[reputationService.ts](../backend/src/services/reputationService.ts), `reviews.revealed_at`.

**Still open:** a ring of **many** fake accounts is not stopped by a per-pair cap. It needs identity or account-age rules
(for example, counting only counterparties that were verified or older than N days). Not done here.

---

## Everything that changed

| Area | File | Change |
|---|---|---|
| Config | `backend/src/config/env.ts`, `backend/.env.example`, `docs/runbook.md` | New: `OWNER_REVIEW_MAX_DAYS` (14), `DISPUTE_LOSS_PENALTY` (0.3), `DISPUTE_LOSS_PENALTY_CAP` (1), `REPUTATION_MAX_PER_COUNTERPARTY` (2), `REVIEW_REVEAL_DAYS` (14) |
| Database | `backend/src/migration/1796486800000-HighRiskFixes.ts` | `requests.return_evidence_urls`, `reviews.revealed_at` (existing reviews backfilled as revealed) |
| Entities | `entity/Request.ts`, `entity/Review.ts` | The two new columns |
| Payments | `services/paymentService.ts` | Late payments on `FAILED` orders are held or refunded |
| Returns | `services/requestService.ts`, `schemas/index.ts`, `controllers/RequestController.ts`, `routes/index.ts`, `index.ts` | Return photos (required with a held deposit); the return route accepts the larger body |
| Sweep | `services/lifecycleService.ts` | Long window for held deposits, owner reminders, `revealDueReviews` |
| Disputes | `services/disputeService.ts`, `schemas/index.ts`, `controllers/RequestController.ts` | `itemRecovered` guard; the item is relisted only when known to be back |
| Reputation | `services/reputationService.ts` | Dispute-loss rule and penalty, per-counterparty caps, revealed-only reviews, cache key `reputation:v4` |
| Reviews | `services/reviewService.ts` | Blind reviews; hidden reviews are excluded from lists |
| API docs | `docs/openapi.yaml`, `docs/deposits-payments-lifecycle.md` | Return body, `itemRecovered`, new window |
| Frontend | `DashboardPage.tsx`, `DisputeModal.tsx` (photo picker), `AdminDashboard.tsx`, `types.ts`, `mocks/fixtures.ts` | Return modal with photos, owner sees photos and the new deposit wording, admin "item is back" checkbox, new review toast |

## Deploying

1. `npm run db:migrate` in `backend/` (all pending migrations, including this one).
2. Recompute scores once so the new rules apply to existing users: `npm run reputation:recompute`.
3. Optional: set the five new env vars. The defaults are listed above.

A database built with `npm run db:setup` already has the new columns, since it builds from the entities.

## Verification

- Backend and frontend both typecheck.
- In a transaction that was **rolled back** on the local `creh` database, all five migrations ran (including the three
  earlier ones that database had not had yet), and every new query ran without error (the reputation queries, the return
  and handover sweeps, and the review reveal). The local database was confirmed unchanged afterwards.
- With synthetic rows (also rolled back) the reputation rules gave the expected results: four exchanges with one person
  counted as 2; a lost admin ruling was excluded from the loser's completions and counted as one penalty; a rejected
  claim cost nobody anything; of four reviews from one reviewer, one hidden and one over the cap, 2 counted. The
  example borrower's score went from 4.17 to 3.87.
- **Not tested:** the endpoints and the dashboard in a browser, real Razorpay payments (including a late payment on a
  `FAILED` order), and photo upload through the new return modal.

## Compatibility notes

- The `/requests/:id/return` call now needs a photo when a deposit is held. Any other client of that endpoint must send
  `evidenceBase64`.
- Reviews written before this change stay visible. New reviews are hidden until revealed, so a profile's review count
  can briefly be lower than the number of reviews people have written.
- `loadStats` in `reputationService.ts` is now exported so the rules can be tested.
