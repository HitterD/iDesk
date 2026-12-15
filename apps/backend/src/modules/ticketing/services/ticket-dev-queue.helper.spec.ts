import { TicketPriority, TicketStatus, TicketType } from '../entities/ticket.entity';
import { SlaSnapshot } from './sla-clock.service';
import {
    ACTIVE_BLOCKER_FIRST_SQL,
    applyTicketQueueOrdering,
    ensureSlaTarget,
    PRIORITY_RANK_SQL,
} from './ticket-dev-queue.helper';

const WIB_SCHEDULE = {
    workDays: [1, 2, 3, 4, 5],
    startTime: 480,
    endTime: 1020,
    timezone: 'Asia/Jakarta',
    holidays: [],
};

describe('ticket-dev-queue.helper', () => {
    describe('ensureSlaTarget', () => {
        it('returns null without falling back to hardcoded defaults when sla_configs has no entry', () => {
            const ticket = {
                id: 't-1',
                priority: TicketPriority.CRITICAL,
                createdAt: new Date('2026-10-01T01:00:00Z'),
                slaTarget: null,
                ticketType: TicketType.SERVICE,
            } as any;
            const emptySla: SlaSnapshot = { schedule: WIB_SCHEDULE, configs: new Map() };

            expect(ensureSlaTarget(ticket, emptySla)).toBeNull();
            expect(ensureSlaTarget(ticket)).toBeNull();
        });

        it('computes slaTarget strictly from sla_configs entry in business hours', () => {
            const createdAt = new Date('2026-10-01T01:00:00Z'); // Thu 08:00 WIB
            const ticket = {
                id: 't-2',
                priority: TicketPriority.CRITICAL,
                createdAt,
                slaTarget: null,
                ticketType: TicketType.SERVICE,
            } as any;
            const sla: SlaSnapshot = {
                schedule: WIB_SCHEDULE,
                configs: new Map([
                    [TicketPriority.CRITICAL, { priority: TicketPriority.CRITICAL, resolutionTimeMinutes: 2160, businessHoursOnly: true } as any],
                ]),
            };

            const target = ensureSlaTarget(ticket, sla);
            // 2160 business minutes = 4 working days (540 min/day) from Thu 08:00 WIB -> Tue 2026-10-06 17:00 WIB
            expect(target).toEqual(new Date('2026-10-06T10:00:00Z'));
        });

        it('always returns null for non-SLA hardware or e-form tickets', () => {
            const ticket = {
                id: 't-3',
                priority: TicketPriority.HIGH,
                createdAt: new Date('2026-10-01T01:00:00Z'),
                slaTarget: null,
                ticketType: TicketType.HARDWARE_REQUEST,
                isNonSla: true,
            } as any;
            const sla: SlaSnapshot = {
                schedule: WIB_SCHEDULE,
                configs: new Map([[TicketPriority.HIGH, { priority: TicketPriority.HIGH, resolutionTimeMinutes: 2160, businessHoursOnly: true } as any]]),
            };

            expect(ensureSlaTarget(ticket, sla)).toBeNull();
        });
    });

    describe('applyTicketQueueOrdering', () => {
        const makeQb = () => {
            const qb: any = {
                addSelect: jest.fn(() => qb),
                orderBy: jest.fn(() => qb),
                addOrderBy: jest.fn(() => qb),
            };
            return qb;
        };

        it('floats active Blocker (CRITICAL) tickets first when sorting by createdAt', () => {
            const qb = makeQb();
            applyTicketQueueOrdering(qb, 'createdAt', 'ticket.createdAt', 'DESC');

            expect(qb.addSelect).toHaveBeenCalledWith(ACTIVE_BLOCKER_FIRST_SQL, 'blocker_rank');
            expect(qb.orderBy).toHaveBeenCalledWith('blocker_rank', 'ASC');
            expect(qb.addOrderBy).toHaveBeenCalledWith('ticket.createdAt', 'DESC');
        });

        it('uses priority weight ordering when sorting by priority', () => {
            const qb = makeQb();
            applyTicketQueueOrdering(qb, 'priority', 'ticket.priority', 'DESC');

            expect(qb.addSelect).toHaveBeenCalledWith(PRIORITY_RANK_SQL, 'priority_rank');
            expect(qb.orderBy).toHaveBeenCalledWith('priority_rank', 'DESC');
            expect(qb.addOrderBy).toHaveBeenCalledWith('ticket.createdAt', 'DESC');
        });

        it('keeps simple orderBy on lightweight mock query builders', () => {
            const qb = { orderBy: jest.fn().mockReturnThis() };
            applyTicketQueueOrdering(qb, 'createdAt', 'ticket.createdAt', 'DESC');
            expect(qb.orderBy).toHaveBeenCalledWith('ticket.createdAt', 'DESC');
        });
    });
});
