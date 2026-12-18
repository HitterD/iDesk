import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Records when, by whom and why an account was switched off (users/account-status.ts), so an HRIS
 * deactivation can be told from a manual one and undone by the HRIS sync.
 *
 * Accounts already inactive get ADMIN where their latest status audit entry says an admin switched
 * them off; the rest stay without a reason and show up in the admin's HRIS account check.
 */
export class AddUserDeactivationRecord1794990000000 implements MigrationInterface {
    name = 'AddUserDeactivationRecord1794990000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deactivatedAt" timestamp NULL`);
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deactivatedBy" varchar NULL`);
        await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deactivationReason" varchar(32) NULL`);
        await queryRunner.query(`
            DO $$
            BEGIN
                IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'audit_logs') THEN
                    UPDATE "users" AS u
                    SET "deactivationReason" = 'ADMIN',
                        "deactivatedAt" = latest."createdAt",
                        "deactivatedBy" = NULLIF(latest."userId"::text, 'system')
                    FROM (
                        SELECT DISTINCT ON (a."entityId") a."entityId", a."createdAt", a."userId", a."newValue"
                        FROM "audit_logs" a
                        WHERE a."action" = 'USER_STATUS_TOGGLE' AND a."entityType" = 'user'
                        ORDER BY a."entityId", a."createdAt" DESC
                    ) AS latest
                    WHERE u."isActive" = false
                      AND u."deactivationReason" IS NULL
                      AND latest."entityId" = u.id::text
                      AND (latest."newValue"->>'isActive') = 'false';
                END IF;
            END $$;
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "deactivationReason"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "deactivatedBy"`);
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "deactivatedAt"`);
    }
}
