import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reports filter resolved tickets by "resolvedAt", and every booking load joins its participants by
 * "zoomBookingId"; neither column had an index. IF NOT EXISTS keeps re-runs and manual hotfixes safe.
 */
export class AddResolvedAtAndZoomParticipantIndexes1794960000000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_tickets_resolvedAt" ON "tickets" ("resolvedAt") WHERE "resolvedAt" IS NOT NULL`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_zoom_participants_zoomBookingId" ON "zoom_participants" ("zoomBookingId")`);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX IF EXISTS "IDX_zoom_participants_zoomBookingId"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "IDX_tickets_resolvedAt"`);
    }
}
