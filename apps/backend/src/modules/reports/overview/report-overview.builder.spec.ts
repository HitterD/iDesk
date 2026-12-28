import { BadRequestException } from '@nestjs/common';
import { buildReportOverview, BREAKDOWN_LIMIT, type OverviewTicket } from './report-overview.builder';
import { resolveOverviewPeriods } from './report-overview.period';

const WIB = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, d, h - 7, m));
const schedule = { workDays: [1, 2, 3, 4, 5], startTime: 480, endTime: 1020, timezone: 'Asia/Jakarta', holidays: [] };
const a1 = { id: 'a1', fullName: 'Andi', siteId: 's1' };
const a2 = { id: 'a2', fullName: 'Budi', siteId: 's1' };

const ticket = (id: string, over: Partial<OverviewTicket>): OverviewTicket => ({
    id, ticketNumber: id.toUpperCase(), title: `Tiket ${id}`, priority: 'MEDIUM', category: 'Hardware', ticketType: 'INCIDENT',
    user: { fullName: 'Rina', department: { name: 'Gudang' } }, status: 'TODO', createdAt: WIB(1, 9), ...over,
});

// Tue 1 Dec to Thu 3 Dec 2026, the report is read on Thursday at 10.00 WIB.
const asOf = WIB(3, 10);
const tickets: OverviewTicket[] = [
    ticket('t1', { status: 'RESOLVED', createdAt: WIB(1, 9), firstResponseAt: WIB(1, 9, 30), firstResponseTarget: WIB(1, 10), resolvedAt: WIB(1, 11), slaTarget: WIB(2, 9), assignedToId: 'a1', assignedTo: a1 }),
    ticket('t2', { status: 'IN_PROGRESS', createdAt: WIB(1, 10), firstResponseAt: WIB(1, 10, 15), firstResponseTarget: WIB(1, 11), slaTarget: WIB(2, 10), assignedToId: 'a1', assignedTo: a1 }),
    ticket('t3', { status: 'CANCELLED', createdAt: WIB(2, 8) }),
    ticket('t4', { status: 'CLOSED', createdAt: WIB(2, 9), firstResponseAt: WIB(2, 11), firstResponseTarget: WIB(2, 10), resolvedAt: WIB(3, 9), slaTarget: WIB(2, 12), assignedToId: 'a2', assignedTo: a2 }),
    ticket('t5', { status: 'TODO', createdAt: WIB(3, 8, 30), slaTarget: WIB(4, 8, 30), firstResponseTarget: WIB(3, 9, 30) }),
];

const build = (list: OverviewTicket[] = tickets) => {
    const { period, previous } = resolveOverviewPeriods('2026-12-01', '2026-12-31', asOf);
    return buildReportOverview({
        tickets: list, previousTickets: [], ratings: [{ ticketId: 't1', agentId: 'a1', rating: 5 }],
        period, previousPeriod: previous, scope: {}, scopeLabel: 'Sepanjang, Semua Tim', asOf, schedule,
        businessHoursByPriority: new Map(), nonSlaIds: new Set(),
    });
};

