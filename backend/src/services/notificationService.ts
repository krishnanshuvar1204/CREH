import { emailProvider } from "../adapters/email";
import { env } from "../config/env";
import { AppDataSource } from "../data-source";
import { EmailStatus, Notification, NotificationType } from "../entity/Notification";
import { User } from "../entity/User";
import { notFound } from "../lib/errors";
import { logger } from "../lib/logger";
import { enqueueEmail } from "../queue/queues";

const repo = () => AppDataSource.getRepository(Notification);

export interface NotifyInput {
    userId: number;
    type: NotificationType;
    title: string;
    body: string;
    requestId?: number | null;
    // Same key for the same user = recorded once (used by reminders so repeated sweeps do not spam).
    dedupeKey?: string;
    email?: boolean; // default true
}

// Records an in-app notification and queues its email. Never throws: a notification problem must not break
// the lifecycle action that triggered it.
export const notify = async (input: NotifyInput): Promise<Notification | null> => {
    try {
        const wantsEmail = input.email !== false;
        const res = await repo()
            .createQueryBuilder()
            .insert()
            .into(Notification)
            .values({
                user: { id: input.userId } as User,
                type: input.type,
                title: input.title,
                body: input.body,
                request_id: input.requestId ?? null,
                dedupe_key: input.dedupeKey ?? null,
                email_status: wantsEmail ? EmailStatus.PENDING : EmailStatus.SKIPPED,
            })
            .orIgnore() // unique (user, dedupe_key): already notified
            .returning("id")
            .execute();
        const id: number | undefined = res.raw?.[0]?.id;
        if (!id) return null; // duplicate
        if (wantsEmail) await enqueueEmail(id);
        return { id } as Notification;
    } catch (err) {
        logger.error({ err, type: input.type, userId: input.userId }, "Failed to record notification");
        return null;
    }
};

export const notifyMany = (inputs: NotifyInput[]) => Promise.all(inputs.map(notify));

// ---- Email delivery (called by the queue worker, or inline when the queue is disabled) ----
// Throws on failure so BullMQ retries with backoff. `final` marks the last attempt as FAILED.
export const sendNotificationEmail = async (id: number, opts: { final?: boolean } = {}): Promise<void> => {
    const n = await repo().findOne({ where: { id }, relations: ["user"] });
    if (!n || n.email_status === EmailStatus.SENT || n.email_status === EmailStatus.SKIPPED) return;
    try {
        await emailProvider.send({
            to: n.user.email,
            subject: n.title,
            text: `Hi ${n.user.name},\n\n${n.body}\n\nOpen CREH to see the details: ${env.APP_URL}/profile\n`,
        });
        await repo().update(id, { email_status: EmailStatus.SENT, email_sent_at: new Date(), email_error: null, email_attempts: () => '"email_attempts" + 1' });
    } catch (err) {
        await repo().update(id, {
            email_attempts: () => '"email_attempts" + 1',
            email_error: String((err as Error).message).slice(0, 500),
            ...(opts.final ? { email_status: EmailStatus.FAILED } : {}),
        });
        throw err;
    }
};

export const markEmailFailed = (id: number) => repo().update(id, { email_status: EmailStatus.FAILED });

// Outbox safety net: re-queue emails that are still pending after a few minutes (Redis was down at the
// time, or the job was lost). Returns how many were re-queued.
export const requeuePendingEmails = async (olderThanMs = 2 * 60_000): Promise<number> => {
    const rows = await repo()
        .createQueryBuilder("n")
        .select("n.id", "id")
        .where("n.email_status = :s AND n.created_at < :t", { s: EmailStatus.PENDING, t: new Date(Date.now() - olderThanMs) })
        .orderBy("n.id", "ASC")
        .limit(200)
        .getRawMany<{ id: number }>();
    for (const r of rows) await enqueueEmail(r.id);
    return rows.length;
};

// ---- Reads / updates for the bell ----
export const listNotifications = async (userId: number, opts: { unread?: boolean; limit: number; offset: number }) => {
    const qb = repo()
        .createQueryBuilder("n")
        .where("n.user_id = :userId", { userId })
        .orderBy("n.created_at", "DESC")
        .addOrderBy("n.id", "DESC")
        .take(opts.limit)
        .skip(opts.offset);
    if (opts.unread) qb.andWhere("n.read_at IS NULL");
    const [rows, total] = await qb.getManyAndCount();
    const unread_count = await repo()
        .createQueryBuilder("n")
        .where("n.user_id = :userId AND n.read_at IS NULL", { userId })
        .getCount();
    return {
        items: rows.map(({ email_attempts, email_error, dedupe_key, ...n }) => n),
        total,
        unread_count,
        limit: opts.limit,
        offset: opts.offset,
    };
};

export const markRead = async (userId: number, id: number) => {
    const n = await repo().findOne({ where: { id, user: { id: userId } } });
    if (!n) throw notFound("Notification not found"); // also hides other users' ids
    if (!n.read_at) {
        n.read_at = new Date();
        await repo().save(n);
    }
    const { email_attempts, email_error, dedupe_key, ...rest } = n;
    return rest;
};

export const markAllRead = async (userId: number) => {
    const res = await repo()
        .createQueryBuilder()
        .update(Notification)
        .set({ read_at: () => "now()" })
        .where("user_id = :userId AND read_at IS NULL", { userId })
        .execute();
    return { updated: res.affected ?? 0 };
};
