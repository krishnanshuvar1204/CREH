import IORedis from "ioredis";
import { env } from "../config/env";
import { logger } from "../lib/logger";

// BullMQ needs two kinds of connections:
//  - producers (the API): fail fast when Redis is down instead of hanging a request;
//  - workers: block forever and reconnect (maxRetriesPerRequest must be null).
export const createConnection = (kind: "producer" | "worker"): IORedis => {
    const conn = new IORedis(env.REDIS_URL, {
        maxRetriesPerRequest: kind === "worker" ? null : 1,
        enableOfflineQueue: kind === "worker",
        retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    let lastLogged = 0;
    conn.on("error", (err) => {
        // ioredis emits an error per failed reconnect; log at most one per 30 s.
        if (Date.now() - lastLogged > 30_000) {
            lastLogged = Date.now();
            logger.warn({ err: err.message, kind }, "Redis connection error");
        }
    });
    return conn;
};
