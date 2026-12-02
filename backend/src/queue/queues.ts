import { Queue } from "bullmq";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import { createConnection } from "./connection";

export const EMAIL_QUEUE = "notification-email";
export const REMINDER_QUEUE = "reminders";
export const REPUTATION_QUEUE = "reputation";

export interface EmailJob {
    notificationId: number;
}
export type ReminderJob =
    | { kind: "sweep" } // repeatable: overdue flagging + due-soon/overdue reminders + email outbox
    | { kind: "due-soon"; requestId: number }; // delayed one-off, scheduled at pickup

export interface ReputationJob {
    userId: number;
}

// BullMQ waits for the connection before `add` resolves, which would hang a request while Redis is down.
const withTimeout = <T>(p: Promise<T>, ms = 1500): Promise<T> =>
    Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Redis timeout")), ms).unref())]);

let emailQueue: Queue<EmailJob> | null = null;
let reminderQueue: Queue<ReminderJob> | null = null;
let reputationQueue: Queue<ReputationJob> | null = null;

const getEmailQueue = () => (emailQueue ??= new Queue<EmailJob>(EMAIL_QUEUE, { connection: createConnection("producer") }));
const getReminderQueue = () =>
    (reminderQueue ??= new Queue<ReminderJob>(REMINDER_QUEUE, { connection: createConnection("producer") }));

const getReputationQueue = () =>
    (reputationQueue ??= new Queue<ReputationJob>(REPUTATION_QUEUE, { connection: createConnection("producer") }));

// Queues are best effort from the request path: a Redis outage must never fail a lifecycle action.
// The notification row is already saved; the outbox sweep re-enqueues anything that did not make it.
export const enqueueEmail = async (notificationId: number): Promise<void> => {
    if (!env.QUEUE_ENABLED) {
        // No Redis: send inline, no retries.
        const { sendNotificationEmail } = await import("../services/notificationService");
        void sendNotificationEmail(notificationId, { final: true }).catch(() => undefined);
        return;
    }
    try {
        await withTimeout(getEmailQueue().add(
            "send",
            { notificationId },
            {
                jobId: `email-${notificationId}`,
                attempts: env.EMAIL_MAX_ATTEMPTS,
                backoff: { type: "exponential", delay: env.EMAIL_BACKOFF_SECONDS * 1000 },
                removeOnComplete: true, // lets the outbox sweep re-add the same id later if needed
                removeOnFail: 500,
            }
        ));
    } catch (err) {
        logger.warn({ err: (err as Error).message, notificationId }, "Could not enqueue email; the outbox sweep will retry");
    }
};

// Delayed one-off: warn the borrower shortly before the loan is due (P5-03). The sweep is the safety net,
// and notification dedupe keys make a double fire harmless.
export const scheduleDueSoon = async (requestId: number, dueDate: Date): Promise<void> => {
    if (!env.QUEUE_ENABLED) return;
    const delay = Math.max(0, dueDate.getTime() - env.DUE_SOON_HOURS * 3_600_000 - Date.now());
    try {
        await withTimeout(getReminderQueue().add(
            "due-soon",
            { kind: "due-soon", requestId },
            { jobId: `due-soon-${requestId}`, delay, removeOnComplete: true, removeOnFail: 100 }
        ));
    } catch (err) {
        logger.warn({ err: (err as Error).message, requestId }, "Could not schedule due-soon reminder; the sweep will cover it");
    }
};

// Recompute a user's reputation off the request path (P6-02). Falls back to computing inline when the queue
// is off or Redis is down, so the score never goes stale because of an outage. Never throws.
export const enqueueReputation = async (userId: number): Promise<void> => {
    const inline = async () => {
        const { recomputeReputation } = await import("../services/reputationService");
        await recomputeReputation(userId).catch((err) => logger.error({ err, userId }, "Reputation recompute failed"));
    };
    if (!env.QUEUE_ENABLED) return inline();
    try {
        // Short debounce: a burst of events for one user collapses into one recompute.
        await withTimeout(getReputationQueue().add(
            "recompute",
            { userId },
            { jobId: `reputation-${userId}`, delay: 2000, removeOnComplete: true, removeOnFail: 100 }
        ));
    } catch (err) {
        logger.warn({ err: (err as Error).message, userId }, "Could not queue reputation recompute; computing inline");
        await inline();
    }
};

// Registers the repeatable sweep (idempotent: same scheduler id is updated, not duplicated).
export const registerSweep = async (): Promise<void> => {
    if (!env.QUEUE_ENABLED || env.OVERDUE_SWEEP_MINUTES <= 0) return;
    await getReminderQueue().upsertJobScheduler(
        "reminder-sweep",
        { every: env.OVERDUE_SWEEP_MINUTES * 60_000 },
        { name: "sweep", data: { kind: "sweep" }, opts: { removeOnComplete: true, removeOnFail: 100 } }
    );
};

export const closeQueues = async () => {
    await Promise.allSettled([emailQueue?.close(), reminderQueue?.close(), reputationQueue?.close()]);
};
