import { MigrationInterface, QueryRunner } from "typeorm";

// Release baseline (P8): the complete v1 schema, generated from the entities with `migration:generate` against an
// empty database. Production databases are created and upgraded with migrations only (`npm run migration:run`);
// `npm run db:setup` (synchronize) stays a local/dev convenience. Pre-release migrations live in
// /legacy-migrations for reference and are not run.

export class ReleaseBaseline1796215952407 implements MigrationInterface {
    name = 'ReleaseBaseline1796215952407'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS postgis`);
        await queryRunner.query(`CREATE TYPE "public"."users_role_enum" AS ENUM('member', 'admin')`);
        await queryRunner.query(`CREATE TYPE "public"."users_verification_status_enum" AS ENUM('unverified', 'email_verified', 'community_pending', 'community_verified')`);
        await queryRunner.query(`CREATE TABLE "users" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "email" character varying NOT NULL, "password_hash" character varying NOT NULL, "role" "public"."users_role_enum" NOT NULL DEFAULT 'member', "verification_status" "public"."users_verification_status_enum" NOT NULL DEFAULT 'unverified', "email_verified_at" TIMESTAMP, "phone" character varying(30), "address" character varying(300), "avatar_url" text, "bio" character varying(500), "community_verification_note" text, "community_verification_submitted_at" TIMESTAMP, "reputation_score" numeric(3,2) NOT NULL DEFAULT '4', "location" geometry(Point,4326), "suspended_at" TIMESTAMP, "deleted_at" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_97672ac88f789774dd47f7c8be3" UNIQUE ("email"), CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."resources_category_enum" AS ENUM('tools', 'electronics', 'outdoors', 'furniture', 'kitchen', 'books', 'other')`);
        await queryRunner.query(`CREATE TYPE "public"."resources_resource_type_enum" AS ENUM('LOAN', 'DONATION')`);
        await queryRunner.query(`CREATE TYPE "public"."resources_availability_enum" AS ENUM('AVAILABLE', 'RESERVED', 'BORROWED', 'UNAVAILABLE')`);
        await queryRunner.query(`CREATE TABLE "resources" ("id" SERIAL NOT NULL, "title" character varying NOT NULL, "description" text NOT NULL, "category" "public"."resources_category_enum" NOT NULL DEFAULT 'other', "resource_type" "public"."resources_resource_type_enum" NOT NULL DEFAULT 'LOAN', "location" geography(Point,4326) NOT NULL, "sharing_radius_m" integer NOT NULL DEFAULT '2000', "lending_duration_days" integer, "is_donation" boolean NOT NULL DEFAULT false, "image_urls" text array NOT NULL DEFAULT '{}', "availability" "public"."resources_availability_enum" NOT NULL DEFAULT 'AVAILABLE', "hidden_at" TIMESTAMP WITH TIME ZONE, "hidden_reason" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP, "ownerId" integer, CONSTRAINT "PK_632484ab9dff41bba94f9b7c85e" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_6d9de077c3d0e3dafe3f31207a" ON "resources" USING GiST ("location") `);
        await queryRunner.query(`CREATE INDEX "IDX_resources_discovery" ON "resources" ("availability", "created_at") WHERE "deleted_at" IS NULL`);
        await queryRunner.query(`CREATE TYPE "public"."requests_status_enum" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'SUPERSEDED', 'ACTIVE', 'OVERDUE', 'RETURNED_PENDING_REVIEW', 'COMPLETED', 'DISPUTED', 'RESOLVED_REFUNDED', 'RESOLVED_PAID_TO_OWNER')`);
        await queryRunner.query(`CREATE TABLE "requests" ("id" SERIAL NOT NULL, "status" "public"."requests_status_enum" NOT NULL DEFAULT 'PENDING', "requested_start" TIMESTAMP WITH TIME ZONE, "requested_end" TIMESTAMP WITH TIME ZONE, "due_date" TIMESTAMP WITH TIME ZONE, "approved_at" TIMESTAMP WITH TIME ZONE, "picked_up_at" TIMESTAMP WITH TIME ZONE, "returned_at" TIMESTAMP WITH TIME ZONE, "security_deposit_amount" numeric(10,2), "deposit_paid" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), "resourceId" integer, "requesterId" integer, "owner_id" integer, CONSTRAINT "PK_0428f484e96f9e6a55955f29b5f" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_6188acb1c47a8e58b705829364" ON "requests" ("owner_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_requests_one_occupying_per_resource" ON "requests" ("resourceId") WHERE "status" IN ('APPROVED','ACTIVE','OVERDUE','RETURNED_PENDING_REVIEW','DISPUTED')`);
        await queryRunner.query(`CREATE INDEX "IDX_requests_due_active" ON "requests" ("due_date") WHERE "status" = 'ACTIVE'`);
        await queryRunner.query(`CREATE TABLE "reviews" ("id" SERIAL NOT NULL, "rating" integer NOT NULL, "comment" text NOT NULL, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "reviewerId" integer, "revieweeId" integer, "requestId" integer, CONSTRAINT "PK_231ae565c273ee700b283f15c1d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_reviews_reviewee_created" ON "reviews" ("revieweeId", "created_at") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_reviews_request_reviewer" ON "reviews" ("requestId", "reviewerId") `);
        await queryRunner.query(`CREATE TYPE "public"."reports_target_type_enum" AS ENUM('user', 'resource')`);
        await queryRunner.query(`CREATE TYPE "public"."reports_reason_enum" AS ENUM('spam', 'inappropriate', 'unsafe', 'scam', 'harassment', 'other')`);
        await queryRunner.query(`CREATE TYPE "public"."reports_status_enum" AS ENUM('OPEN', 'RESOLVED', 'DISMISSED')`);
        await queryRunner.query(`CREATE TABLE "reports" ("id" SERIAL NOT NULL, "target_type" "public"."reports_target_type_enum" NOT NULL, "target_id" integer NOT NULL, "target_user_id" integer NOT NULL, "reason" "public"."reports_reason_enum" NOT NULL, "details" character varying(1000) NOT NULL DEFAULT '', "status" "public"."reports_status_enum" NOT NULL DEFAULT 'OPEN', "resolution_note" text, "action_taken" character varying(30), "resolved_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "reporter_id" integer, "resolved_by" integer, CONSTRAINT "PK_d9013193989303580053c0b5ef6" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_reports_queue" ON "reports" ("status", "created_at") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_reports_open_per_reporter_target" ON "reports" ("reporter_id", "target_type", "target_id") WHERE "status" = 'OPEN'`);
        await queryRunner.query(`CREATE TABLE "refresh_tokens" ("id" SERIAL NOT NULL, "token_hash" character varying NOT NULL, "family_id" uuid NOT NULL, "expires_at" TIMESTAMP NOT NULL, "revoked_at" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "user_id" integer, CONSTRAINT "PK_7d8bee0204106019488c4c50ffa" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_3ddc983c5f7bcf132fd8732c3f" ON "refresh_tokens" ("user_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_a7838d2ba25be1342091b6695f" ON "refresh_tokens" ("token_hash") `);
        await queryRunner.query(`CREATE INDEX "IDX_d5e27da0cd39bc3bb2811fc8ba" ON "refresh_tokens" ("family_id") `);
        await queryRunner.query(`CREATE TYPE "public"."notifications_type_enum" AS ENUM('request_new', 'request_approved', 'request_rejected', 'request_cancelled', 'request_superseded', 'deposit_paid', 'pickup_confirmed', 'return_submitted', 'return_confirmed', 'dispute_opened', 'dispute_resolved', 'due_soon', 'overdue', 'overdue_reminder', 'review_received', 'group_announcement', 'moderation_notice')`);
        await queryRunner.query(`CREATE TYPE "public"."notifications_email_status_enum" AS ENUM('pending', 'sent', 'failed', 'skipped')`);
        await queryRunner.query(`CREATE TABLE "notifications" ("id" SERIAL NOT NULL, "type" "public"."notifications_type_enum" NOT NULL, "title" character varying(200) NOT NULL, "body" text NOT NULL, "request_id" integer, "dedupe_key" character varying(120), "read_at" TIMESTAMP WITH TIME ZONE, "email_status" "public"."notifications_email_status_enum" NOT NULL DEFAULT 'pending', "email_attempts" integer NOT NULL DEFAULT '0', "email_error" text, "email_sent_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "user_id" integer, CONSTRAINT "PK_6a72c3c0f683f6462415e653c3a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_notifications_dedupe" ON "notifications" ("user_id", "dedupe_key") WHERE "dedupe_key" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX "IDX_notifications_email_pending" ON "notifications" ("created_at") WHERE "email_status" = 'pending'`);
        await queryRunner.query(`CREATE INDEX "IDX_notifications_user_unread" ON "notifications" ("user_id") WHERE "read_at" IS NULL`);
        await queryRunner.query(`CREATE INDEX "IDX_notifications_user_created" ON "notifications" ("user_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "messages" ("id" SERIAL NOT NULL, "text" text, "image_url" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "requestId" integer, "senderId" integer, CONSTRAINT "PK_18325f38ae6de43878487eff986" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "email_verifications" ("id" SERIAL NOT NULL, "code_hash" character varying NOT NULL, "expires_at" TIMESTAMP NOT NULL, "attempts" integer NOT NULL DEFAULT '0', "consumed_at" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "user_id" integer, CONSTRAINT "PK_c1ea2921e767f83cd44c0af203f" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_c4f1838323ae1dff5aa0014891" ON "email_verifications" ("user_id") `);
        await queryRunner.query(`CREATE TABLE "disputes" ("id" SERIAL NOT NULL, "reason" text NOT NULL, "status" character varying NOT NULL DEFAULT 'OPEN', "admin_notes" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "requestId" integer, "raisedById" integer, CONSTRAINT "PK_3c97580d01c1a4b0b345c42a107" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "community_groups" ("id" SERIAL NOT NULL, "name" character varying(80) NOT NULL, "name_key" character varying(80) NOT NULL, "description" character varying(500) NOT NULL DEFAULT '', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "created_by" integer, CONSTRAINT "PK_c69dcd2be64285e2c7031894f3a" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_community_groups_name_key" ON "community_groups" ("name_key") `);
        await queryRunner.query(`CREATE TYPE "public"."group_members_role_enum" AS ENUM('owner', 'member')`);
        await queryRunner.query(`CREATE TABLE "group_members" ("id" SERIAL NOT NULL, "role" "public"."group_members_role_enum" NOT NULL DEFAULT 'member', "joined_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "group_id" integer, "user_id" integer, CONSTRAINT "PK_86446139b2c96bfd0f3b8638852" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_group_members_user" ON "group_members" ("user_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_group_members" ON "group_members" ("group_id", "user_id") `);
        await queryRunner.query(`CREATE TABLE "group_announcements" ("id" SERIAL NOT NULL, "title" character varying(150) NOT NULL, "body" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "group_id" integer, "author_id" integer, CONSTRAINT "PK_2d2845e6e9e53ff886fdc110db1" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_group_announcements_group_created" ON "group_announcements" ("group_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "audit_logs" ("id" SERIAL NOT NULL, "action" character varying(50) NOT NULL, "target_type" character varying(20) NOT NULL, "target_id" integer NOT NULL, "note" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "admin_id" integer, CONSTRAINT "PK_1bb179d048bbc581caa3b013439" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_audit_logs_created" ON "audit_logs" ("created_at") `);
        await queryRunner.query(`ALTER TABLE "resources" ADD CONSTRAINT "FK_de3f7c16aa25ca0531df9b60e9c" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "requests" ADD CONSTRAINT "FK_8509b73b6c84dc1f1be2785901f" FOREIGN KEY ("resourceId") REFERENCES "resources"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "requests" ADD CONSTRAINT "FK_5ebb212dcbcf18fa826ab9f75d3" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "requests" ADD CONSTRAINT "FK_6188acb1c47a8e58b7058293642" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "reviews" ADD CONSTRAINT "FK_f9238c3e3739dc40322f577fc46" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "reviews" ADD CONSTRAINT "FK_c8f626e1e943aabb0f90fb8ee61" FOREIGN KEY ("revieweeId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "reviews" ADD CONSTRAINT "FK_5159b6693f161a26dbe3585dc4f" FOREIGN KEY ("requestId") REFERENCES "requests"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "reports" ADD CONSTRAINT "FK_9459b9bf907a3807ef7143d2ead" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "reports" ADD CONSTRAINT "FK_f7790853594bca5892d390e1daf" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "refresh_tokens" ADD CONSTRAINT "FK_3ddc983c5f7bcf132fd8732c3f4" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "notifications" ADD CONSTRAINT "FK_9a8a82462cab47c73d25f49261f" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "messages" ADD CONSTRAINT "FK_1a9a8327f718c21f827d6b12f42" FOREIGN KEY ("requestId") REFERENCES "requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "messages" ADD CONSTRAINT "FK_2db9cf2b3ca111742793f6c37ce" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "email_verifications" ADD CONSTRAINT "FK_c4f1838323ae1dff5aa00148915" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD CONSTRAINT "FK_00bc1676c210548753bb297641f" FOREIGN KEY ("requestId") REFERENCES "requests"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "disputes" ADD CONSTRAINT "FK_8880a40e54bc9b4675323ca102e" FOREIGN KEY ("raisedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "community_groups" ADD CONSTRAINT "FK_1e717b410dcb4f302f65709be17" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "group_members" ADD CONSTRAINT "FK_2c840df5db52dc6b4a1b0b69c6e" FOREIGN KEY ("group_id") REFERENCES "community_groups"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "group_members" ADD CONSTRAINT "FK_20a555b299f75843aa53ff8b0ee" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "group_announcements" ADD CONSTRAINT "FK_5b92d8ffd491d828529f867fd60" FOREIGN KEY ("group_id") REFERENCES "community_groups"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "group_announcements" ADD CONSTRAINT "FK_0499e74a1b004336bf429a1f44d" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "audit_logs" ADD CONSTRAINT "FK_b29de603374cbfa7d776d88e5b5" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "audit_logs" DROP CONSTRAINT "FK_b29de603374cbfa7d776d88e5b5"`);
        await queryRunner.query(`ALTER TABLE "group_announcements" DROP CONSTRAINT "FK_0499e74a1b004336bf429a1f44d"`);
        await queryRunner.query(`ALTER TABLE "group_announcements" DROP CONSTRAINT "FK_5b92d8ffd491d828529f867fd60"`);
        await queryRunner.query(`ALTER TABLE "group_members" DROP CONSTRAINT "FK_20a555b299f75843aa53ff8b0ee"`);
        await queryRunner.query(`ALTER TABLE "group_members" DROP CONSTRAINT "FK_2c840df5db52dc6b4a1b0b69c6e"`);
        await queryRunner.query(`ALTER TABLE "community_groups" DROP CONSTRAINT "FK_1e717b410dcb4f302f65709be17"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP CONSTRAINT "FK_8880a40e54bc9b4675323ca102e"`);
        await queryRunner.query(`ALTER TABLE "disputes" DROP CONSTRAINT "FK_00bc1676c210548753bb297641f"`);
        await queryRunner.query(`ALTER TABLE "email_verifications" DROP CONSTRAINT "FK_c4f1838323ae1dff5aa00148915"`);
        await queryRunner.query(`ALTER TABLE "messages" DROP CONSTRAINT "FK_2db9cf2b3ca111742793f6c37ce"`);
        await queryRunner.query(`ALTER TABLE "messages" DROP CONSTRAINT "FK_1a9a8327f718c21f827d6b12f42"`);
        await queryRunner.query(`ALTER TABLE "notifications" DROP CONSTRAINT "FK_9a8a82462cab47c73d25f49261f"`);
        await queryRunner.query(`ALTER TABLE "refresh_tokens" DROP CONSTRAINT "FK_3ddc983c5f7bcf132fd8732c3f4"`);
        await queryRunner.query(`ALTER TABLE "reports" DROP CONSTRAINT "FK_f7790853594bca5892d390e1daf"`);
        await queryRunner.query(`ALTER TABLE "reports" DROP CONSTRAINT "FK_9459b9bf907a3807ef7143d2ead"`);
        await queryRunner.query(`ALTER TABLE "reviews" DROP CONSTRAINT "FK_5159b6693f161a26dbe3585dc4f"`);
        await queryRunner.query(`ALTER TABLE "reviews" DROP CONSTRAINT "FK_c8f626e1e943aabb0f90fb8ee61"`);
        await queryRunner.query(`ALTER TABLE "reviews" DROP CONSTRAINT "FK_f9238c3e3739dc40322f577fc46"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP CONSTRAINT "FK_6188acb1c47a8e58b7058293642"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP CONSTRAINT "FK_5ebb212dcbcf18fa826ab9f75d3"`);
        await queryRunner.query(`ALTER TABLE "requests" DROP CONSTRAINT "FK_8509b73b6c84dc1f1be2785901f"`);
        await queryRunner.query(`ALTER TABLE "resources" DROP CONSTRAINT "FK_de3f7c16aa25ca0531df9b60e9c"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_audit_logs_created"`);
        await queryRunner.query(`DROP TABLE "audit_logs"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_group_announcements_group_created"`);
        await queryRunner.query(`DROP TABLE "group_announcements"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_group_members"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_group_members_user"`);
        await queryRunner.query(`DROP TABLE "group_members"`);
        await queryRunner.query(`DROP TYPE "public"."group_members_role_enum"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_community_groups_name_key"`);
        await queryRunner.query(`DROP TABLE "community_groups"`);
        await queryRunner.query(`DROP TABLE "disputes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_c4f1838323ae1dff5aa0014891"`);
        await queryRunner.query(`DROP TABLE "email_verifications"`);
        await queryRunner.query(`DROP TABLE "messages"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_notifications_user_created"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_notifications_user_unread"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_notifications_email_pending"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_notifications_dedupe"`);
        await queryRunner.query(`DROP TABLE "notifications"`);
        await queryRunner.query(`DROP TYPE "public"."notifications_email_status_enum"`);
        await queryRunner.query(`DROP TYPE "public"."notifications_type_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_d5e27da0cd39bc3bb2811fc8ba"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_a7838d2ba25be1342091b6695f"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_3ddc983c5f7bcf132fd8732c3f"`);
        await queryRunner.query(`DROP TABLE "refresh_tokens"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_reports_open_per_reporter_target"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_reports_queue"`);
        await queryRunner.query(`DROP TABLE "reports"`);
        await queryRunner.query(`DROP TYPE "public"."reports_status_enum"`);
        await queryRunner.query(`DROP TYPE "public"."reports_reason_enum"`);
        await queryRunner.query(`DROP TYPE "public"."reports_target_type_enum"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_reviews_request_reviewer"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_reviews_reviewee_created"`);
        await queryRunner.query(`DROP TABLE "reviews"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_requests_due_active"`);
        await queryRunner.query(`DROP INDEX "public"."UQ_requests_one_occupying_per_resource"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6188acb1c47a8e58b705829364"`);
        await queryRunner.query(`DROP TABLE "requests"`);
        await queryRunner.query(`DROP TYPE "public"."requests_status_enum"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_resources_discovery"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6d9de077c3d0e3dafe3f31207a"`);
        await queryRunner.query(`DROP TABLE "resources"`);
        await queryRunner.query(`DROP TYPE "public"."resources_availability_enum"`);
        await queryRunner.query(`DROP TYPE "public"."resources_resource_type_enum"`);
        await queryRunner.query(`DROP TYPE "public"."resources_category_enum"`);
        await queryRunner.query(`DROP TABLE "users"`);
        await queryRunner.query(`DROP TYPE "public"."users_verification_status_enum"`);
        await queryRunner.query(`DROP TYPE "public"."users_role_enum"`);
    }

}
