import { env } from "../config/env";
import { AppDataSource } from "../data-source";
import { NotificationType as N } from "../entity/Notification";
import { Resource, ResourceAvailability } from "../entity/Resource";
import { logger } from "../lib/logger";
import { afterSettlement, failAbandonedOrders, processPendingRefunds, settleDeposit } from "./paymentService";
import { notifyOwner, notifyRequester, refreshReputation, systemAct, titleOf } from "./requestCore";

// Nothing waits forever. This sweep (run by the reminder job) ends exchanges that are stuck, so an item is never
// locked and a deposit is never held because one party went quiet:
//
//   PENDING   and the owner never answered                      -> EXPIRED
//   APPROVED  and the deposit was not paid in time              -> CANCELLED
//   APPROVED  and the handover never happened                   -> CANCELLED, deposit refunded in full
//   RETURNED_PENDING_REVIEW and the owner never reviewed it     -> COMPLETED, deposit refunded in full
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

export const cancelStaleApprovals = async (): Promise<number> => {
    const rows = await ids(
        `SELECT id, (security_deposit_amount > 0 AND deposit_paid = false) AS unpaid
           FROM requests
          WHERE status = 'APPROVED'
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
        `SELECT id FROM requests WHERE status = 'RETURNED_PENDING_REVIEW' AND returned_at < now() - ($1 * interval '1 hour')`,
        [env.OWNER_REVIEW_WINDOW_HOURS]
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
        await notifyOwner(r, N.RETURN_CONFIRMED, `Exchange completed: ${titleOf(r)}`, `You did not confirm or dispute the return of "${titleOf(r)}" within ${env.OWNER_REVIEW_WINDOW_HOURS} hours, so it was completed and the deposit went back to the borrower.`, `autocomplete:${id}:owner`);
    });
};

export const runLifecycleSweep = async () => {
    const expired = await expirePendingRequests();
    const cancelled = await cancelStaleApprovals();
    const completed = await autoCompleteReturns();
    const refundsRetried = await processPendingRefunds();
    await failAbandonedOrders();
    if (expired || cancelled || completed || refundsRetried) {
        logger.info({ expired, cancelled, completed, refundsRetried }, "Lifecycle sweep done");
    }
    return { expired, cancelled, completed, refundsRetried };
};

