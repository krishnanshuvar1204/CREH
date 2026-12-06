import "reflect-metadata";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import path from "path";
import crypto from "crypto";
import pinoHttp from "pino-http";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { AppDataSource } from "./data-source";
import routes from "./routes";
import { startFallbackTimer, startWorkers } from "./queue/worker";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { captureError, flushErrorTracking, initErrorTracking } from "./lib/errorTracking";
import { closeQueues } from "./queue/queues";
import { warmCache } from "./lib/cache";
import { razorpayWebhook } from "./controllers/PaymentController";

initErrorTracking("api");

const app = express();
app.disable("x-powered-by");
// Client IPs (rate limiting, logs) are only trustworthy when the number of proxies in front is known.
if (env.TRUST_PROXY > 0) app.set("trust proxy", env.TRUST_PROXY);

// Security headers (P8-02). The API serves JSON and uploaded images only, so the CSP is locked down;
// images must stay embeddable by the frontend origin (cross-origin resource policy).
app.use(
    helmet({
        contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], imgSrc: ["'self'"] } },
        crossOriginResourcePolicy: { policy: "cross-origin" },
    })
);

app.use(
    pinoHttp({
        logger,
        genReqId: (req, res) => {
            const id = (req.headers["x-request-id"] as string) || crypto.randomUUID();
            res.setHeader("x-request-id", id);
            return id;
        },
    })
);
app.use(cors({ origin: env.CORS_ORIGIN, maxAge: 600 }));
// Razorpay webhook: the signature covers the exact bytes, so this route gets the raw body (before any JSON parser)
// and sits outside the user-facing router and its per-client limits.
app.post("/api/webhooks/razorpay", express.raw({ type: "*/*", limit: "100kb" }), razorpayWebhook);

// Body size (P8-02): only the routes that accept base64 images (avatar, listing photos, chat) get the large
// limit; everything else is capped at 100 kB.
const IMAGE_BODY_ROUTES = [
    /^\/api\/users\/me\/?$/,
    /^\/api\/resources\/\d+\/images\/?$/,
    /^\/api\/requests\/\d+\/messages\/?$/,
    /^\/api\/requests\/\d+\/disputes\/?$/, // evidence photos
    /^\/api\/requests\/\d+\/return\/?$/, // return photos
    /^\/api\/disputes\/\d+\/respond\/?$/,
];
const largeJson = express.json({ limit: "12mb" });
const smallJson = express.json({ limit: "100kb" });
app.use((req, res, next) => (IMAGE_BODY_ROUTES.some((r) => r.test(req.path)) ? largeJson : smallJson)(req, res, next));

// Serve uploaded files (images only; never directory listings, never executed)
app.use(
    "/uploads",
    express.static(path.join(__dirname, "../uploads"), {
        index: false,
        dotfiles: "deny",
        setHeaders: (res) => res.setHeader("Cache-Control", "public, max-age=604800, immutable"),
    })
);

// OpenAPI contract (P8-04)
app.get("/api/openapi.yaml", (_req, res) => res.type("text/yaml").sendFile(path.join(__dirname, "../../docs/openapi.yaml")));

app.get("/api/health", async (_req, res) => {
    const dbUp = AppDataSource.isInitialized && (await AppDataSource.query("SELECT 1").then(() => true, () => false));
    res.status(dbUp ? 200 : 503).json({ status: dbUp ? "ok" : "degraded", db: dbUp ? "up" : "down" });
});

app.use("/api", routes);

app.use(notFoundHandler);
app.use(errorHandler);

process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection");
    captureError(reason);
});

AppDataSource.initialize()
    .then(() => {
        logger.info("Data source initialized");
        warmCache();
        const server = app.listen(env.PORT, () => logger.info(`Server is running on port ${env.PORT}`));

        // Graceful shutdown: stop accepting connections, let in-flight requests finish, then close resources.
        const shutdown = (signal: string) => {
            logger.info({ signal }, "Shutting down");
            server.close(async () => {
                await Promise.allSettled([closeQueues(), AppDataSource.destroy(), flushErrorTracking()]);
                process.exit(0);
            });
            setTimeout(() => process.exit(1), 10_000).unref();
        };
        process.once("SIGTERM", () => shutdown("SIGTERM"));
        process.once("SIGINT", () => shutdown("SIGINT"));

        // Phase 5: reminders and email delivery run on BullMQ. In production run `npm run worker` separately
        // (EMBED_WORKER=false); without Redis (QUEUE_ENABLED=false) a plain timer does the sweep.
        if (!env.QUEUE_ENABLED) startFallbackTimer();
        else if (env.EMBED_WORKER) {
            startWorkers().catch((err) => logger.error({ err }, "Could not start notification workers (is Redis running?)"));
        }
    })
    .catch((err) => {
        logger.error({ err }, "Error during data source initialization");
        process.exit(1);
    });
