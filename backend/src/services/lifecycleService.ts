import { env } from "../config/env";
import { AppDataSource } from "../data-source";
import { NotificationType as N } from "../entity/Notification";
import { Resource, ResourceAvailability } from "../entity/Resource";
import { logger } from "../lib/logger";
import { afterPickup, applyPickup } from "./requestService";
import { revealDueReviews } from "./reviewService";
import { afterSettlement, failAbandonedOrders, processPendingRefunds, settleDeposit } from "./paymentService";
import { HOUR_MS, loadRequest, notifyOwner, notifyRequester, refreshReputation, systemAct, titleOf } from "./requestCore";

// Nothing waits forever. This sweep (run by the reminder job) ends exchanges that are stuck, so an item is never
// locked and a deposit is never held because one party went quiet:
//
//   PENDING   and the owner never answered                      -> EXPIRED
//   APPROVED  and the deposit was not paid in time              -> CANCELLED
//   APPROVED  and the borrower said "I received it" and the
//             owner did not object in time                       -> ACTIVE (or COMPLETED for a donation)
//   APPROVED  and the handover never happened                   -> CANCELLED, deposit refunded in full
//   RETURNED_PENDING_REVIEW and the owner never reviewed it     -> COMPLETED, deposit refunded in full
//       (no deposit held: after OWNER_REVIEW_WINDOW_HOURS; deposit held: only after OWNER_REVIEW_MAX_DAYS, with the owner
//        reminded along the way: the borrower's "returned" is only a claim, so money is not released on it quickly)
//
// Before an APPROVED request is cancelled, both parties are warned (remindApprovedDeadlines).
// The sweep only ever cancels and refunds. It never decides who was at fault: only an owner's explicit no-show
// report (requestService.reportNoShow) can do that, and only that report can lower anyone's reputation.
//
// Every step goes through the same locked, state-checked path as a user action, so a user acting at the same
// moment simply wins or loses cleanly. A failure on one request never stops the others.

const ids = async (sql: string, params: unknown[]): Promise<{ id: number; unpaid?: boolean }[]> => AppDataSource.query(sql, params);

const each = async (rows: { id: number }[], label: string, fn: (id: number) => Promise<void>) => {
    let done = 0;
    for (const { id } of rows) {
        try {
            await fn(id);
            done++;
        } catch (err) {
            logger.warn({ err, requestId: id }, `Lifecycle sweep: ${label} skipped (state probably changed)`);
        }
    }
    return done;
};

export const expirePendingRequests = async (): Promise<number> => {
    const rows = await ids(`SELECT id FROM requests WHERE status = 'PENDING' AND created_at < now() - ($1 * interval '1 hour')`, [env.REQUEST_EXPIRY_HOURS]);
    return each(rows, "expire", async (id) => {
        const r = await systemAct(id, "expire", async ({ em, request, next }) => {
            request.status = next();
            request.status_reason = "The owner did not respond in time";
            await em.save(request);
        });
        await notifyRequester(
            r,
            N.REQUEST_EXPIRED,
            `Request expired: ${titleOf(r)}`,
            `${r.resource.owner.name} did not respond to your request for "${titleOf(r)}" within ${env.REQUEST_EXPIRY_HOURS} hours, so it expired. You can ask again or look for a similar item.`,
            `expired:${id}`
        );
    });
};

// ---- Two-sided handover ----
// The borrower said "I received it" and the owner neither confirmed nor objected within PICKUP_CONFIRM_WINDOW_HOURS:
// record the handover as the owner would have. Runs before the auto-cancel so a claimed handover is never refunded away.
// The same predicate (claimed and not objected) is excluded from the cancel and the warning queries below.
export const autoConfirmPickups = async (): Promise<number> => {
    const rows = await ids(
        `SELECT id FROM requests
          WHERE status = 'APPROVED'
            AND borrower_confirmed_pickup_at IS NOT NULL
            AND pickup_denied_at IS NULL
            AND borrower_confirmed_pickup_at < now() - ($1 * interval '1 hour')`,
        [env.PICKUP_CONFIRM_WINDOW_HOURS]
    );
    return each(rows, "auto-pickup", async (id) => {
        const r = await systemAct(id, "auto_pickup", applyPickup);
        await afterPickup(r, true);
    });
};

