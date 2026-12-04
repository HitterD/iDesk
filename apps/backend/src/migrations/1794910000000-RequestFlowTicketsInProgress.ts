import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Request-flow tickets now stay IN_PROGRESS for the whole flow (no more WAITING_VENDOR hold). Moves the ones still
 * waiting, drops their pending vendor-visit reminders and clears the vendor-wait columns. Safe to re-run: only rows
 * still WAITING_VENDOR are touched, and a second run finds none.
 */
export class RequestFlowTicketsInProgress1794910000000 implements MigrationInterface {
    name = 'RequestFlowTicketsInProgress1794910000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DELETE FROM "ticket_reminders" r
            USING "tickets" t
            WHERE r.id = t."vendorVisitReminderId"
              AND r."isSent" = false
              AND t.status = 'WAITING_VENDOR'
              AND EXISTS (SELECT 1 FROM "request_flows" rf WHERE rf."ticketId" = t.id)
        `);
        await queryRunner.query(`
            UPDATE "tickets"
            SET status = 'IN_PROGRESS',
                "lastPausedAt" = NULL,
                "waitingVendorAt" = NULL,
                "vendorVisitAt" = NULL,
                "vendorVisitReminderId" = NULL,
                "vendorNote" = NULL
            WHERE status = 'WAITING_VENDOR'
              AND EXISTS (SELECT 1 FROM "request_flows" rf WHERE rf."ticketId" = "tickets".id)
        `);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // Intentional no-op: which tickets were held cannot be told apart afterwards, and IN_PROGRESS is valid for all.
    }
}
