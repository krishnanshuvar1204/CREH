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
