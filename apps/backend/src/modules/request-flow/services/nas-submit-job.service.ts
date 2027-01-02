import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { EFormStatus } from '../../eform-request/entities/eform-request.entity';
import type { EffectReceipts } from '../../ticketing/events/effect-receipts';
import { DEFERRED_ROUTING_STEPS, TicketCreateService } from '../../ticketing/services/ticket-create.service';
import { NasSubmitJob, type NasSubmitEffect } from '../entities/nas-submit-job.entity';
import { RequestFlowNotifier } from './request-flow-notifier';
import { RequestFlowReader, type FlowContext } from './request-flow-reader';

/** Run in this order: the team notice depends on whether auto-assign found someone. */
const EFFECT_ORDER: readonly NasSubmitEffect[] = [...DEFERRED_ROUTING_STEPS, 'tellPic'];
const BATCH_SIZE = 20;
/** A server that dies leaves its job to the others after this long. */
const LEASE_SECONDS = 300;
/** Wait after the nth failure; the last one repeats. */
const RETRY_SECONDS = [60, 300, 1800, 3600];
/** About nine and a half hours with the waits above; after that the job stays stored but is no longer tried. */
const MAX_ATTEMPTS = 12;
const GIVEN_UP = 'GIVEN_UP';
const MAX_ERROR_LENGTH = 500;
const MARK = `effects = jsonb_set(effects, ARRAY[$3::text], to_jsonb(now()))`;

/**
 * The effects after a Synology NAS draft is submitted (events and webhooks, auto-assign, team or PIC notice). The job
 * is stored in the submit's transaction, run right after it, and picked up by the cron when that run did not finish.
 * Rows are claimed with FOR UPDATE SKIP LOCKED and a lease, like `NotificationDeliveryQueueService`; the lease is
 * renewed for as long as the job runs.
 *
 * A job that used up its attempts keeps `completedAt` null and `lastError` starting with GIVEN_UP. To run it again:
 * `UPDATE nas_submit_jobs SET attempts = 0, "nextAttemptAt" = now(), "lastError" = NULL WHERE id = '…'`.
 */
@Injectable()
export class NasSubmitJobService {
    private readonly logger = new Logger(NasSubmitJobService.name);
    private recovering = false;
    /** A test shortens it. */
    leaseSeconds = LEASE_SECONDS;

    constructor(
        private readonly dataSource: DataSource,
        private readonly reader: RequestFlowReader,
        private readonly tickets: TicketCreateService,
        private readonly notifier: RequestFlowNotifier,
    ) {}

