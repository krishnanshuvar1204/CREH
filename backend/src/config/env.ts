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
    // Adapters (SPEC D-004): "console" logs emails, "gmail" sends them via Gmail SMTP. Geocoding needs a Mapbox token.
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || "console",
    GMAIL_USER: process.env.GMAIL_USER || "",
    GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD || "",
    EMAIL_FROM: process.env.EMAIL_FROM || (process.env.GMAIL_USER ? `CREH <${process.env.GMAIL_USER}>` : "CREH <noreply@localhost>"),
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
    // ---- Phase 8: hardening ----
    // Discovery result cache (Redis). 0 disables it.
    DISCOVERY_CACHE_TTL_SECONDS: parseInt(process.env.DISCOVERY_CACHE_TTL_SECONDS || "60", 10),
    // Number of reverse proxies in front of the API (for client IPs in rate limiting). 0 = direct.
    TRUST_PROXY: parseInt(process.env.TRUST_PROXY || "0", 10),
    // Per-client budgets (per 15 min). Writes = POST/PUT/PATCH/DELETE.
    RATE_LIMIT_WRITES_PER_15MIN: parseInt(process.env.RATE_LIMIT_WRITES_PER_15MIN || "300", 10),
    RATE_LIMIT_READS_PER_15MIN: parseInt(process.env.RATE_LIMIT_READS_PER_15MIN || "3000", 10),
    // Error tracking: Sentry when set, otherwise errors are only logged.
    SENTRY_DSN: process.env.SENTRY_DSN || "",
    SENTRY_TRACES_SAMPLE_RATE: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE || "0"),
    RELEASE: process.env.RELEASE || "",
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
};

export const isProd = env.NODE_ENV === "production";

// Secrets review (P8-02): refuse to boot production with weak or development-only settings.
if (isProd) {
    const problems: string[] = [];
    if (env.JWT_SECRET.length < 32) problems.push("JWT_SECRET must be at least 32 characters");
    if (env.ENABLE_DEV_ROUTES) problems.push("ENABLE_DEV_ROUTES must be false");
    if (!env.RATE_LIMIT_ENABLED) problems.push("RATE_LIMIT_ENABLED must be true");
    if (env.CORS_ORIGIN.some((o) => o === "*" || o.startsWith("http://localhost"))) problems.push("CORS_ORIGIN must list the real site origin(s)");
    if (env.EMAIL_PROVIDER === "console") problems.push("EMAIL_PROVIDER=console prints codes to the log; use gmail");
    if (problems.length) throw new Error(`Unsafe production configuration:\n - ${problems.join("\n - ")}`);
}
