import * as dotenv from "dotenv";

dotenv.config();

const required = (name: string): string => {
    const value = process.env[name];
    if (!value) {
        throw new Error(`Missing required environment variable: ${name} (see backend/.env.example)`);
    }
    return value;
};

export const env = {
    NODE_ENV: process.env.NODE_ENV || "development",
    PORT: parseInt(process.env.PORT || "5000", 10),
    JWT_SECRET: required("JWT_SECRET"),
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "15m",
    // Refresh tokens are opaque, stored hashed, and rotated on every use.
    REFRESH_TOKEN_TTL_DAYS: parseInt(process.env.REFRESH_TOKEN_TTL_DAYS || "30", 10),
    // Email verification codes.
    VERIFICATION_CODE_TTL_MIN: parseInt(process.env.VERIFICATION_CODE_TTL_MIN || "15", 10),
    // Adapters (SPEC D-004): "console" logs emails, "resend" sends them. Geocoding needs a Mapbox token.
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || "console",
    EMAIL_FROM: process.env.EMAIL_FROM || "CREH <onboarding@resend.dev>",
    RESEND_API_KEY: process.env.RESEND_API_KEY || "",
    MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN || "",
    // Image storage adapter: Cloudinary signed uploads when all three are set, otherwise local disk (dev).
    CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || "",
    CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "",
    CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || "",
    // Rate limiting can be disabled for manual load/regression runs.
    RATE_LIMIT_ENABLED: (process.env.RATE_LIMIT_ENABLED ?? "true") === "true",
    // Comma separated list of allowed browser origins.
    CORS_ORIGIN: (process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((s) => s.trim()),
    // Dev-only helpers (e.g. POST /api/resources/seed) are mounted only when true.
    ENABLE_DEV_ROUTES:
        (process.env.ENABLE_DEV_ROUTES ?? (process.env.NODE_ENV === "production" ? "false" : "true")) === "true",
    // Minutes between the repeatable reminder/overdue sweeps (Phase 4 timer, Phase 5 BullMQ job); 0 disables.
    OVERDUE_SWEEP_MINUTES: parseInt(process.env.OVERDUE_SWEEP_MINUTES || "15", 10),
    // ---- Phase 5: notifications ----
    // Redis backs the BullMQ queues. QUEUE_ENABLED=false skips Redis entirely: emails are sent inline (no retries)
    // and reminders run on a plain timer. Useful for quick local runs.
    REDIS_URL: process.env.REDIS_URL || "redis://localhost:6379",
    QUEUE_ENABLED: (process.env.QUEUE_ENABLED ?? "true") === "true",
    // Run the worker inside the API process (dev convenience). In production run `npm run worker` separately.
    EMBED_WORKER: (process.env.EMBED_WORKER ?? (process.env.NODE_ENV === "production" ? "false" : "true")) === "true",
    // Link used in notification emails.
    APP_URL: (process.env.APP_URL || (process.env.CORS_ORIGIN || "http://localhost:5173").split(",")[0]).trim(),
    EMAIL_MAX_ATTEMPTS: parseInt(process.env.EMAIL_MAX_ATTEMPTS || "5", 10),
    EMAIL_BACKOFF_SECONDS: parseInt(process.env.EMAIL_BACKOFF_SECONDS || "10", 10),
    // Reminder windows: borrowers are warned this many hours before the due date.
    DUE_SOON_HOURS: parseInt(process.env.DUE_SOON_HOURS || "24", 10),
    // Overdue loans: the owner is also reminded (escalation) from this many days overdue.
    OVERDUE_ESCALATION_DAYS: parseInt(process.env.OVERDUE_ESCALATION_DAYS || "3", 10),
    LOG_LEVEL: process.env.LOG_LEVEL || "info",
};

export const isProd = env.NODE_ENV === "production";
