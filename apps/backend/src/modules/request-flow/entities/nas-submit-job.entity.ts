import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import type { DeferredRoutingStep } from '../../ticketing/services/ticket-create.service';

/** `tellPic`: the PIC the ticket had already (or ICT, when it comes back signed again) hears it was submitted. */
export type NasSubmitEffect = DeferredRoutingStep | 'tellPic';

/**
 * What still has to happen after a requester submitted a Synology NAS draft, written in the submit's own transaction.
 * `effects` lists every effect this submit needs with the time it finished (null: not yet), so a process that dies
 * half way is continued by another run without repeating what was done. Next to those it keeps the receipts of their
 * parts (`routed/mail:<user id>`, …), see `EffectReceipts`.
 */
@Entity('nas_submit_jobs')
@Index('IDX_nas_submit_jobs_due', ['nextAttemptAt'], { where: '"completedAt" IS NULL' })
@Index('IDX_nas_submit_jobs_ticketId', ['ticketId'])
export class NasSubmitJob {
    @PrimaryGeneratedColumn('uuid') id: string;
    @Column({ type: 'uuid' }) ticketId: string;
    @ManyToOne(() => Ticket, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'ticketId' }) ticket?: Ticket;
    @Column({ type: 'jsonb' }) effects: Partial<Record<NasSubmitEffect, string | null>> & Record<string, string | null | undefined>;
    /** Number of times the job was claimed; also tells a server that lost its claim to stop. */
    @Column({ type: 'int', default: 0 }) attempts: number;
    /** When it may be claimed (again); pushed forward while a server works on it. */
    @Column({ type: 'timestamptz', default: () => 'now()' }) nextAttemptAt: Date;
    /** Starts with `GIVEN_UP` once no attempt is left. */
    @Column({ type: 'text', nullable: true }) lastError: string | null;
    @Column({ type: 'timestamptz', nullable: true }) completedAt: Date | null;
    @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
