import { Worker } from "bullmq";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import { captureError } from "../lib/errorTracking";
import { markEmailFailed, sendNotificationEmail } from "../services/notificationService";
import { recomputeReputation } from "../services/reputationService";
import { runDueSoon, runReminderSweep } from "../services/reminderService";
import { createConnection } from "./connection";
import { EMAIL_QUEUE, REMINDER_QUEUE, REPUTATION_QUEUE, EmailJob, ReminderJob, ReputationJob, registerSweep } from "./queues";

// Redis outages emit an error per reconnect attempt; log one line per 30 s instead of a stack each time.
const workerError = (name: string) => {
    let last = 0;
    return (err: Error) => {
        if (Date.now() - last < 30_000) return;
        last = Date.now();
        logger.warn({ worker: name, err: err.message || (err as any).code || "connection error" }, "Worker error (is Redis reachable?)");
    };
};

// Starts the email + reminder workers. Returns a stop function.
export const startWorkers = async (): Promise<() => Promise<void>> => {
    const emailWorker = new Worker<EmailJob>(
        EMAIL_QUEUE,
        async (job) => {
            const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
            await sendNotificationEmail(job.data.notificationId, { final: last });
        },
        { connection: createConnection("worker"), concurrency: 5 }
    );
    emailWorker.on("failed", (job, err) => {
        const attempts = job?.opts.attempts ?? 1;
        const willRetry = !!job && job.attemptsMade < attempts;
        logger.warn({ jobId: job?.id, attempt: job?.attemptsMade, err: err.message, willRetry }, "Email job failed");
        if (job && !willRetry) {
            void markEmailFailed(job.data.notificationId).catch(() => undefined);
            captureError(err, { path: `queue:${EMAIL_QUEUE}` });
        }
    });
    emailWorker.on("error", workerError("email"));

    const reminderWorker = new Worker<ReminderJob>(
        REMINDER_QUEUE,
        async (job) => {
            if (job.data.kind === "due-soon") await runDueSoon(job.data.requestId);
            else await runReminderSweep();
        },
        { connection: createConnection("worker"), concurrency: 1 }
    );
    reminderWorker.on("failed", (job, err) => {
        logger.error({ jobId: job?.id, err: err.message }, "Reminder job failed");
        captureError(err, { path: `queue:${REMINDER_QUEUE}` });
    });
    reminderWorker.on("error", workerError("reminder"));

    const reputationWorker = new Worker<ReputationJob>(
        REPUTATION_QUEUE,
        async (job) => {
            await recomputeReputation(job.data.userId);
        },
        { connection: createConnection("worker"), concurrency: 2 }
    );
    reputationWorker.on("failed", (job, err) => {
        logger.error({ jobId: job?.id, err: err.message }, "Reputation job failed");
        captureError(err, { path: `queue:${REPUTATION_QUEUE}` });
    });
    reputationWorker.on("error", workerError("reputation"));

    await registerSweep();
    logger.info(
        { sweepMinutes: env.OVERDUE_SWEEP_MINUTES, emailAttempts: env.EMAIL_MAX_ATTEMPTS },
        "Notification workers started"
    );

    return async () => {
        await Promise.allSettled([emailWorker.close(), reminderWorker.close(), reputationWorker.close()]);
    };
};

// Without Redis there is no scheduler: fall back to a plain timer (same sweep, no retries).
export const startFallbackTimer = () => {
    if (env.OVERDUE_SWEEP_MINUTES <= 0) return;
    const run = () => runReminderSweep().catch((err) => logger.error({ err }, "Reminder sweep failed"));
    void run();
    setInterval(run, env.OVERDUE_SWEEP_MINUTES * 60_000).unref();
};
