import { env } from "../config/env";
import { logger } from "./logger";

// Error tracking adapter (P8-04). Sentry when SENTRY_DSN is set, otherwise a no-op (errors are still logged).
// Sentry is loaded lazily so local runs do not pay for it.
type Sentry = typeof import("@sentry/node");
let sentry: Sentry | null = null;

export const initErrorTracking = (service: "api" | "worker") => {
    if (!env.SENTRY_DSN) return;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        sentry = require("@sentry/node") as Sentry;
        sentry.init({
            dsn: env.SENTRY_DSN,
            environment: env.NODE_ENV,
            release: env.RELEASE || undefined,
            tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
            initialScope: { tags: { service } },
            // Never send request bodies, cookies or auth headers (stripped below).
            beforeSend(event) {
                if (event.request) {
                    delete event.request.data;
                    delete event.request.cookies;
                    if (event.request.headers) delete event.request.headers.authorization;
                }
                return event;
            },
        });
        logger.info({ service }, "Error tracking enabled (Sentry)");
    } catch (err) {
        logger.warn({ err }, "SENTRY_DSN is set but Sentry could not start; errors are only logged");
        sentry = null;
    }
};

export const captureError = (err: unknown, context: { reqId?: unknown; userId?: number; path?: string } = {}) => {
    if (!sentry) return;
    sentry.withScope((scope) => {
        if (context.userId) scope.setUser({ id: String(context.userId) }); // id only, never email
        if (context.reqId) scope.setTag("request_id", String(context.reqId));
        if (context.path) scope.setTag("path", context.path);
        sentry!.captureException(err);
    });
};

export const flushErrorTracking = async () => {
    if (sentry) await sentry.flush(2000).catch(() => undefined);
};
