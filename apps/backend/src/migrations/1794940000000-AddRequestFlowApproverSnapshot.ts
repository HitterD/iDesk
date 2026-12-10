import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Name + job title of the two signers picked on the e-form (registered user or typed by hand).
 * Nullable: tickets filed before this change have no snapshot and print dotted placeholders.
 */
export class AddRequestFlowApproverSnapshot1794940000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "request_flows"
            ADD COLUMN IF NOT EXISTS "managerName" varchar(120),
            ADD COLUMN IF NOT EXISTS "managerJobTitle" varchar(120),
            ADD COLUMN IF NOT EXISTS "gmName" varchar(120),
            ADD COLUMN IF NOT EXISTS "gmJobTitle" varchar(120)`);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "request_flows"
            DROP COLUMN IF EXISTS "managerName", DROP COLUMN IF EXISTS "managerJobTitle",
            DROP COLUMN IF EXISTS "gmName", DROP COLUMN IF EXISTS "gmJobTitle"`);
    }
}
