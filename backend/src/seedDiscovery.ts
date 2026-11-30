import { AppDataSource } from "./data-source";
import { User } from "./entity/User";
import { Resource, ResourceAvailability, ResourceCategory, ResourceType } from "./entity/Resource";

// P3-05 fixtures: listings at known distances (due north of CENTER) so each radius can be checked by hand.
// Usage: npm run seed:discovery [lat lng]   (idempotent: re-running replaces the "[P3]" items)
const CENTER = { lat: Number(process.argv[2] ?? 37.7749), lng: Number(process.argv[3] ?? -122.4194) };

const FIXTURES = [
    { title: "[P3] 300 m tools", m: 300, category: ResourceCategory.TOOLS, sharing: 5000 },
    { title: "[P3] 800 m books", m: 800, category: ResourceCategory.BOOKS, sharing: 5000 },
    { title: "[P3] 1500 m kitchen", m: 1500, category: ResourceCategory.KITCHEN, sharing: 5000 },
    { title: "[P3] 1800 m outdoors", m: 1800, category: ResourceCategory.OUTDOORS, sharing: 5000 },
    { title: "[P3] 4000 m furniture (free)", m: 4000, category: ResourceCategory.FURNITURE, sharing: 5000, donation: true },
    { title: "[P3] 800 m but 500 m sharing radius", m: 800, category: ResourceCategory.TOOLS, sharing: 500 },
    { title: "[P3] 600 m reserved", m: 600, category: ResourceCategory.ELECTRONICS, sharing: 5000, availability: ResourceAvailability.RESERVED },
    { title: "[P3] 700 m paused", m: 700, category: ResourceCategory.OTHER, sharing: 5000, availability: ResourceAvailability.UNAVAILABLE },
];

async function main() {
    await AppDataSource.initialize();
    const owner = await AppDataSource.getRepository(User).findOneBy({ email: "test@creh.com" });
    if (!owner) throw new Error("Run `npm run seed` first (needs test@creh.com).");
    const repo = AppDataSource.getRepository(Resource);

    await AppDataSource.query(`DELETE FROM resources WHERE title LIKE '[P3] %' AND "ownerId" = $1`, [owner.id]);
    for (const f of FIXTURES) {
        const [row] = await AppDataSource.query(
            `SELECT ST_X(g::geometry) AS lng, ST_Y(g::geometry) AS lat
               FROM (SELECT ST_Project(ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3::float8, 0::float8) AS g) t`,
            [CENTER.lng, CENTER.lat, f.m]
        );
        await repo.save(
            repo.create({
                owner,
                title: f.title,
                description: `Fixture placed ${f.m} m north of the test centre.`,
                category: f.category,
                resource_type: f.donation ? ResourceType.DONATION : ResourceType.LOAN,
                is_donation: !!f.donation,
                lending_duration_days: f.donation ? undefined : 3,
                sharing_radius_m: f.sharing,
                image_urls: [],
                availability: f.availability ?? ResourceAvailability.AVAILABLE,
                location: { type: "Point", coordinates: [row.lng, row.lat] } as any,
            })
        );
    }
    console.log(`Seeded ${FIXTURES.length} discovery fixtures around ${CENTER.lat}, ${CENTER.lng}`);
    await AppDataSource.destroy();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
