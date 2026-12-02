import { env } from "../config/env";
import { cacheGet, cacheGetRaw, cacheIncr, cacheSet } from "../lib/cache";
import { geohash } from "../lib/geo";
import { logger } from "../lib/logger";
import { DiscoveryParams, searchNearby } from "./discoveryService";

// Discovery result cache (P8-01).
//  - Key: generation + geohash(8) of the origin + radius + sorted filters + sort + page.
//  - The origin is snapped to its geohash cell centre (max ~21 m shift) so nearby users share entries; the
//    snapped point is also what the query uses, so a cached answer is exactly what a fresh query would return.
//  - Invalidation: any change that can alter results bumps `discovery:gen`, which orphans every old key
//    (they expire by TTL). Changes not covered (owner reputation score) are at most TTL seconds stale.
//  - Redis down or TTL 0: no cache, same results.
const GEN_KEY = "discovery:gen";

export const invalidateDiscovery = async (reason: string) => {
    if (env.DISCOVERY_CACHE_TTL_SECONDS <= 0) return;
    await cacheIncr(GEN_KEY);
    logger.debug({ reason }, "Discovery cache invalidated");
};

type Result = Awaited<ReturnType<typeof searchNearby>>;

export const searchNearbyCached = async (p: DiscoveryParams): Promise<{ result: Result; cache: "HIT" | "MISS" | "BYPASS" }> => {
    const cell = geohash(p.lat, p.lng, 8);
    const snapped: DiscoveryParams = { ...p, lat: cell.lat, lng: cell.lng };
    if (env.DISCOVERY_CACHE_TTL_SECONDS <= 0) return { result: await searchNearby(snapped), cache: "BYPASS" };

    const gen = await cacheGetRaw(GEN_KEY);
    if (gen === undefined) return { result: await searchNearby(snapped), cache: "BYPASS" }; // Redis unavailable

    const key = [
        "discovery",
        `g${gen ?? 0}`,
        cell.hash,
        p.radius_m,
        (p.category ?? []).slice().sort().join(",") || "*",
        p.availability.slice().sort().join(","),
        p.sort,
        p.limit,
        p.offset,
    ].join(":");
    const cached = await cacheGet<Result>(key);
    if (cached) return { result: cached, cache: "HIT" };

    const result = await searchNearby(snapped);
    await cacheSet(key, result, env.DISCOVERY_CACHE_TTL_SECONDS);
    return { result, cache: "MISS" };
};
