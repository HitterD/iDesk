/**
 * One-off: cancel Hardware / E-Form requests that are still running although their ticket is CLOSED/CANCELLED.
 * No notification, no email, ticket status untouched. Default is --dry-run (READ ONLY transaction, always rolled back).
 *
 *   npx ts-node scripts/cancel-stuck-requests.ts                 # dry-run, prints the list
 *   npx ts-node scripts/cancel-stuck-requests.ts --out=list      # also writes list.csv and list.md
 *   npx ts-node scripts/cancel-stuck-requests.ts --apply         # one transaction, idempotent
 *
 * Connection: DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE (see .env.example).
 */
import 'dotenv/config';
import { writeFileSync } from 'fs';
import { DataSource, EntityManager } from 'typeorm';
import {
    FINAL_TICKET_STATUSES, RECONCILE_REASON, RUNNING_EFORM_STATUSES, RUNNING_HARDWARE_STATUSES,
    StuckCandidate, selectStuck, toCsv, toMarkdown,
} from '../src/modules/request-flow/maintenance/stuck-request-selection';

const lockClause = (apply: boolean): string => (apply ? 'FOR UPDATE OF r' : '');

async function findStuck(m: EntityManager, apply: boolean): Promise<StuckCandidate[]> {
    const hw = await m.query(
        `SELECT f."id" AS "flowId", r."id" AS "requestId", t."ticketNumber", r."status" AS "requestStatus", t."status"::text AS "ticketStatus",
                r."createdAt", COALESCE(u."fullName", '-') AS requester
           FROM "request_flows" f
           JOIN "tickets" t ON t."id" = f."ticketId"
           JOIN "hardware_requests" r ON r."id" = f."hardwareRequestId"
           LEFT JOIN "users" u ON u."id" = r."requesterId"
          WHERE r."status"::text = ANY($1) AND t."status"::text = ANY($2) ${lockClause(apply)}`,
        [RUNNING_HARDWARE_STATUSES, FINAL_TICKET_STATUSES],
    );
    const ef = await m.query(
        `SELECT f."id" AS "flowId", r."id" AS "requestId", t."ticketNumber", r."status"::text AS "requestStatus", t."status"::text AS "ticketStatus",
                r."createdAt", COALESCE(u."fullName", '-') AS requester
           FROM "request_flows" f
           JOIN "tickets" t ON t."id" = f."ticketId"
           JOIN "eform_requests" r ON r."id" = f."eformRequestId"
           LEFT JOIN "users" u ON u."id" = r."requesterId"
          WHERE r."status"::text = ANY($1) AND t."status"::text = ANY($2) ${lockClause(apply)}`,
        [RUNNING_EFORM_STATUSES, FINAL_TICKET_STATUSES],
    );
    const rows: StuckCandidate[] = [
        ...hw.map((r: any) => ({ ...r, kind: 'HARDWARE' as const, requestStatus: String(r.requestStatus), createdAt: new Date(r.createdAt) })),
        ...ef.map((r: any) => ({ ...r, kind: 'EFORM' as const, createdAt: new Date(r.createdAt) })),
    ];
    return selectStuck(rows);
}

/** Same writes as a normal cancel, minus the ticket change and every notification. */
async function cancelOne(m: EntityManager, c: StuckCandidate): Promise<void> {
    if (c.kind === 'HARDWARE') {
        await m.query(`UPDATE "hardware_requests" SET "status" = 'CANCELLED', "updatedAt" = now() WHERE "id" = $1`, [c.requestId]);
        await m.query(
            `UPDATE "installation_schedules" SET "status" = 'CANCELLED' WHERE "requestId" = $1 AND "status"::text IN ('PROPOSED', 'PROPOSED_AWAITING_USER', 'CONFIRMED', 'RESCHEDULE_REQUESTED')`,
            [c.requestId],
        );
        await m.query(
            `INSERT INTO "hardware_request_activities" ("requestId", "actorId", "action", "fromStatus", "toStatus", "metadata")
             VALUES ($1, NULL, 'CANCELLED', $2, 'CANCELLED', $3::jsonb)`,
            [c.requestId, c.requestStatus, JSON.stringify({ reason: RECONCILE_REASON, reconciliation: true })],
        );
    } else {
        await m.query(
            `UPDATE "eform_requests" SET "status" = 'CANCELLED', "currentApproverId" = NULL, "rejectionReason" = $2, "resolvedAt" = now(), "updatedAt" = now() WHERE "id" = $1`,
            [c.requestId, RECONCILE_REASON],
        );
        await m.query(
            `UPDATE "eform_approvals" SET "action" = 'REJECTED', "actionAt" = now(), "notes" = $2 WHERE "eformRequestId" = $1 AND "action" = 'PENDING'`,
            [c.requestId, RECONCILE_REASON],
        );
    }
    // The final document locks, as on a normal cancel.
    await m.query(
        `INSERT INTO "request_document_revisions" ("flowId", "version", "kind", "label")
         SELECT f."id", f."documentVersion" + 1, 'FIN', $2
           FROM "request_flows" f WHERE f."id" = $1`,
        [c.flowId, 'Dibatalkan otomatis (rekonsiliasi) · terkunci'],
    );
    await m.query(`UPDATE "request_flows" SET "documentVersion" = "documentVersion" + 1, "updatedAt" = now() WHERE "id" = $1`, [c.flowId]);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const apply = args.includes('--apply');
    const out = args.find((a) => a.startsWith('--out='))?.slice(6);
    const ds = new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT || '5432', 10),
        username: process.env.DB_USERNAME || 'postgres',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE || 'idesk_db',
    });
    await ds.initialize();
    const qr = ds.createQueryRunner();
    await qr.connect();
    try {
        await qr.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
        const rows = await findStuck(qr.manager, apply);
        console.log(`${apply ? 'APPLY' : 'DRY-RUN'}: ${rows.length} request macet (${rows.filter((r) => r.kind === 'HARDWARE').length} Hardware, ${rows.filter((r) => r.kind === 'EFORM').length} E-Form)`);
        console.log(toMarkdown(rows));
        if (out) {
            writeFileSync(`${out}.csv`, toCsv(rows), 'utf8');
            writeFileSync(`${out}.md`, toMarkdown(rows), 'utf8');
        }
        if (apply) {
            for (const c of rows) await cancelOne(qr.manager, c);
            await qr.query('COMMIT');
            console.log(`Selesai: ${rows.length} request dibatalkan.`);
        } else {
            await qr.query('ROLLBACK');
            console.log('Dry-run: tidak ada yang diubah (ROLLBACK). Jalankan dengan --apply setelah daftar disetujui.');
        }
    } catch (e) {
        await qr.query('ROLLBACK').catch(() => undefined);
        throw e;
    } finally {
        await qr.release();
        await ds.destroy();
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
