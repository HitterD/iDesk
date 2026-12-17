import {
    compareSlaRank, isProjectedOverdue, memoSlaLoader, projectedSlaTarget, slaRank,
} from './ticket-sla-order.util';

const HOUR = 60 * 60 * 1000;
const created = new Date('2026-12-17T01:00:00Z');
// Wall-clock SLA (businessHoursOnly false) so the projection is plain createdAt + minutes.
const sla: any = {
    schedule: {},
    configs: new Map([
        ['CRITICAL', { priority: 'CRITICAL', resolutionTimeMinutes: 120, businessHoursOnly: false }],
        ['LOW', { priority: 'LOW', resolutionTimeMinutes: 2880, businessHoursOnly: false }],
    ]),
};

describe('projectedSlaTarget', () => {
    it('keeps a stored target', () => {
        expect(projectedSlaTarget({ slaTarget: '2026-12-20T00:00:00Z', priority: 'LOW', createdAt: created }, sla))
            .toEqual(new Date('2026-12-20T00:00:00Z'));
    });

    it('projects an unstarted ticket from createdAt and the priority', () => {
        expect(projectedSlaTarget({ priority: 'CRITICAL', createdAt: created }, sla)).toEqual(new Date(created.getTime() + 2 * HOUR));
    });

    it('has no target without a config or snapshot', () => {
        expect(projectedSlaTarget({ priority: 'MEDIUM', createdAt: created }, sla)).toBeNull();
        expect(projectedSlaTarget({ priority: 'CRITICAL', createdAt: created }, undefined)).toBeNull();
    });
});

describe('isProjectedOverdue', () => {
    const past = new Date('2026-12-17T02:00:00Z');
    const now = new Date('2026-12-17T03:00:00Z');

    it('flags an open ticket whose projected deadline passed', () => {
        expect(isProjectedOverdue({ status: 'TODO' }, past, now)).toBe(true);
    });

    it.each([
        ['clock already started (the stored flag decides)', { status: 'IN_PROGRESS', slaStartedAt: past }],
        ['waiting on a vendor', { status: 'WAITING_VENDOR' }],
        ['resolved', { status: 'RESOLVED' }],
        ['cancelled', { status: 'CANCELLED' }],
    ])('never flags a ticket %s', (_label, ticket) => {
        expect(isProjectedOverdue(ticket, past, now)).toBe(false);
    });

    it('does not flag a deadline still ahead or missing', () => {
        expect(isProjectedOverdue({ status: 'TODO' }, new Date('2026-12-17T04:00:00Z'), now)).toBe(false);
        expect(isProjectedOverdue({ status: 'TODO' }, null, now)).toBe(false);
    });
});

describe('SLA ranking', () => {
    const rows = [
        { id: 'no-sla-old', status: 'TODO', isSla: 0, createdAt: '2026-12-10T00:00:00Z' },
        { id: 'vendor-long', status: 'WAITING_VENDOR', isSla: 1, slaRemainingMinutes: 600, createdAt: created },
        { id: 'low-projected', status: 'TODO', isSla: 1, priority: 'LOW', createdAt: created },
        { id: 'running-soon', status: 'IN_PROGRESS', isSla: 1, slaTarget: '2026-12-17T05:00:00Z', createdAt: created },
        { id: 'critical-projected', status: 'TODO', isSla: 1, priority: 'CRITICAL', createdAt: created },
        { id: 'vendor-short', status: 'WAITING_VENDOR', isSla: 1, slaRemainingMinutes: 30, createdAt: created },
        { id: 'no-sla-new', status: 'TODO', isSla: 0, createdAt: '2026-12-16T00:00:00Z' },
        { id: 'no-config', status: 'TODO', isSla: 1, priority: 'MEDIUM', createdAt: '2026-12-12T00:00:00Z' },
    ];
    const order = (dir: 'ASC' | 'DESC') => rows.map((row) => slaRank(row, sla)).sort(compareSlaRank(dir)).map((row) => row.id);

    it('puts the nearest deadline first, then paused, then tickets without SLA', () => {
        expect(order('ASC')).toEqual([
            'critical-projected', 'running-soon', 'low-projected',
            'vendor-short', 'vendor-long',
            'no-sla-new', 'no-config', 'no-sla-old',
        ]);
    });

    it('flips only the deadline order, groups stay in place', () => {
        expect(order('DESC')).toEqual([
            'low-projected', 'running-soon', 'critical-projected',
            'vendor-long', 'vendor-short',
            'no-sla-new', 'no-config', 'no-sla-old',
        ]);
    });
});

describe('memoSlaLoader', () => {
    it('loads the snapshot once per request', async () => {
        const load = jest.fn().mockResolvedValue(sla);
        const memo = memoSlaLoader(load)!;
        await Promise.all([memo(), memo()]);
        await memo();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('stays undefined without a loader', () => {
        expect(memoSlaLoader(undefined)).toBeUndefined();
    });
});
