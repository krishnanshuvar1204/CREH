import { MigrationInterface, QueryRunner } from "typeorm";

export class TwoSidedHandover1796486700000 implements MigrationInterface {
    name = "TwoSidedHandover1796486700000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "requests" ADD "borrower_confirmed_pickup_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TABLE "requests" ADD "pickup_denied_at" TIMESTAMP WITH TIME ZONE`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'handover_claimed'`);
        await queryRunner.query(`ALTER TYPE "public"."notifications_type_enum" ADD VALUE IF NOT EXISTS 'handover_disputed'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // Postgres cannot drop enum values; the two notification types stay (unused) after a rollback.
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "pickup_denied_at"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN "borrower_confirmed_pickup_at"`);
    }
}
