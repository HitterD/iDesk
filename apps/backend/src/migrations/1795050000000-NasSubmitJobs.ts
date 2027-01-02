import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Effects still to run after a Synology NAS draft is submitted (`NasSubmitJob`), stored in the submit's transaction.
 * A new table only: no existing table changes and nothing is backfilled.
 */
export class NasSubmitJobs1795050000000 implements MigrationInterface {
    name = 'NasSubmitJobs1795050000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE IF NOT EXISTS "nas_submit_jobs" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
                "ticketId" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
                "effects" jsonb NOT NULL,
                "attempts" integer NOT NULL DEFAULT 0,
                "nextAttemptAt" timestamptz NOT NULL DEFAULT now(),
                "lastError" text,
                "completedAt" timestamptz,
                "createdAt" timestamptz NOT NULL DEFAULT now()
            )`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_nas_submit_jobs_due" ON "nas_submit_jobs" ("nextAttemptAt") WHERE "completedAt" IS NULL`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_nas_submit_jobs_ticketId" ON "nas_submit_jobs" ("ticketId")`);
    }

    public async down(): Promise<void> {
        // Safe rollback: the previous app version does not know this table; dropping it would lose effects not run yet.
    }
}
