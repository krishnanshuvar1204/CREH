import "reflect-metadata";
import { AppDataSource } from "./data-source";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { startFallbackTimer, startWorkers } from "./queue/worker";
import { closeQueues } from "./queue/queues";
import { initErrorTracking } from "./lib/errorTracking";

initErrorTracking("worker");

// Standalone worker process: `npm run worker`. Run it next to the API (set EMBED_WORKER=false on the API).
async function main() {
    await AppDataSource.initialize();
    if (!env.QUEUE_ENABLED) {
        logger.warn("QUEUE_ENABLED=false: running the fallback timer only");
        startFallbackTimer();
        return;
    }
    const stop = await startWorkers();
    const shutdown = async () => {
        await stop();
        await closeQueues();
        await AppDataSource.destroy();
        process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}

main().catch((err) => {
    logger.error({ err }, "Worker failed to start");
    process.exit(1);
});