    /** `ctx` as it was before the submit. Returns the job to `run` after the commit. */
    async enqueueWith(manager: EntityManager, ctx: FlowContext): Promise<string> {
        // Changed and submitted again before the first routing finished: that routing still says it all.
        const open = await manager.findOne(NasSubmitJob, { where: { ticketId: ctx.ticket.id, completedAt: IsNull() }, select: ['id', 'attempts'] });
        if (open) {
            if (open.attempts >= MAX_ATTEMPTS) await manager.update(NasSubmitJob, { id: open.id }, { attempts: 0, nextAttemptAt: new Date(), lastError: null });
            return open.id;
        }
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
            const job = await this.claim(jobId);
            if (job) await this.process(job);
        } catch (err) {
            this.logger.error(`NAS submit job ${jobId} could not be run: ${(err as Error).message}`);
        }
    }

    @Cron(CronExpression.EVERY_MINUTE, { name: 'nas-submit-recovery' })
    async recover(): Promise<void> {
        if (this.recovering) return;
        this.recovering = true;
        try {
            // One at a time: a job waiting for its turn here would use up its lease.
            for (let i = 0; i < BATCH_SIZE; i += 1) {
                const job = await this.claim();
                if (!job) break;
                await this.process(job);
            }
            await this.reportGivenUp();
        } catch (err) {
            this.logger.error(`NAS submit recovery failed: ${(err as Error).message}`);
        } finally {
            this.recovering = false;
        }
    }

    /** Jobs without an attempt left that could not say so themselves, because their process died during the last one. */
    private async reportGivenUp(): Promise<void> {
        const rows = rowsOf<{ id: string; ticketId: string }>(await this.dataSource.query(
            `UPDATE nas_submit_jobs SET "lastError" = $2 || ': ' || COALESCE("lastError", 'the process ended during the last attempt')
              WHERE "completedAt" IS NULL AND attempts >= $1 AND "nextAttemptAt" <= now() AND COALESCE("lastError", '') NOT LIKE $2 || '%'
             RETURNING id, "ticketId"`, [MAX_ATTEMPTS, GIVEN_UP],
        ));
        for (const row of rows) this.logger.error(`NAS submit job ${row.id} (ticket ${row.ticketId}) is given up after ${MAX_ATTEMPTS} attempts`);
    }

    private async claim(jobId: string | null = null): Promise<NasSubmitJob | undefined> {
        const result = await this.dataSource.query(
            `UPDATE nas_submit_jobs j SET "attempts" = j."attempts" + 1, "nextAttemptAt" = now() + make_interval(secs => $1)
               FROM (SELECT q.id FROM nas_submit_jobs q
                      WHERE q."completedAt" IS NULL AND q."nextAttemptAt" <= now() AND q.attempts < $2 AND ($3::uuid IS NULL OR q.id = $3::uuid)
                        -- Back with the requester for a new signature: routing waits until they submit, which costs no attempt.
                        AND NOT EXISTS (SELECT 1 FROM request_flows f JOIN eform_requests e ON e.id = f."eformRequestId"
                                         WHERE f."ticketId" = q."ticketId" AND e.status::text = 'DRAFT')
                      ORDER BY q."createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED) due
              WHERE j.id = due.id
             RETURNING j.id, j."ticketId", j.effects, j.attempts`,
            [this.leaseSeconds, MAX_ATTEMPTS, jobId],
        );
        return rowsOf<NasSubmitJob>(result)[0];
    }

    private async process(job: NasSubmitJob): Promise<void> {
        const receipts = new JobReceipts(this.dataSource, job, this.leaseSeconds);
        try {
            const ctx = await this.reader.load(job.ticketId);
            const status = ctx.eform?.status;
            if (status === EFormStatus.DRAFT) return;
            // Withdrawn or refused meanwhile: nobody needs to hear of a new request any more.
            const isOver = status === EFormStatus.CANCELLED || status === EFormStatus.REJECTED;
            for (const effect of isOver ? [] : EFFECT_ORDER) {
                if (job.effects[effect] !== null) continue;
                // Whether the team is told depends on the PIC; every other effect goes on when one before it failed.
                if (effect === 'routed' && job.effects.assign === null) continue;
                if (!(await receipts.renew())) return;
                if (await receipts.collect(() => this.perform(effect, job.ticketId, ctx, receipts))) await receipts.mark(effect);
            }
            if (receipts.lost) return;
            if (receipts.failures.length > 0) throw new Error(receipts.failures.join('; '));
            await receipts.update(`"completedAt" = now(), "lastError" = NULL`);
        } catch (err) {
            await this.postpone(job, receipts, (err as Error).message);
        } finally {
            receipts.release();
        }
    }

    private async postpone(job: NasSubmitJob, receipts: JobReceipts, message: string): Promise<void> {
        const isLast = job.attempts >= MAX_ATTEMPTS;
        this.logger.error(`NAS submit job ${job.id} (ticket ${job.ticketId}) ${isLast ? 'is given up' : 'stopped'} at attempt ${job.attempts} of ${MAX_ATTEMPTS}: ${message}`);
        const wait = isLast ? 0 : RETRY_SECONDS[Math.min(job.attempts, RETRY_SECONDS.length) - 1];
        await receipts.update(`"nextAttemptAt" = now() + make_interval(secs => $3), "lastError" = $4`, [wait, `${isLast ? `${GIVEN_UP}: ` : ''}${message}`.slice(0, MAX_ERROR_LENGTH)]);
    }

    private async perform(effect: NasSubmitEffect, ticketId: string, ctx: FlowContext, receipts: EffectReceipts): Promise<void> {
        if (effect === 'tellPic') await this.notifier.tellIctOnNasSubmitted(ctx, ctx.requesterId, receipts);
        else await this.tickets.runDeferred(effect, ticketId, receipts);
    }
}

