import { Injectable, NotFoundException, ForbiddenException, BadRequestException, HttpException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DeepPartial, EntityManager, MoreThanOrEqual } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { Ticket, TicketStatus, TicketSource, TicketPriority, TicketType, HandlingTeam } from '../entities/ticket.entity';
import { AttachmentInfo, TicketMessage } from '../entities/ticket-message.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { SlaConfig } from '../entities/sla-config.entity';
import { EventsGateway } from '../presentation/gateways/events.gateway';
import { CacheService, CacheInvalidationService } from '../../../shared/core/cache';
import type { EffectReceipts } from '../events/effect-receipts';
import { TICKET_ROUTED_EVENT, TicketCreatedEvent, TicketRoutedPayload } from '../events/ticket-created.event';
import { WorkloadService } from '../../workload/workload.service';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { CreateTicketDto } from '../dto/create-ticket.dto';
import { resolveInitialHandlingTeam } from '../utils/oracle-ticket-access.util';
import { departmentDivision, generateNextTicketNumber, withTicketNumberRetry } from '../utils/ticket-number-generator';
import { SlaClockService } from './sla-clock.service';
import { HandlingSiteService } from '../../sites/handling-site.service';
import { clearTicketSlaColumns, isNonSlaTicketType } from '../utils/non-sla-ticket.util';
import { newTicketCategory } from '../utils/retired-category.util';

/** An external system that filed the ticket; (source, ref) is unique, so retries are idempotent. */
export interface ExternalTicketRef {
    source: string;
    ref: string;
    /** Someone else who submitted it in that system for the requester; keeps requester-side access. */
    filedById?: string | null;
}

import type { RequesterDeviceSnapshot } from '../requester-device/requester-device.service';

/** The routing of a ticket in the order it runs: event (mail, webhooks, rules), live lists, PIC, team notice. */
export const DEFERRED_ROUTING_STEPS = ['created', 'realtime', 'assign', 'routed'] as const;
export type DeferredRoutingStep = (typeof DEFERRED_ROUTING_STEPS)[number];

/** Writes a new ticket's opening records inside its creation transaction (see `createTicketWithin`). */
export type TicketFill = (manager: EntityManager, ticket: Ticket, requester: User) => Promise<void>;

