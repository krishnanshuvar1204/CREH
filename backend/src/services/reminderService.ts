import { In } from "typeorm";
import { AppDataSource } from "../data-source";
import { Request, RequestStatus } from "../entity/Request";
import { NotificationType } from "../entity/Notification";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import { markOverdueRequests } from "./requestService";
import { notify, requeuePendingEmails } from "./notificationService";
import { runLifecycleSweep } from "./lifecycleService";

const DAY_MS = 86_400_000;
const MAX_OVERDUE_REMINDER_DAYS = 14;

const loadWithParties = (where: object) =>
    AppDataSource.getRepository(Request).find({
        where,
        relations: ["resource", "requester", "owner"],
        withDeleted: true,
    });

const fmt = (d: Date) => d.toISOString().slice(0, 10);

// Borrower: the item is due within DUE_SOON_HOURS. Idempotent via the dedupe key.
export const notifyDueSoon = async (r: Request) => {
    if (r.status !== RequestStatus.ACTIVE || !r.due_date) return;
    await notify({
        userId: r.requester.id,
        type: NotificationType.DUE_SOON,
        title: `Return due soon: ${r.resource.title}`,
        body: `"${r.resource.title}" is due back on ${fmt(r.due_date)}. Please return it to ${r.owner.name} on time.`,
        requestId: r.id,
        dedupeKey: `due_soon:${r.id}`,
    });
};

// Called when the sweep flips a loan to OVERDUE: tell both sides.
export const notifyOverdue = async (r: Request) => {
    await notify({
        userId: r.requester.id,
        type: NotificationType.OVERDUE,
        title: `Overdue: ${r.resource.title}`,
        body: `"${r.resource.title}" was due on ${r.due_date ? fmt(r.due_date) : "its due date"} and is now overdue. Please return it as soon as you can.`,
        requestId: r.id,
        dedupeKey: `overdue:${r.id}:borrower`,
    });
    await notify({
        userId: r.owner.id,
        type: NotificationType.OVERDUE,
        title: `Overdue: ${r.resource.title}`,
        body: `${r.requester.name} has not returned "${r.resource.title}" and it is now overdue.`,
        requestId: r.id,
        dedupeKey: `overdue:${r.id}:owner`,
    });
};

// Daily nudges while overdue; from OVERDUE_ESCALATION_DAYS the owner is reminded too (escalation).
const remindOverdue = async (now: Date) => {
    const rows = await loadWithParties({ status: RequestStatus.OVERDUE });
    for (const r of rows) {
        if (!r.due_date) continue;
        const days = Math.floor((now.getTime() - r.due_date.getTime()) / DAY_MS);
        if (days < 1 || days > MAX_OVERDUE_REMINDER_DAYS) continue;
        await notify({
            userId: r.requester.id,
            type: NotificationType.OVERDUE_REMINDER,
            title: `${days} day${days > 1 ? "s" : ""} overdue: ${r.resource.title}`,
            body: `"${r.resource.title}" is ${days} day${days > 1 ? "s" : ""} overdue. Please return it to ${r.owner.name}.`,
            requestId: r.id,
            dedupeKey: `overdue_reminder:${r.id}:d${days}:borrower`,
        });
        if (days >= env.OVERDUE_ESCALATION_DAYS) {
            await notify({
                userId: r.owner.id,
                type: NotificationType.OVERDUE_REMINDER,
                title: `${days} days overdue: ${r.resource.title}`,
                body: `${r.requester.name} still has "${r.resource.title}", ${days} days past the due date. You may want to contact them in the chat.`,
                requestId: r.id,
                dedupeKey: `overdue_reminder:${r.id}:d${days}:owner`,
            });
        }
    }
};

// The repeatable job (P5-03). Everything here is idempotent, so running it twice (or alongside the delayed
// one-offs) never sends duplicates.
export const runReminderSweep = async (now: Date = new Date()) => {
    const overdueIds = await markOverdueRequests(now);
    if (overdueIds.length) {
        for (const r of await loadWithParties({ id: In(overdueIds) })) await notifyOverdue(r);
    }

    // Loans already overdue whose "now overdue" notice was lost are covered by the daily reminder below.
    const soon = await AppDataSource.getRepository(Request)
        .createQueryBuilder("q")
        .select("q.id", "id")
        .where("q.status = :s AND q.due_date > :now AND q.due_date <= :limit", {
            s: RequestStatus.ACTIVE,
            now,
            limit: new Date(now.getTime() + env.DUE_SOON_HOURS * 3_600_000),
        })
        .getRawMany<{ id: number }>();
    if (soon.length) {
        for (const r of await loadWithParties({ id: In(soon.map((s) => s.id)) })) await notifyDueSoon(r);
    }

    await remindOverdue(now);
    await runLifecycleSweep(); // expire stale requests, auto-cancel no-shows, auto-complete silent returns, retry refunds
    const requeued = await requeuePendingEmails();
    logger.info({ overdue: overdueIds.length, dueSoon: soon.length, requeuedEmails: requeued }, "Reminder sweep done");
};

// Delayed one-off scheduled at pickup. Re-checks the state: the loan may have been returned meanwhile.
export const runDueSoon = async (requestId: number) => {
    const [r] = await loadWithParties({ id: requestId });
    if (r) await notifyDueSoon(r);
};