/**
 * The receipts of one claimed job, kept in `effects`, and its lease. Every write carries the attempt this server
 * claimed, so one that lost the job (it was stopped for longer than the lease) can neither write nor start anything.
 */
class JobReceipts implements EffectReceipts {
    readonly failures: string[] = [];
    lost = false;
    private readonly heartbeat: NodeJS.Timeout;

    constructor(private readonly dataSource: DataSource, private readonly job: NasSubmitJob, private readonly leaseSeconds: number) {
        // Three chances per lease; one failed renewal (database briefly away) loses nothing.
        this.heartbeat = setInterval(() => { void this.renew().catch(() => undefined); }, (leaseSeconds * 1000) / 3);
        this.heartbeat.unref();
    }

    release(): void {
        clearInterval(this.heartbeat);
    }

    /** Listeners of one event run side by side, so each answers for its own work only. */
    async once(key: string, work: () => Promise<unknown>): Promise<boolean> {
        if (this.job.effects[key]) return true;
        try {
            if (!(await this.renew())) return false;
            await work();
            await this.mark(key);
            return true;
        } catch (err) {
            this.note(err);
            return false;
        }
    }

    async commitOnce(key: string, work: (manager: EntityManager) => Promise<boolean>): Promise<boolean> {
        const done = await this.dataSource.transaction(async (manager) => {
            if (!(await work(manager))) return false;
            if (!(await this.update(MARK, [key], manager))) throw new Error('The job was taken over by another server');
            return true;
        });
        if (done) this.job.effects[key] = new Date().toISOString();
        return done;
    }

    find(prefix: string): string | undefined {
        return Object.keys(this.job.effects).find((key) => key.startsWith(prefix) && this.job.effects[key])?.slice(prefix.length);
    }

    /** Runs one whole effect; true when neither it nor a part of it failed (and the job is still this server's). */
    async collect(work: () => Promise<void>): Promise<boolean> {
        const before = this.failures.length;
        try {
            await work();
        } catch (err) {
            this.note(err);
        }
        return !this.lost && this.failures.length === before;
    }

    private note(err: unknown): void {
        this.failures.push((err as Error)?.message ?? String(err));
    }

    async mark(key: string): Promise<void> {
        // Kept here first: when only this write fails, the rest of this attempt does not repeat the work.
        this.job.effects[key] = new Date().toISOString();
        await this.update(MARK, [key]);
    }

    /** Renews the lease; false when another server has the job. */
    async renew(): Promise<boolean> {
        if (!this.lost) this.lost = !(await this.update(`"nextAttemptAt" = now() + make_interval(secs => $3)`, [this.leaseSeconds]));
        return !this.lost;
    }

    async update(set: string, params: unknown[] = [], manager: Pick<EntityManager, 'query'> = this.dataSource): Promise<boolean> {
        const result = await manager.query(
            `UPDATE nas_submit_jobs SET ${set} WHERE id = $1 AND attempts = $2 AND "completedAt" IS NULL RETURNING id`, [this.job.id, this.job.attempts, ...params],
        );
        return rowsOf(result).length > 0;
    }
}

/** node-postgres returns [rows, count] for UPDATE ... RETURNING through TypeORM. */
function rowsOf<T>(result: unknown): T[] {
    const list = result as unknown[];
    return (Array.isArray(list?.[0]) ? list[0] : list) as T[];
}
