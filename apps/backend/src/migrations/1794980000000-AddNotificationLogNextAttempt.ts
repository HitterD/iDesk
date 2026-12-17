import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Notification deliveries that fail are retried on a schedule (notification-delivery-queue.service.ts).
 * "nextAttemptAt" is when a row is due next; the index serves the queue's "what is due now" query.
 * The table was first made by schema sync, so both steps are skipped where it does not exist yet.
 */
export class AddNotificationLogNextAttempt1794980000000 implements MigrationInterface {
    name = 'AddNotificationLogNextAttempt1794980000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$
            BEGIN
                IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'notification_logs') THEN
                    ALTER TABLE "notification_logs" ADD COLUMN IF NOT EXISTS "nextAttemptAt" timestamp NULL;
                    CREATE INDEX IF NOT EXISTS "idx_notification_logs_status_next_attempt"
                        ON "notification_logs" ("status", "nextAttemptAt");
                END IF;
            END $$;
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "idx_notification_logs_status_next_attempt"`);
        await queryRunner.query(`
            DO $$
            BEGIN
                IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'notification_logs') THEN
                    ALTER TABLE "notification_logs" DROP COLUMN IF EXISTS "nextAttemptAt";
                END IF;
            END $$;
        `);
    }
}
