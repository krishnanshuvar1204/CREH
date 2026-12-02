import { MigrationInterface, QueryRunner } from "typeorm";

// Phase 3 (P3-01): resources.location becomes geography(Point,4326) so ST_DWithin / ST_Distance on metres can use
// a GiST index directly (the old geometry column + ::geography cast could not). Same index name as the baseline.
export class Phase3Discovery1795300000000 implements MigrationInterface {
    name = "Phase3Discovery1795300000000";

    public async up(q: QueryRunner): Promise<void> {
        await q.query(`DROP INDEX IF EXISTS "public"."IDX_6d9de077c3d0e3dafe3f31207a"`);
        await q.query(
            `ALTER TABLE "resources" ALTER COLUMN "location" TYPE geography(Point,4326) USING "location"::geography`
        );
        await q.query(`CREATE INDEX "IDX_6d9de077c3d0e3dafe3f31207a" ON "resources" USING GiST ("location")`);

        // Supports the "recent" sort and the live-listing filter used by discovery.
        await q.query(
            `CREATE INDEX "IDX_resources_discovery" ON "resources" ("availability", "created_at" DESC) WHERE "deleted_at" IS NULL`
        );
    }

    public async down(q: QueryRunner): Promise<void> {
        await q.query(`DROP INDEX IF EXISTS "public"."IDX_resources_discovery"`);
        await q.query(`DROP INDEX IF EXISTS "public"."IDX_6d9de077c3d0e3dafe3f31207a"`);
        await q.query(
            `ALTER TABLE "resources" ALTER COLUMN "location" TYPE geometry(Point,4326) USING "location"::geometry`
        );
        await q.query(`CREATE INDEX "IDX_6d9de077c3d0e3dafe3f31207a" ON "resources" USING GiST ("location")`);
    }
}