// ---- Warnings before the auto-cancel ----
// Mirrors the conditions in cancelStaleApprovals: the moment an APPROVED request will be cancelled is the EARLIEST
// of its payment deadline (unpaid deposit only) and its pickup deadline. LEAST ignores NULLs.
export const remindApprovedDeadlines = async (): Promise<number> => {
    const rows = await AppDataSource.query(
        `SELECT id, unpaid, cancel_at
           FROM (
                SELECT id,
                       (security_deposit_amount > 0 AND deposit_paid = false) AS unpaid,
                       LEAST(
                           CASE WHEN security_deposit_amount > 0 AND deposit_paid = false
                                THEN approved_at + ($1 * interval '1 hour') END,
                           CASE WHEN requested_start IS NOT NULL
                                THEN requested_start + ($2 * interval '1 hour')
                                ELSE approved_at + ($3 * interval '1 day') END
                       ) AS cancel_at
                  FROM requests
                 WHERE status = 'APPROVED'
                   AND NOT (borrower_confirmed_pickup_at IS NOT NULL AND pickup_denied_at IS NULL)
           ) q
          WHERE cancel_at > now() AND cancel_at <= now() + ($4 * interval '1 hour')`,
        [env.PAYMENT_WINDOW_HOURS, env.NO_SHOW_GRACE_HOURS, env.APPROVED_PICKUP_DAYS, env.PICKUP_WARN_HOURS]
    ) as { id: number; unpaid: boolean; cancel_at: Date }[];

    const byId = new Map(rows.map((x) => [x.id, x]));
    return each(rows, "pickup reminder", async (id) => {
        const { unpaid, cancel_at } = byId.get(id)!;
        const r = await loadRequest(id);
        const hours = Math.max(1, Math.round((new Date(cancel_at).getTime() - Date.now()) / HOUR_MS));
        const title = titleOf(r);
        if (unpaid) {
            // Only the borrower can fix this: pay, or let it go.
            await notifyRequester(
                r,
                N.PAYMENT_REMINDER,
                `Pay your deposit soon: ${title}`,
                `Your request for "${title}" is approved, but the deposit is not paid. It will be cancelled automatically in about ${hours} hour${hours === 1 ? "" : "s"} unless you pay.`,
                `pay_warn:${id}:borrower`
            );
            return;
        }
        await notifyOwner(
            r,
            N.PICKUP_REMINDER,
            `Confirm the handover: ${title}`,
            `${r.requester.name} has not collected "${title}" yet. If the handover is not confirmed in about ${hours} hour${hours === 1 ? "" : "s"}, the request is cancelled automatically and their deposit refunded. If they have not shown up, you can report a no-show from your dashboard before then.`,
            `pickup_warn:${id}:owner`
        );
        await notifyRequester(
            r,
            N.PICKUP_REMINDER,
            `Collect your item soon: ${title}`,
            `Please collect "${title}" from ${r.resource.owner.name}. If the handover is not completed in about ${hours} hour${hours === 1 ? "" : "s"}, the request is cancelled automatically and your deposit refunded.`,
            `pickup_warn:${id}:borrower`
        );
    });
};

export const cancelStaleApprovals = async (): Promise<number> => {
    const rows = await ids(
        `SELECT id, (security_deposit_amount > 0 AND deposit_paid = false) AS unpaid
           FROM requests
          WHERE status = 'APPROVED'
            AND NOT (borrower_confirmed_pickup_at IS NOT NULL AND pickup_denied_at IS NULL)
            AND (
                 (security_deposit_amount > 0 AND deposit_paid = false AND approved_at < now() - ($1 * interval '1 hour'))
              OR (requested_start IS NOT NULL AND requested_start + ($2 * interval '1 hour') < now())
              OR (requested_start IS NULL AND approved_at < now() - ($3 * interval '1 day'))
            )`,
        [env.PAYMENT_WINDOW_HOURS, env.NO_SHOW_GRACE_HOURS, env.APPROVED_PICKUP_DAYS]
    );
    return each(rows, "auto-cancel", async (id) => {
        const unpaid = !!rows.find((x) => x.id === id)?.unpaid;
        const reason = unpaid ? "The deposit was not paid in time" : "The handover did not happen in time";
        let paymentId: number | null = null;
        const r = await systemAct(id, "auto_cancel", async ({ em, request, resource, next }) => {
            request.status = next();
            request.status_reason = reason;
            await em.save(request);
            paymentId = (await settleDeposit(em, request.id, 0))?.id ?? null; // nothing changed hands: full refund
            if (resource.availability === ResourceAvailability.RESERVED) {
                await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
            }
        });
        if (paymentId !== null) await afterSettlement(paymentId);
        const refundNote = paymentId !== null ? " Your deposit is being refunded." : "";
        await notifyRequester(r, N.REQUEST_CANCELLED, `Request cancelled: ${titleOf(r)}`, `Your approved request for "${titleOf(r)}" was cancelled automatically. ${reason}.${refundNote}`, `autocancel:${id}:borrower`);
        await notifyOwner(r, N.REQUEST_CANCELLED, `Request cancelled: ${titleOf(r)}`, `The approved request for "${titleOf(r)}" was cancelled automatically. ${reason}. The item is available again.`, `autocancel:${id}:owner`);
    });
};

