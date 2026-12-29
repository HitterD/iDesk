import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Raw, Repository } from 'typeorm';
import { MailDelivery, MailDispatchService, MailOutcome } from '../../../shared/mail/mail-dispatch.service';
import { ExecutionStatus, ScheduledReportExecution } from '../entities/scheduled-report-execution.entity';

/** Queue job ids of scheduled report mails start with this. */
export const REPORT_JOB_PREFIX = 'report-';

/** How long an outcome is remembered for a run that was still being written when it arrived. */
const EARLY_OUTCOME_MS = 5 * 60_000;

/** History text for a recipient whose mail has not gone out. */
export function notDeliveredReason({ pending, error }: MailDelivery): string {
  if (!pending) return `send_failed: ${error}`;
  return `queued: masih dalam proses, belum terkirim${error ? ` (percobaan pertama gagal: ${error})` : ''}`;
}

/**
 * A mail still on its way has not failed: the run is PARTIAL, and `pendingCount` makes the page say
 * "Dalam proses". Without one, PARTIAL reads "Sebagian terkirim" and needs a delivery.
 */
export function runStatus(emailsSent: number, pendingCount: number, recipientsCount: number): ExecutionStatus {
  if (emailsSent === 0 && pendingCount === 0 && recipientsCount > 0) return ExecutionStatus.FAILED;
  return emailsSent < recipientsCount ? ExecutionStatus.PARTIAL : ExecutionStatus.SUCCESS;
}

/** The run once the waiting mail `jobId` has ended. `metadata.pendingJobs` maps job id to recipient. */
export function settledRun(run: ScheduledReportExecution, jobId: string, outcome: MailOutcome): ScheduledReportExecution {
  const { [jobId]: userId, ...pendingJobs } = run.metadata!.pendingJobs as Record<string, string>;
  const pendingCount = Number(run.metadata!.pendingCount) - 1;
  const emailsSent = run.emailsSent + (outcome.delivered ? 1 : 0);
  const notes: Array<{ userId: string; reason: string }> = run.errorMessage ? JSON.parse(run.errorMessage).skipped : [];
  const skipped = notes.filter((note) => note.userId !== userId);
  if (!outcome.delivered) skipped.push({ userId, reason: notDeliveredReason(outcome) });
  return {
    ...run,
    emailsSent,
    status: runStatus(emailsSent, pendingCount, run.recipientsCount),
    errorMessage: skipped.length ? JSON.stringify({ skipped }) : null,
    metadata: { ...run.metadata, pendingCount, pendingJobs },
  };
}

/**
 * Turns "Dalam proses" history rows into how the mail really ended, when the queue finishes it after
 * the run was written. Every row waiting for that mail is updated, so a second click's row too.
 */
@Injectable()
export class ScheduledRunSettlementService {
  private readonly logger = new Logger(ScheduledRunSettlementService.name);
  private readonly recent = new Map<string, MailOutcome & { at: number }>();
  /** Updates run one at a time: two recipients of one run can finish together. */
  private turn: Promise<void> = Promise.resolve();

  constructor(
    @InjectRepository(ScheduledReportExecution)
    private readonly executionRepo: Repository<ScheduledReportExecution>,
    mailDispatch: MailDispatchService,
  ) {
    mailDispatch.onSettled((jobId, outcome) => {
      if (!jobId.startsWith(REPORT_JOB_PREFIX)) return;
      this.remember(jobId, outcome);
      void this.inTurn(() => this.settleRows(jobId, outcome));
    });
  }

  /** For a run just saved: a mail handed over at `since` may have ended before its row existed. */
  catchUp(run: ScheduledReportExecution, since: number): Promise<void> {
    return this.inTurn(async () => {
      for (const jobId of Object.keys(run.metadata?.pendingJobs ?? {})) {
        const outcome = this.recent.get(jobId);
        if (outcome && outcome.at >= since) await this.settleRows(jobId, outcome);
      }
    });
  }

  private remember(jobId: string, outcome: MailOutcome): void {
    const at = Date.now();
    for (const [id, old] of this.recent) {
      if (at - old.at > EARLY_OUTCOME_MS) this.recent.delete(id);
    }
    this.recent.set(jobId, { ...outcome, at });
  }

  private async settleRows(jobId: string, outcome: MailOutcome): Promise<void> {
    const waiting = await this.executionRepo.find({
      where: {
        status: ExecutionStatus.PARTIAL,
        metadata: Raw((column) => `${column} -> 'pendingJobs' ->> :jobId IS NOT NULL`, { jobId }),
      },
    });
    for (const run of waiting) await this.executionRepo.save(settledRun(run, jobId, outcome));
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(work).catch((error) => {
      this.logger.error(`Could not update the send history: ${error instanceof Error ? error.message : String(error)}`);
    });
    return this.turn;
  }
}
