import { MigrationInterface, QueryRunner } from "typeorm";

export class HighRiskFixes1796486800000 implements MigrationInterface {
    name = "HighRiskFixes1796486800000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Return evidence photos
        await queryRunner.query(`ALTER TABLE "requests" ADD "return_evidence_urls" text array NOT NULL DEFAULT '{}'`);
        // Blind reviews: every review that exists today is already public, so it counts as revealed.
        await queryRunner.query(`ALTER TABLE "reviews" ADD "revealed_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`UPDATE "reviews" SET "revealed_at" = "created_at" WHERE "revealed_at" IS NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "reviews" DROP COLUMN "revealed_at"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "return_evidence_urls"`);
    }
}
