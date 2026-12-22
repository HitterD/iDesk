import { EntityManager } from 'typeorm';
import { SystemSettings } from '../settings/entities/system-settings.entity';
import { TicketStatus } from './entities/ticket.entity';
import { isSlaTicketSql } from './utils/non-sla-ticket.util';

/** `system_settings` key holding when the first-response check first ran on this database (`{ since: ISO string }`). */
export const SLA_FIRST_RESPONSE_LIVE_KEY = 'sla.first_response_live_since';

/**
 * Returns when the first-response check went live, recording it on the first start of a version that has it.
 *
 * The check used to fail on every run, so a backlog of unmarked breaches exists. Breaches from before this
 * moment are marked without notifying anyone. The row is written once (unique key, ON CONFLICT DO NOTHING), so
 * restarts and parallel instances share the same moment and nothing has to be edited by hand.
 */
export async function ensureFirstResponseLiveSince(manager: EntityManager): Promise<Date> {
    return manager.transaction(async (tx) => {
        const settings = tx.getRepository(SystemSettings);
        const inserted = await settings.createQueryBuilder().insert()
            .values({
                key: SLA_FIRST_RESPONSE_LIVE_KEY,
                value: { since: new Date().toISOString() } as any, // jsonb column typed `any`
                category: 'sla',
                description: 'First-response SLA breaches before this moment are marked without notifications',
            })
            .orIgnore().returning('id').execute();
        if (inserted.raw.length > 0) await markPausedBacklog(tx);
        const { value } = await settings.findOneByOrFail({ key: SLA_FIRST_RESPONSE_LIVE_KEY });
        const since = new Date(value?.since);
        if (Number.isNaN(since.getTime())) throw new Error(`Invalid ${SLA_FIRST_RESPONSE_LIVE_KEY}: ${JSON.stringify(value)}`);
        return since;
    });
}

/**
 * A ticket waiting for a vendor with no response time left breached before the pause, but resuming moves its
 * target to "now". Mark it here, or it would look like a new breach on resume.
 */
async function markPausedBacklog(tx: EntityManager): Promise<void> {
    await tx.query(
        `UPDATE "tickets" SET "isFirstResponseBreached" = true
         WHERE "status" = $1 AND "firstResponseAt" IS NULL AND "firstResponseTarget" IS NOT NULL
           AND "firstResponseRemainingMinutes" <= 0 AND "isFirstResponseBreached" = false
           AND ${isSlaTicketSql('"tickets"')}`,
        [TicketStatus.WAITING_VENDOR],
    );
}
