import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Ticket, TicketStatus, TICKET_INACTIVE_STATUSES } from './entities/ticket.entity';
import { MailDispatchService } from '../../shared/mail/mail-dispatch.service';
import { buildAppUrl } from '../../shared/mail/app-url.util';
import { NotificationService } from '../notifications/notification.service';
import { NotificationCenterService } from '../notifications/notification-center.service';
import { UserRole } from '../users/enums/user-role.enum';
import { User } from '../users/entities/user.entity';
import { NotificationType } from '../notifications/entities/notification.entity';
import { isSlaTicketSql } from './utils/non-sla-ticket.util';
import { ensureFirstResponseLiveSince } from './sla-first-response-live';

type BreachKind = 'resolution' | 'first_response';

/** Managers of the ticket's site hear about a breach, so someone can step in. */
const SLA_ESCALATION_ROLES = [UserRole.MANAGER];

/**
 * Marks tickets whose SLA ran out and tells the people who can act: the PIC (in-app + email) and the site's
 * managers. Unassigned tickets go to the managers only. Each breach is claimed atomically
 * (UPDATE ... RETURNING), so several instances never notify the same breach twice.
 */
@Injectable()
export class SlaCheckerService implements OnApplicationBootstrap {
    private readonly logger = new Logger(SlaCheckerService.name);

    constructor(
        @InjectRepository(Ticket)
        private ticketRepo: Repository<Ticket>,
        private readonly mailDispatch: MailDispatchService,
        private readonly notificationService: NotificationService,
        private readonly notificationCenter: NotificationCenterService,
    ) { }

    /** Records the go-live moment at startup rather than at the first cron run, up to 10 minutes later. */
    async onApplicationBootstrap(): Promise<void> {
        await ensureFirstResponseLiveSince(this.ticketRepo.manager).catch(err =>
            this.logger.error(`Could not record the first-response SLA start: ${err.message}`));
    }

    @Cron(CronExpression.EVERY_10_MINUTES)
    async checkSla() {
        this.logger.log('Running SLA Checker (Resolution + First Response)...');
        await this.checkResolutionSla();
        await this.checkFirstResponseSla();
        this.logger.log('SLA Checker completed.');
    }

    /** Resolution SLA: only tickets whose SLA clock started; a vendor wait pauses it. */
    private async checkResolutionSla(): Promise<void> {
        const claimed = await this.claim<{ id: string }>(
            `UPDATE "tickets" SET "isOverdue" = true
             WHERE "status" IN ($1, $2) AND "isOverdue" = false
               AND "slaTarget" IS NOT NULL AND "slaStartedAt" IS NOT NULL AND "slaTarget" < $3
               AND ${isSlaTicketSql('"tickets"')}
             RETURNING "id"`,
            [TicketStatus.IN_PROGRESS, TicketStatus.TODO, new Date()],
        );
        await this.notifyAll(claimed.map(row => row.id), 'resolution');
    }

    /** First response SLA: tickets nobody has answered yet. Breaches from before the check went live are only marked. */
    private async checkFirstResponseSla(): Promise<void> {
        const liveSince = await ensureFirstResponseLiveSince(this.ticketRepo.manager);
        const excluded = [...TICKET_INACTIVE_STATUSES, TicketStatus.WAITING_VENDOR];
        const claimed = await this.claim<{ id: string; isBacklog: boolean }>(
            `UPDATE "tickets" SET "isFirstResponseBreached" = true
             WHERE "firstResponseAt" IS NULL AND "firstResponseTarget" IS NOT NULL
               AND "isFirstResponseBreached" = false AND "firstResponseTarget" < $1
               AND "status"::text <> ALL($2::text[])
               AND ${isSlaTicketSql('"tickets"')}
             RETURNING "id", ("firstResponseTarget" < $3) AS "isBacklog"`,
            [new Date(), excluded, liveSince],
        );
        const fresh = claimed.filter(row => !row.isBacklog);
        if (fresh.length < claimed.length) {
            this.logger.log(`Marked ${claimed.length - fresh.length} first-response breach(es) from before ${liveSince.toISOString()} without notifying`);
        }
        await this.notifyAll(fresh.map(row => row.id), 'first_response');
    }

    /** Runs the marking UPDATE and returns the rows this instance claimed. */
    private async claim<T>(sql: string, params: unknown[]): Promise<T[]> {
        const result = await this.ticketRepo.query(sql, params);
        // pg returns [rows, count] for UPDATE ... RETURNING through TypeORM; tolerate a plain row list too.
        return Array.isArray(result?.[0]) ? result[0] : result ?? [];
    }

    private async notifyAll(ids: string[], kind: BreachKind): Promise<void> {
        if (ids.length === 0) return;
        this.logger.warn(`${ids.length} ticket(s) breached ${kind} SLA`);
        const tickets = await this.ticketRepo.find({ where: ids.map(id => ({ id })), relations: ['assignedTo'] });
        for (const ticket of tickets) {
            await this.sendOverdueNotifications(ticket, kind).catch(err =>
                this.logger.error(`Failed to send SLA notification for ticket ${ticket.id}: ${err.message}`));
        }
    }

    private async sendOverdueNotifications(ticket: Ticket, kind: BreachKind): Promise<void> {
        const ticketNumber = ticket.ticketNumber || ticket.id.split('-')[0];
        const managers = await this.notificationCenter.findStaffAtSite(SLA_ESCALATION_ROLES, ticket.siteId, ticket.assignedToId ? [ticket.assignedToId] : []);
        const recipients: User[] = [...(ticket.assignedTo ? [ticket.assignedTo] : []), ...managers];
        const what = kind === 'resolution' ? 'melewati target waktu penyelesaian (SLA)' : 'belum mendapat respons pertama dalam target SLA';
        const message = `Tiket #${ticketNumber} (${ticket.title}) ${what}. PIC: ${ticket.assignedTo?.fullName ?? 'belum ada'}.`;

        for (const user of recipients) {
            await this.notificationService.create({
                userId: user.id,
                type: NotificationType.SLA_BREACHED,
                title: kind === 'resolution' ? 'SLA terlewati' : 'Respons pertama terlambat',
                message,
                ticketId: ticket.id,
                // One per ticket and breach kind, even if the check runs again.
                referenceId: `${ticket.id}_sla_${kind}`,
                link: `/tickets/${ticket.id}`,
                ticketNumber,
            });
            if (!user.email) continue;
            // Template email: every value is HTML-escaped by Handlebars, never pasted into raw HTML.
            await this.mailDispatch.send({
                to: user.email,
                subject: `SLA: Tiket #${ticketNumber} ${kind === 'resolution' ? 'melewati target' : 'belum direspons'}`,
                template: 'notification',
                context: {
                    title: kind === 'resolution' ? 'SLA Terlewati' : 'Respons Pertama Terlambat',
                    message,
                    ticketId: ticketNumber,
                    link: buildAppUrl(`/tickets/${ticket.id}`),
                    year: new Date().getFullYear(),
                },
            }).catch(err => this.logger.error(`SLA email to ${user.email} failed: ${err.message}`));
        }
        this.logger.log(`[SLA BREACH] ${kind}, ticket #${ticketNumber}, ${recipients.length} recipient(s)`);
    }
}
