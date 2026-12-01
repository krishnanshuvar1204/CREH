import { AppDataSource } from "./data-source";

// Fresh-database bootstrap: builds the whole schema straight from the entities (no migrations).
// Usage: npm run db:setup           (creates missing tables/indexes; safe to re-run)
//        npm run db:setup -- --reset (drops everything first: DESTROYS ALL DATA)
async function main() {
    const reset = process.argv.includes("--reset");
    await AppDataSource.initialize();
    await AppDataSource.query(`CREATE EXTENSION IF NOT EXISTS postgis`);
    if (reset) await AppDataSource.dropDatabase();
    await AppDataSource.synchronize();

    const tables = await AppDataSource.query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name <> 'spatial_ref_sys' ORDER BY 1`
    );
    console.log("Tables:", tables.map((t: any) => t.table_name).join(", "));
    const ver = await AppDataSource.query(`SELECT postgis_version() AS v`);
    console.log("PostGIS:", ver[0].v);
    await AppDataSource.destroy();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