export const autoCompleteReturns = async (): Promise<number> => {
    const rows = await ids(
        `SELECT id FROM requests
          WHERE status = 'RETURNED_PENDING_REVIEW'
            AND (
                 (deposit_paid = false AND returned_at < now() - ($1 * interval '1 hour'))
              OR (deposit_paid = true  AND returned_at < now() - ($2 * interval '1 day'))
            )`,
        [env.OWNER_REVIEW_WINDOW_HOURS, env.OWNER_REVIEW_MAX_DAYS]
    );
    return each(rows, "auto-complete", async (id) => {
        let paymentId: number | null = null;
        const r = await systemAct(id, "auto_complete", async ({ em, request, resource, next }) => {
            request.status = next();
            request.status_reason = "The owner did not review the return in time";
            await em.save(request);
            paymentId = (await settleDeposit(em, request.id, 0))?.id ?? null;
            await em.update(Resource, { id: resource.id }, { availability: ResourceAvailability.AVAILABLE });
        });
        if (paymentId !== null) await afterSettlement(paymentId);
        await refreshReputation(r);
        await notifyRequester(r, N.RETURN_CONFIRMED, `Exchange completed: ${titleOf(r)}`, `"${titleOf(r)}" was marked complete automatically because the owner did not review the return in time.${paymentId !== null ? " Your deposit is being refunded." : ""}`, `autocomplete:${id}:borrower`);
        await notifyOwner(r, N.RETURN_CONFIRMED, `Exchange completed: ${titleOf(r)}`, `You did not confirm or dispute the return of "${titleOf(r)}" in time, so it was completed${paymentId !== null ? " and the deposit went back to the borrower" : ""}.`, `autocomplete:${id}:owner`);
    });
};

// While a return with a held deposit waits for the owner, keep telling them: the deposit is released if they stay silent.
const RETURN_REMINDER_DAYS = [1, 3, 7, 12];
export const remindPendingReturnReviews = async (): Promise<number> => {
    const rows = (await AppDataSource.query(
        `SELECT id, floor(extract(epoch FROM (now() - returned_at)) / 86400)::int AS days
           FROM requests
          WHERE status = 'RETURNED_PENDING_REVIEW' AND deposit_paid = true AND returned_at IS NOT NULL`
    )) as { id: number; days: number }[];
    const due = rows.filter((x) => RETURN_REMINDER_DAYS.some((d) => d <= x.days));
    const byId = new Map(due.map((x) => [x.id, x.days]));
    return each(due, "return review reminder", async (id) => {
        const days = byId.get(id)!;
        const milestone = Math.max(...RETURN_REMINDER_DAYS.filter((d) => d <= days));
        const left = Math.max(0, env.OWNER_REVIEW_MAX_DAYS - days);
        const r = await loadRequest(id);
        await notifyOwner(
            r,
            N.RETURN_SUBMITTED,
            `Still waiting for you: ${titleOf(r)}`,
            `${r.requester.name} returned "${titleOf(r)}" ${days} day${days === 1 ? "" : "s"} ago and you have not confirmed it. If you do not have the item back, report an issue now. In ${left} day${left === 1 ? "" : "s"} their deposit is released automatically.`,
            `return_review:${id}:d${milestone}`
        );
    });
};

export const runLifecycleSweep = async () => {
    const expired = await expirePendingRequests();
    const activated = await autoConfirmPickups();
    const warned = await remindApprovedDeadlines();
    const cancelled = await cancelStaleApprovals();
    const completed = await autoCompleteReturns();
    await remindPendingReturnReviews();
    await revealDueReviews();
    const refundsRetried = await processPendingRefunds();
    await failAbandonedOrders();
    if (expired || activated || warned || cancelled || completed || refundsRetried) {
        logger.info({ expired, activated, warned, cancelled, completed, refundsRetried }, "Lifecycle sweep done");
    }
    return { expired, activated, warned, cancelled, completed, refundsRetried };
};