describe('buildReportOverview', () => {
    it('counts the period without cancelled tickets and keeps them visible', () => {
        const { kpis } = build();
        expect(kpis).toMatchObject({ created: 5, cancelled: 1, eligible: 4, resolved: 2, pending: 2 });
        expect(kpis.resolutionRate).toBe(50);
        expect(kpis.slaMet).toBe(1);
        expect(kpis.slaBreached).toBe(2);
    });

    it('stops the daily trend at today while the month runs', () => {
        const o = build();
        expect(o.periodInProgress).toBe(true);
        expect(o.daily.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
        expect(o.daily[0]).toMatchObject({ created: 2, resolved: 1, pending: 1 });
    });

    it('lists the tickets that need attention with links to their ids', () => {
        const o = build();
        expect(o.attention.breachedTotal).toBe(2);
        expect(o.attention.breached.map((t) => t.id).sort()).toEqual(['t2', 't4']);
        expect(o.attention.oldest[0].id).toBe('t2');
        expect(o.byStatus.find((s) => s.key === 'IN_PROGRESS')?.label).toBe('Dikerjakan');
    });

    it('gives each technician their own numbers and a team total', () => {
        const o = build();
        const andi = o.agents.find((a) => a.agentId === 'a1')!;
        expect(andi).toMatchObject({ assigned: 2, resolved: 1, pending: 1, slaBreached: 1, ratingAvg: 5, ratingCount: 1 });
        expect(andi.breachedTickets.map((t) => t.id)).toEqual(['t2']);
        expect(o.agentTotals).toMatchObject({ assigned: 3, resolved: 2, pending: 1, slaBreached: 2 });
    });

    it('folds breakdowns past the limit into Lainnya', () => {
        const many = Array.from({ length: BREAKDOWN_LIMIT + 2 }, (_, i) => ticket(`c${i}`, { category: `Kategori ${i}`, createdAt: WIB(2, 9) }));
        const rows = build(many).byCategory;
        expect(rows).toHaveLength(BREAKDOWN_LIMIT + 1);
        expect(rows.at(-1)).toMatchObject({ key: '__other__', label: 'Lainnya (2)', total: 2 });
    });
});

describe('resolveOverviewPeriods', () => {
    it('compares a running month with the same days of the month before', () => {
        const { period, previous } = resolveOverviewPeriods('2026-12-01', '2026-12-31', asOf);
        expect(period.label).toBe('Desember 2026');
        expect(previous).toMatchObject({ startDate: '2026-11-01', endDate: '2026-11-03', shortLabel: 'Nov' });
    });

    it('compares any other range with the same number of days just before it', () => {
        const { previous } = resolveOverviewPeriods('2026-10-08', '2026-10-21', asOf);
        expect(previous).toMatchObject({ startDate: '2026-09-24', endDate: '2026-10-07' });
    });

    it('names a calendar quarter and compares it with the quarter before', () => {
        const done = resolveOverviewPeriods('2026-07-01', '2026-09-30', asOf);
        expect(done.period).toMatchObject({ label: 'Kuartal 3 2026 (Jul–Sep)', shortLabel: 'Kuartal 3' });
        expect(done.previous).toMatchObject({ startDate: '2026-04-01', endDate: '2026-06-30', shortLabel: 'Kuartal 2' });
        expect(resolveOverviewPeriods('2027-01-01', '2027-03-31', new Date('2027-04-02T03:00:00Z')).previous.startDate).toBe('2026-10-01');
    });

    it('compares a running quarter with the same month and day of the quarter before', () => {
        const { period, previous } = resolveOverviewPeriods('2026-10-01', '2026-12-31', new Date('2026-12-28T03:00:00Z'));
        expect(period.label).toBe('Kuartal 4 2026 (Okt–Des)');
        expect(previous).toMatchObject({ startDate: '2026-07-01', endDate: '2026-09-28', shortLabel: 'Kuartal 3' });
        // First month of the quarter: only the first month of the previous one.
        expect(resolveOverviewPeriods('2026-10-01', '2026-12-31', new Date('2026-10-05T03:00:00Z')).previous)
            .toMatchObject({ startDate: '2026-07-01', endDate: '2026-07-05' });
        // Three months that are not a calendar quarter are a plain range.
        expect(resolveOverviewPeriods('2026-11-01', '2027-01-31', asOf).period.label).toBe('1 Nov 2026 – 31 Jan 2027');
    });

    it('refuses bad dates and ranges over a year', () => {
        expect(() => resolveOverviewPeriods('2026-12-31', '2026-12-01')).toThrow(BadRequestException);
        expect(() => resolveOverviewPeriods('2025-01-01', '2026-12-31')).toThrow(BadRequestException);
        expect(() => resolveOverviewPeriods('Des', '2026-12-31')).toThrow(BadRequestException);
    });
});
