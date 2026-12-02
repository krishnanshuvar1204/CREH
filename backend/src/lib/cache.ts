import type IORedis from "ioredis";
import { env } from "../config/env";
import { createConnection } from "../queue/connection";

// Tiny best-effort JSON cache on Redis. Every call degrades to a miss / no-op when Redis is off or down,
// so a cache problem can never fail a request.
let conn: IORedis | null = null;
const client = () => (env.QUEUE_ENABLED ? (conn ??= createConnection("producer")) : null);

const withTimeout = <T>(p: Promise<T>, ms = 500): Promise<T> =>
    Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("cache timeout")), ms).unref())]);

export const cacheGet = async <T>(key: string): Promise<T | null> => {
    try {
        const c = client();
        if (!c) return null;
        const raw = await withTimeout(c.get(key));
        return raw ? (JSON.parse(raw) as T) : null;
    } catch {
        return null;
    }
};

export const cacheSet = async (key: string, value: unknown, ttlSeconds: number): Promise<void> => {
    try {
        const c = client();
        if (c) await withTimeout(c.set(key, JSON.stringify(value), "EX", ttlSeconds));
    } catch {
        /* ignore */
    }
};

export const cacheDel = async (key: string): Promise<void> => {
    try {
        const c = client();
        if (c) await withTimeout(c.del(key));
    } catch {
        /* ignore */
    }
};

// Atomic counter (used as a cache "generation": bumping it invalidates every key built from the old value).
export const cacheIncr = async (key: string): Promise<void> => {
    try {
        const c = client();
        if (c) await withTimeout(c.incr(key));
    } catch {
        /* ignore */
    }
};

// Like cacheGet but distinguishes "Redis unavailable" (undefined) from "missing" (null).
export const cacheGetRaw = async (key: string): Promise<string | null | undefined> => {
    try {
        const c = client();
        if (!c) return undefined;
        return await withTimeout(c.get(key));
    } catch {
        return undefined;
    }
};

// Opens the connection at boot so the first request does not miss the cache while connecting.
export const warmCache = () => void client();
