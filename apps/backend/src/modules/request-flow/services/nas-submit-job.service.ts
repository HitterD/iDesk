import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { EFormStatus } from '../../eform-request/entities/eform-request.entity';
import { DEFERRED_ROUTING_STEPS, TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { NasSubmitJob, type NasSubmitEffect } from '../entities/nas-submit-job.entity';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';

/** Run in this order: the team notice depends on whether auto-assign found someone. */
const EFFECT_ORDER: readonly NasSubmitEffect[] = [...DEFERRED_ROUTING_STEPS, 'tellPic'];
const BATCH_SIZE = 20;
/** A server that dies leaves its job to the others after this long. */
const LEASE_SECONDS = 300;
/** Wait after the nth failure; the last one repeats, a job is never given up. */
const RETRY_SECONDS = [60, 300, 1800, 3600];
const MAX_ERROR_LENGTH = 500;

/**
 * The effects after a Synology NAS draft is submitted (events and webhooks, auto-assign, team or PIC notice). The job
 * is stored in the submit's transaction, run right after it, and picked up by the cron when that run did not finish.
 * Rows are claimed with FOR UPDATE SKIP LOCKED and a lease, like `NotificationDeliveryQueueService`.
 */
@Injectable()
export class NasSubmitJobService {
    private readonly logger = new Logger(NasSubmitJobService.name);
    private recovering = false;

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly tickets: TicketCreateService,
        private readonly notifier: RequestFlowNotifier,
    ) {}

    /** `ctx` as it was before the submit. Returns the job to `run` after the commit. */
    async enqueueWith(manager: EntityManager, ctx: FlowContext): Promise<string> {
        // Changed and submitted again before the first routing finished: that routing still says it all.
        const open = await manager.findOne(NasSubmitJob, { where: { ticketId: ctx.ticket.id, completedAt: IsNull() }, select: ['id'] });
        if (open) return open.id;
        // Submitted before: the ticket was routed then, ICT only hears that it is back.
        const needed: NasSubmitEffect[] = ctx.eform!.submittedAt
            ? ['tellPic']
            : [...DEFERRED_ROUTING_STEPS, ...(ctx.ticket.assignedToId ? ['tellPic' as const] : [])];
        const job = await manager.save(NasSubmitJob, manager.create(NasSubmitJob, {
            ticketId: ctx.ticket.id, effects: Object.fromEntries(needed.map((effect) => [effect, null])),
        }));
        return job.id;
    }

    /** Runs one job now; never throws, whatever is left is done by `recover`. */
    async run(jobId: string): Promise<void> {
        try {
            for (const job of await this.claim(1, jobId)) await this.process(job);
        } catch (err) {
            this.logger.error(`NAS submit job ${jobId} could not be run: ${(err as Error).message}`);
        }
    }

    @Cron(CronExpression.EVERY_MINUTE, { name: 'nas-submit-recovery' })
    async recover(): Promise<void> {
        if (this.recovering) return;
        this.recovering = true;
        try {
            for (const job of await this.claim(BATCH_SIZE)) await this.process(job);
        } catch (err) {
            this.logger.error(`NAS submit recovery failed: ${(err as Error).message}`);
        } finally {
            this.recovering = false;
        }
    }

    private async claim(limit: number, jobId: string | null = null): Promise<NasSubmitJob[]> {
        const result = await this.dataSource.query(
            `UPDATE nas_submit_jobs j SET "attempts" = j."attempts" + 1, "nextAttemptAt" = now() + make_interval(secs => $2)
               FROM (SELECT id FROM nas_submit_jobs
                      WHERE "completedAt" IS NULL AND "nextAttemptAt" <= now() AND ($3::uuid IS NULL OR id = $3::uuid)
                      ORDER BY "createdAt" LIMIT $1 FOR UPDATE SKIP LOCKED) due
              WHERE j.id = due.id
             RETURNING j.id, j."ticketId", j.effects, j.attempts`,
            [limit, LEASE_SECONDS, jobId],
        );
        return rowsOf<NasSubmitJob>(result);
    }

    private async process(job: NasSubmitJob): Promise<void> {
        try {
            const ctx = await this.reader.load(job.ticketId);
            const status = ctx.eform?.status;
            // Back with the requester for a new signature: routing waits until they submit.
            if (status === EFormStatus.DRAFT) return;
            // Withdrawn or refused meanwhile: nobody needs to hear of a new request any more.
            const isOver = status === EFormStatus.CANCELLED || status === EFormStatus.REJECTED;
            for (const effect of isOver ? [] : EFFECT_ORDER) {
                if (job.effects[effect] !== null) continue;
                if (!(await this.stillMine(job))) return;
                await this.perform(effect, job.ticketId, ctx);
                await this.update(job, `effects = jsonb_set(effects, ARRAY[$3::text], to_jsonb(now()))`, [effect]);
            }
            await this.update(job, `"completedAt" = now(), "lastError" = NULL`);
        } catch (err) {
            const message = (err as Error).message;
            this.logger.error(`NAS submit job ${job.id} (ticket ${job.ticketId}) stopped at attempt ${job.attempts}: ${message}`);
            const wait = RETRY_SECONDS[Math.min(job.attempts, RETRY_SECONDS.length) - 1];
            await this.update(job, `"nextAttemptAt" = now() + make_interval(secs => $3), "lastError" = $4`, [wait, message.slice(0, MAX_ERROR_LENGTH)]);
        }
    }

    private async perform(effect: NasSubmitEffect, ticketId: string, ctx: FlowContext): Promise<void> {
        if (effect === 'tellPic') await this.notifier.tellIctOnNasSubmitted(ctx, ctx.requesterId);
        else await this.tickets.runDeferred(effect, ticketId);
    }

    /** Renews the lease; false when another server took the job over because this one was too slow. */
    private stillMine(job: NasSubmitJob): Promise<boolean> {
        return this.update(job, `"nextAttemptAt" = now() + make_interval(secs => $3)`, [LEASE_SECONDS]);
    }

    private async update(job: NasSubmitJob, set: string, params: unknown[] = []): Promise<boolean> {
        const result = await this.dataSource.query(
            `UPDATE nas_submit_jobs SET ${set} WHERE id = $1 AND attempts = $2 RETURNING id`, [job.id, job.attempts, ...params],
        );
        return rowsOf(result).length > 0;
    }
}

/** node-postgres returns [rows, count] for UPDATE ... RETURNING through TypeORM. */
function rowsOf<T>(result: unknown): T[] {
    const list = result as unknown[];
    return (Array.isArray(list?.[0]) ? list[0] : list) as T[];
}
