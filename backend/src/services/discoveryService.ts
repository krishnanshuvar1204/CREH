import { AppDataSource } from "../data-source";
import { ResourceAvailability, ResourceCategory } from "../entity/Resource";
import { obfuscateCoordinates } from "../lib/geo";

export type DiscoverySort = "distance" | "recent";

export interface DiscoveryParams {
    lat: number;
    lng: number;
    radius_m: number;
    category?: ResourceCategory[];
    availability: ResourceAvailability[];
    sort: DiscoverySort;
    limit: number;
    offset: number;
}

const DISTANCE_STEP_M = 50;

// Public discovery search. Filters on the real (private) location, but only ever returns an obfuscated pin and a
// distance rounded to 50 m. Excludes soft-deleted and admin-hidden listings, paused listings, and listings of suspended/deleted owners.
export const searchNearby = async (p: DiscoveryParams) => {
    const origin = "ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography";
    const args: unknown[] = [p.lng, p.lat, p.radius_m, p.availability];
    let categoryClause = "";
    if (p.category?.length) {
        args.push(p.category);
        categoryClause = `AND r.category = ANY($${args.length}::resources_category_enum[])`;
    }
    args.push(p.limit, p.offset);
    const limitIdx = args.length - 1;
    const offsetIdx = args.length;

    const orderBy = p.sort === "recent" ? "r.created_at DESC, r.id DESC" : "distance_m ASC, r.id ASC";

    const rows: any[] = await AppDataSource.query(
        `SELECT r.id, r.title, r.description, r.category, r.resource_type, r.is_donation, r.lending_duration_days,
                r.sharing_radius_m, r.image_urls, r.availability, r.created_at, r.security_deposit_amount,
                ST_X(r.location::geometry) AS lng, ST_Y(r.location::geometry) AS lat,
                ST_Distance(r.location, ${origin}) AS distance_m,
                u.id AS owner_id, u.name AS owner_name, u.reputation_score AS owner_reputation,
                u.verification_status AS owner_verification,
                COUNT(*) OVER() AS total
           FROM resources r
           JOIN users u ON u.id = r."ownerId"
          WHERE r.deleted_at IS NULL AND r.hidden_at IS NULL
            AND u.suspended_at IS NULL AND u.deleted_at IS NULL
            AND r.availability = ANY($4::resources_availability_enum[])
            AND ST_DWithin(r.location, ${origin}, $3)
            AND ST_DWithin(r.location, ${origin}, r.sharing_radius_m)
            ${categoryClause}
          ORDER BY ${orderBy}
          LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        args
    );

    const total = rows.length ? Number(rows[0].total) : 0;
    const items = rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        category: r.category,
        resource_type: r.resource_type,
        is_donation: r.is_donation,
        lending_duration_days: r.lending_duration_days,
        sharing_radius_m: r.sharing_radius_m,
        security_deposit_amount: r.security_deposit_amount === null ? null : Number(r.security_deposit_amount),
        image_urls: r.image_urls,
        availability: r.availability,
        created_at: r.created_at,
        location: { type: "Point", coordinates: obfuscateCoordinates(r.id, r.lng, r.lat) },
        distance_m: Math.max(DISTANCE_STEP_M, Math.round(Number(r.distance_m) / DISTANCE_STEP_M) * DISTANCE_STEP_M),
        owner: {
            id: r.owner_id,
            name: r.owner_name,
            reputation: Number(r.owner_reputation),
            verification_status: r.owner_verification,
        },
    }));

    return { items, total, limit: p.limit, offset: p.offset, has_more: p.offset + items.length < total };
};
