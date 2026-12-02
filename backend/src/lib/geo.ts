import { createHmac } from "crypto";
import { env } from "../config/env";

const M_PER_DEG_LAT = 111_320;
const MIN_OFFSET_M = 100;
const MAX_OFFSET_M = 300;

// Privacy (P3-03): public endpoints never return a listing's exact coordinates. Each listing gets a fixed
// pseudo-random offset of 100-300 m derived from an HMAC of its id. It is deterministic on purpose: repeated
// requests (or averaging many of them) cannot narrow the real position down.
export const obfuscateCoordinates = (id: number, lng: number, lat: number): [number, number] => {
    const h = createHmac("sha256", env.JWT_SECRET).update(`location:${id}`).digest();
    const angle = (h.readUInt16BE(0) / 0xffff) * 2 * Math.PI;
    const distance = MIN_OFFSET_M + (h.readUInt16BE(2) / 0xffff) * (MAX_OFFSET_M - MIN_OFFSET_M);

    const dLat = (distance * Math.cos(angle)) / M_PER_DEG_LAT;
    const dLng = (distance * Math.sin(angle)) / (M_PER_DEG_LAT * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
    const round = (n: number) => Math.round(n * 1e5) / 1e5;
    return [round(lng + dLng), round(lat + dLat)];
};

type GeoPoint = { type?: string; coordinates: [number, number] } | string | null | undefined;

// Returns a copy of a resource with its location replaced by the obfuscated point.
export const withObfuscatedLocation = <T extends { id: number; location?: any }>(resource: T): T => {
    const loc = resource.location as GeoPoint;
    if (!loc || typeof loc === "string" || !Array.isArray(loc.coordinates)) return resource;
    const [lng, lat] = loc.coordinates;
    return { ...resource, location: { type: "Point", coordinates: obfuscateCoordinates(resource.id, lng, lat) } };
};

// ---- Geohash (P8-01 discovery cache) ----
const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

// Encodes a point and returns the cell's centre. Precision 8 = cells of ~38 m x 19 m.
export const geohash = (lat: number, lng: number, precision = 8): { hash: string; lat: number; lng: number } => {
    let latR: [number, number] = [-90, 90];
    let lngR: [number, number] = [-180, 180];
    let hash = "";
    let bits = 0;
    let ch = 0;
    let even = true;
    while (hash.length < precision) {
        const r = even ? lngR : latR;
        const v = even ? lng : lat;
        const mid = (r[0] + r[1]) / 2;
        ch <<= 1;
        if (v >= mid) {
            ch |= 1;
            r[0] = mid;
        } else r[1] = mid;
        even = !even;
        if (++bits === 5) {
            hash += BASE32[ch];
            bits = 0;
            ch = 0;
        }
    }
    return { hash, lat: (latR[0] + latR[1]) / 2, lng: (lngR[0] + lngR[1]) / 2 };
};