@Injectable()
export class TicketCreateService {
    private readonly logger = new Logger(TicketCreateService.name);

    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(TicketMessage)
        private readonly messageRepo: Repository<TicketMessage>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(SlaConfig)
        private readonly slaConfigRepo: Repository<SlaConfig>,
        private readonly eventsGateway: EventsGateway,
        private readonly cacheService: CacheService,
        private readonly cacheInvalidationService: CacheInvalidationService,
        private readonly eventEmitter: EventEmitter2,
        private readonly workloadService: WorkloadService,
        private readonly auditService: AuditService,
        private readonly slaClock: SlaClockService,
        private readonly handlingSite: HandlingSiteService,
    ) { }

    /** The requester: the caller, or (staff only) the active user they file for. */
    private async resolveRequester(creator: User, requesterId?: string): Promise<User> {
        if (!requesterId || requesterId === creator.id) return creator;
        if (creator.role === UserRole.USER) {
            throw new ForbiddenException('Only staff can file tickets on behalf of another user');
        }
        const requester = await this.userRepo.findOne({
            where: { id: requesterId },
            relations: ['department'],
        });
        if (!requester || !requester.isActive) {
            throw new BadRequestException('Requester not found or inactive');
        }
        return requester;
    }

    async createTicket(
        userId: string,
        createTicketDto: CreateTicketDto,
        files: string[] = [],
        attachmentInfo: AttachmentInfo[] = [],
        external?: ExternalTicketRef,
        /** Resolves where the request came from, given the final requester; web submissions only. */
        requesterDevice?: (requesterId: string) => Promise<RequesterDeviceSnapshot | null>,
    ): Promise<Ticket> {
        // The opening report (description + attachments) is the requester's, even when an
        // agent files on their behalf; who filed it is kept in createdById.
        return this.create(userId, createTicketDto, async (manager, savedTicket, user) => {
            const message = this.messageRepo.create({
                content: createTicketDto.description,
                ticket: savedTicket,
                senderId: user.id,
                attachments: files,
                attachmentInfo: attachmentInfo.length > 0 ? attachmentInfo : null,
            });
            await manager.save(message);
        }, external, requesterDevice);
    }

    /**
     * Creates a ticket whose opening records are the caller's: `fill` runs in the ticket's transaction right after the
     * ticket is saved (with its number), so the ticket and those records commit or roll back together. No opening
     * message is written. Events, audit and auto-assign follow the commit exactly as for `createTicket`.
     */
    async createTicketWithin(
        userId: string,
        createTicketDto: CreateTicketDto,
        fill: TicketFill,
        options?: { deferRouting?: boolean },
    ): Promise<Ticket> {
        return this.create(userId, createTicketDto, fill, undefined, undefined, options);
    }

    private async create(
        userId: string,
        createTicketDto: CreateTicketDto,
        fill: TicketFill,
        external?: ExternalTicketRef,
        requesterDevice?: (requesterId: string) => Promise<RequesterDeviceSnapshot | null>,
        options?: { deferRouting?: boolean },
    ): Promise<Ticket> {
        try {
            const creator = await this.userRepo.findOne({
                where: { id: userId },
                relations: ['department']
            });
            if (!creator) {
                throw new NotFoundException('User not found');
            }
            // Anyone may submit to any team (handling stays with that team);
            // the filer keeps requester-level access via userId/createdById.
            const user = await this.resolveRequester(creator, createTicketDto.requesterId);
            const ticket = await this.buildTicket(creator, user, createTicketDto, external, requesterDevice);

            const date = new Date();
            const division = departmentDivision(user.department, 'GEN');

            // Wrap in transaction (M7: multiple-write ops)
            const finalTicket = await withTicketNumberRetry(this.logger, () => this.ticketRepo.manager.transaction(async (manager) => {
                // Generate Custom Ticket Number safely within transaction.
                // Shared locked generator (PROD-19): every creation path serializes
                // on the same pessimistic_write lock so concurrent creations
                // can never collide on the unique ticketNumber.
                ticket.ticketNumber = await generateNextTicketNumber(manager, division, date);

                const savedTicket = await manager.save(ticket);
                await fill(manager, savedTicket, user);
                return savedTicket;
            })); // End of transaction

            await this.announce(userId, user, finalTicket, options?.deferRouting === true);
            return finalTicket;
        } catch (error) {
            this.logger.error(`Error creating ticket: ${error.message}`, error.stack);
            throw error;
        }
    }

    private async buildTicket(
        creator: User,
        user: User,
        createTicketDto: CreateTicketDto,
        external?: ExternalTicketRef,
        requesterDevice?: (requesterId: string) => Promise<RequesterDeviceSnapshot | null>,
    ): Promise<Ticket> {
        const handlingTeam = resolveInitialHandlingTeam(
            createTicketDto.category,
            createTicketDto.ticketType,
        );

        const trimmedCriticalReason = createTicketDto.criticalReason?.trim() || null;
        if (createTicketDto.priority === TicketPriority.CRITICAL && !trimmedCriticalReason) {
            throw new BadRequestException('Alasan prioritas Blocker wajib diisi');
        }
        const ticket = this.ticketRepo.create({
            title: createTicketDto.title,
            description: createTicketDto.description,
            priority: createTicketDto.priority,
            category: newTicketCategory(createTicketDto.category),
            ticketType: createTicketDto.ticketType || TicketType.SERVICE,
            handlingTeam,
            source: createTicketDto.source || TicketSource.WEB,
            device: createTicketDto.device,
            software: createTicketDto.software,
            user,
            createdById: external?.filedById && external.filedById !== user.id ? external.filedById : creator.id === user.id ? null : creator.id,
            status: isNonSlaTicketType({ ticketType: createTicketDto.ticketType }) ? TicketStatus.IN_PROGRESS : TicketStatus.TODO,
            // The site that handles the requester's site (Sukodono → Sepanjang); routing, auto-assign
            // and notifications all follow it. The requester keeps access as the ticket's owner.
            siteId: await this.handlingSite.handlingSiteId(user.siteId),
            criticalReason: trimmedCriticalReason,
            externalSource: external?.source ?? null,
            externalRef: external?.ref ?? null,
            ...(requesterDevice ? await requesterDevice(user.id) : null),
        } as DeepPartial<Ticket>);

        // === Hardware Installation: Special Handling ===
        const isHardwareInstallation = createTicketDto.category === 'HARDWARE_INSTALLATION' ||
            createTicketDto.isHardwareInstallation === true;

        if (isHardwareInstallation) {
            // Auto-set priority to HARDWARE_INSTALLATION
            ticket.priority = TicketPriority.HARDWARE_INSTALLATION;
            ticket.ticketType = TicketType.HARDWARE_INSTALLATION;
            ticket.isHardwareInstallation = true;
            ticket.scheduledDate = createTicketDto.scheduledDate ? new Date(createTicketDto.scheduledDate) : null;
            ticket.scheduledTime = createTicketDto.scheduledTime || null;
            ticket.hardwareType = createTicketDto.hardwareType || null;
            ticket.userAcknowledged = createTicketDto.userAcknowledged || false;

            // Hardware installation tickets: SLA is based on scheduled date, not creation time
            // SLA Target = scheduled date + 1 day (auto-resolve H+1)
            if (ticket.scheduledDate) {
                ticket.slaTarget = await this.slaClock.hardwareTarget(ticket.scheduledDate);
            }
            ticket.slaStartedAt = new Date();
            ticket.firstResponseTarget = null; // No first response SLA for hardware installation
        } else if (isNonSlaTicketType(ticket)) {
            clearTicketSlaColumns(ticket);
        } else {
            // === Standard SLA Logic ===
            const priority = createTicketDto.priority || 'MEDIUM';
            // First Response Target - counts from creation (or the next working hour)
            ticket.firstResponseTarget = await this.slaClock.firstResponseTarget(priority);

            // Resolution SLA will only start when agent picks up the ticket (status -> IN_PROGRESS)
            ticket.slaStartedAt = null;
            ticket.slaTarget = null;
        }
        return ticket;
    }

    /** Events, audit, real-time fan-out and auto-assign; only for a ticket that actually committed. */
    private async announce(userId: string, user: User, finalTicket: Ticket, deferRouting = false): Promise<void> {
        // Delegated drafts (e.g. Synology NAS handover) wait for the requester to review, sign and submit before routing to ICT.
        const createdEvent = deferRouting ? null : this.emitCreated(user, finalTicket);

        // Audit log for ticket creation
        this.auditService.logAsync({
            userId,
            action: AuditAction.CREATE_TICKET,
            entityType: 'ticket',
            entityId: finalTicket.id,
            newValue: { ticketNumber: finalTicket.ticketNumber, title: finalTicket.title, priority: finalTicket.priority, category: finalTicket.category, ...(deferRouting ? { deferRouting: true } : {}) },
            description: `Ticket #${finalTicket.ticketNumber} created: ${finalTicket.title}`,
        });

        if (createdEvent) await this.route(user, finalTicket, createdEvent);
    }

    /**
     * One step of the routing that `deferRouting` held back, run once the requester has submitted. The caller records
     * each step it finished (`NasSubmitJobService`); a step resolves only when its listeners are done. What failed is
     * thrown or noted in `receipts`, and only that is done again by the next call.
     */
    async runDeferred(step: DeferredRoutingStep, ticketId: string, receipts: EffectReceipts): Promise<void> {
        const ticket = await this.ticketRepo.findOne({ where: { id: ticketId }, relations: ['user'] });
        if (!ticket?.user) {
            this.logger.warn(`Deferred ticket ${ticketId} could not be routed: ticket or requester not found`);
            return;
        }
        const { user } = ticket;
        if (step === 'created') await this.eventEmitter.emitAsync('ticket.created', this.createdEventOf(user, ticket, receipts));
        else if (step === 'realtime') this.broadcast(user, ticket);
        else if (step === 'assign') await this.autoAssignDeferred(ticket, receipts);
        else await this.eventEmitter.emitAsync(TICKET_ROUTED_EVENT, this.routedPayloadOf(ticket, this.createdEventOf(user, ticket, receipts)));
    }

    private emitCreated(user: User, finalTicket: Ticket): TicketCreatedEvent {
        const createdEvent = this.createdEventOf(user, finalTicket);
        this.eventEmitter.emit('ticket.created', createdEvent);
        return createdEvent;
    }

    private async autoAssignDeferred(ticket: Ticket, receipts: EffectReceipts): Promise<void> {
        try {
            await this.workloadService.autoAssignDeferred(ticket.id, receipts);
        } catch (error) {
            // Off for this module or nobody available is a decision, not a failure: the team is told instead.
            if (!(error instanceof HttpException)) throw error;
            this.logger.warn(`⚠️ Auto-assign skipped for ticket ${ticket.ticketNumber}: ${error.message}`);
        }
    }

    private createdEventOf(user: User, finalTicket: Ticket, receipts?: EffectReceipts): TicketCreatedEvent {
        // Domain events fire AFTER commit: listeners must only react
        // to a ticket that actually persisted (no phantom notifications on rollback).
        return new TicketCreatedEvent(
            finalTicket.id,
            finalTicket.ticketNumber,
            finalTicket.title,
            finalTicket.priority,
            finalTicket.category,
            finalTicket.status,
            user.id,
            user.fullName,
            user.email,
            finalTicket.createdAt,
            finalTicket.siteId,
            finalTicket.ticketType,
            finalTicket.createdById ?? null,
            receipts,
        );
    }

    private async route(user: User, finalTicket: Ticket, createdEvent: TicketCreatedEvent): Promise<void> {
        this.broadcast(user, finalTicket);
        await this.autoAssign(finalTicket);
        // Team notice once routing is known: an auto-assigned ticket already has its PIC ("Ditugaskan"),
        // so the team is told only about tickets still waiting for someone.
        this.eventEmitter.emit(TICKET_ROUTED_EVENT, this.routedPayloadOf(finalTicket, createdEvent));
    }

    private routedPayloadOf(finalTicket: Ticket, created: TicketCreatedEvent): TicketRoutedPayload {
        return { created, assignedToId: finalTicket.assignedToId ?? null };
    }

    private broadcast(user: User, finalTicket: Ticket): void {
        // Site-isolated real-time fan-out (outside transaction, after commit)
        this.eventsGateway.notifyDashboardStatsUpdate((finalTicket as any).siteId ?? null);
        this.eventsGateway.notifyNewTicket({
            id: finalTicket.id,
            ticketNumber: finalTicket.ticketNumber,
            title: finalTicket.title,
            status: finalTicket.status,
            priority: finalTicket.priority,
            category: finalTicket.category,
            siteId: (finalTicket as any).siteId ?? null,
            user: {
                id: user.id,
                fullName: user.fullName,
                email: user.email,
            },
            createdAt: finalTicket.createdAt,
        });
        if ((finalTicket as any).siteId) {
            this.eventEmitter.emit('tv-board.ticket-changed', { siteId: (finalTicket as any).siteId });
        }
    }

    private async autoAssign(finalTicket: Ticket): Promise<void> {
        // === Auto-Assignment: Assign to agent with lowest workload ===
        // The per-module guard lives in WorkloadService.autoAssignTicket, so
        // this path cannot disagree with forward / SLA breach / the manual
        // API about which tickets may be auto-assigned. A disabled module
        // simply returns a BadRequest, which is caught and logged below.
        if (!finalTicket.assignedToId && finalTicket.siteId) {
            try {
                const assignedTicket = await this.workloadService.autoAssignTicket(finalTicket.id);
                if (assignedTicket.assignedTo) {
                    this.logger.log(
                        `✅ Ticket ${finalTicket.ticketNumber} auto-assigned to ${assignedTicket.assignedTo.fullName}`
                    );
                    // Update local ticket reference with assignment
                    finalTicket.assignedToId = assignedTicket.assignedToId;
                    finalTicket.assignedTo = assignedTicket.assignedTo;
                }
            } catch (autoAssignError) {
                // Don't fail ticket creation if auto-assign is disabled or
                // no eligible agent is available — the ticket stays visibly
                // unassigned instead.
                this.logger.warn(
                    `⚠️ Auto-assign skipped for ticket ${finalTicket.ticketNumber}: ${autoAssignError.message}`
                );
            }
        }
    }
}
