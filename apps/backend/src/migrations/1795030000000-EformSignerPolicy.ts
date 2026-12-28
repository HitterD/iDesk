import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who has to sign an e-form follows the requester's level: the admin's choice per account, and the rule that applied
 * when a request was filed (null = filed before this rule, so nothing changes for it). Only columns are added, and the
 * previous app version keeps writing both tables.
 */
export class EformSignerPolicy1795030000000 implements MigrationInterface {
    name = 'EformSignerPolicy1795030000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "eformSignerMode" varchar(16) NOT NULL DEFAULT 'AUTO'`);
        await queryRunner.query(`ALTER TABLE "request_flows" ADD COLUMN IF NOT EXISTS "signerPolicy" varchar(16)`);
    }

    public async down(): Promise<void> {
        // Nothing to undo: the previous version ignores both columns, and dropping them would lose the admin's choices.
    }
}
