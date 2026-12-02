import { NextFunction, Request, Response } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { verifyAccessToken } from "../services/tokenService";
import { env } from "../config/env";

const passthrough = (_req: Request, _res: Response, next: NextFunction) => next();

// Signed-in callers are limited per account (so a shared NAT/IP is not punished); others per IP.
const clientKey = (req: Request): string => {
    const h = req.headers.authorization;
    if (h?.startsWith("Bearer ")) {
        try {
            return `u:${verifyAccessToken(h.slice(7)).userId}`;
        } catch {
            /* fall through to IP */
        }
    }
    return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
};

const make = (opts: {
    windowMinutes: number;
    max: number;
    skipSuccessfulRequests?: boolean;
    perClient?: boolean;
    skip?: (req: Request) => boolean;
    message?: string;
}) =>
    !env.RATE_LIMIT_ENABLED
        ? passthrough
        : rateLimit({
              windowMs: opts.windowMinutes * 60 * 1000,
              limit: opts.max,
              standardHeaders: "draft-7",
              legacyHeaders: false,
              skipSuccessfulRequests: opts.skipSuccessfulRequests,
              ...(opts.perClient ? { keyGenerator: clientKey } : {}),
              ...(opts.skip ? { skip: opts.skip } : {}),
              handler: (_req, res) => {
                  res.status(429).json({ error: opts.message ?? "Too many attempts. Please try again in a few minutes." });
              },
          });

// Credential guessing: only failed logins count toward the limit.
export const loginLimiter = make({ windowMinutes: 15, max: 10, skipSuccessfulRequests: true });
// Account creation / token refresh / code verification.
export const registerLimiter = make({ windowMinutes: 60, max: 10 });
export const refreshLimiter = make({ windowMinutes: 15, max: 60 });
export const verifyLimiter = make({ windowMinutes: 15, max: 20 });

// ---- Phase 8: general budgets (P8-02) ----
const isWrite = (req: Request) => !["GET", "HEAD", "OPTIONS"].includes(req.method);
const slowDown = "You're doing that too often. Please wait a few minutes and try again.";
// Applied to the whole /api router.
export const writeLimiter = make({ windowMinutes: 15, max: env.RATE_LIMIT_WRITES_PER_15MIN, perClient: true, skip: (r) => !isWrite(r), message: slowDown });
export const readLimiter = make({ windowMinutes: 15, max: env.RATE_LIMIT_READS_PER_15MIN, perClient: true, skip: isWrite, message: slowDown });
// Tighter limits on endpoints that create content other people see or get notified about.
export const reportLimiter = make({ windowMinutes: 60, max: 10, perClient: true, message: slowDown });
export const reviewLimiter = make({ windowMinutes: 60, max: 30, perClient: true, message: slowDown });
export const groupCreateLimiter = make({ windowMinutes: 60, max: 5, perClient: true, message: slowDown });
export const announcementLimiter = make({ windowMinutes: 60, max: 10, perClient: true, message: slowDown });
export const requestCreateLimiter = make({ windowMinutes: 60, max: 30, perClient: true, message: slowDown });
export const listingCreateLimiter = make({ windowMinutes: 60, max: 20, perClient: true, message: slowDown });
export const chatLimiter = make({ windowMinutes: 1, max: 30, perClient: true, message: slowDown });
