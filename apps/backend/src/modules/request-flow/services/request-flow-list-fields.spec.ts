import { UserRole } from '../../users/enums/user-role.enum';
import { listFieldsOf, loadFlowListFields, type FlowListRow } from './request-flow-list-fields';

const row = (over: Partial<FlowListRow> = {}): FlowListRow => ({
    ticketId: 't-1', kind: 'HARDWARE', status: 'SUBMITTED', route: null, returnedReason: null, managerId: 'mgr-1', gmId: 'gm-1', requesterId: 'req-1',
    signed: { manager: false, gm: false }, hasOpenSchedule: false, ...over,
});
const IT = { userId: 'it-1', role: UserRole.AGENT_OPERATIONAL_SUPPORT };

describe('listFieldsOf', () => {
    it('gives the kind, phase, label and paused flag of a request ticket', () => {
        expect(listFieldsOf(row({ status: 'AWAITING_DELIVERY' }), IT)).toMatchObject({
            requestKind: 'HARDWARE', flowPhase: 'delivery', flowPhaseLabel: 'Menunggu barang tiba', flowPaused: true,
        });
        expect(listFieldsOf(row({ status: 'INSTALLATION' }), IT)).toMatchObject({ flowPhase: 'schedule', flowPaused: false });
        expect(listFieldsOf(row({ status: 'INSTALLATION', hasProposedSchedule: true }), IT)).toMatchObject({
            flowPhase: 'schedule', flowScheduleAwaitingUser: true,
        });
        expect(listFieldsOf(row({ status: 'INSTALLATION', hasOpenSchedule: true }), IT)).toMatchObject({ flowPhase: 'install' });
        const now = new Date('2026-11-26T00:00:00Z');
        expect(listFieldsOf(row({ status: 'INSTALLATION', hasOpenSchedule: true, installScheduleStatus: 'CONFIRMED', installScheduleDeadline: '2026-11-25T05:00:00Z' }), IT, now))
            .toMatchObject({ flowPhase: 'install', installScheduleMissed: true });
        expect(listFieldsOf(row({ status: 'INSTALLATION', hasOpenSchedule: true, installScheduleStatus: 'IN_PROGRESS', installScheduleDeadline: '2026-11-25T05:00:00Z' }), IT, now).installScheduleMissed)
            .toBeUndefined();
    });

    it('an e-form uses its own statuses', () => {
        expect(listFieldsOf(row({ kind: 'EFORM', status: 'PENDING_GM' }), IT)).toMatchObject({ requestKind: 'EFORM', flowPhase: 'appr_gm', flowPaused: true });
    });

    it('distinguishes E-Form administrative closure from ordinary rejection and plain cancellation', () => {
        expect(listFieldsOf(row({
            kind: 'EFORM', status: 'CANCELLED', administrativeClosureReason: 'Bukti TTD belum diunggah',
        }), IT)).toMatchObject({
            requestKind: 'EFORM',
            flowPhase: 'rejected',
            flowPhaseLabel: 'Ditutup tanpa pemberian akses',
            administrativeClosureReason: 'Bukti TTD belum diunggah',
        });
        const rejected = listFieldsOf(row({ kind: 'EFORM', status: 'REJECTED' }), IT);
        expect(rejected).toMatchObject({ flowPhase: 'rejected', flowPhaseLabel: 'Ditolak' });
        expect(rejected.administrativeClosureReason).toBeUndefined();

        const cancelledWithoutReason = listFieldsOf(row({ kind: 'EFORM', status: 'CANCELLED' }), IT);
        expect(cancelledWithoutReason).toMatchObject({ flowPhase: 'rejected', flowPhaseLabel: 'Ditolak' });
        expect(cancelledWithoutReason.administrativeClosureReason).toBeUndefined();
    });

    it('needsMyAction: the approver whose turn it is, IT on its own phases, the requester when asked to confirm', () => {
        const waitingManager = row({ status: 'UNDER_REVIEW', route: 'MANAGER' });
        expect(listFieldsOf(waitingManager, { userId: 'mgr-1', role: UserRole.MANAGER }).needsMyAction).toBe(true);
        expect(listFieldsOf(waitingManager, { userId: 'gm-1', role: UserRole.MANAGER }).needsMyAction).toBe(false);
        expect(listFieldsOf(waitingManager, IT).needsMyAction).toBe(false);
        expect(listFieldsOf(row({ status: 'SUBMITTED' }), IT).needsMyAction).toBe(true);
        expect(listFieldsOf(row({ status: 'AWAITING_USER_CONFIRMATION' }), { userId: 'req-1', role: UserRole.USER }).needsMyAction).toBe(true);
        expect(listFieldsOf(row({ status: 'AWAITING_USER_CONFIRMATION' }), IT).needsMyAction).toBe(false);
        expect(listFieldsOf(row({ kind: 'EFORM', status: 'DRAFT' }), { userId: 'req-1', role: UserRole.USER }).needsMyAction).toBe(true);
        expect(listFieldsOf(row({ kind: 'EFORM', status: 'DRAFT' }), IT).needsMyAction).toBe(false);
        expect(listFieldsOf(row({ status: 'COMPLETED' }), IT).needsMyAction).toBe(false);
    });
});

describe('loadFlowListFields', () => {
    it('ordinary tickets get null fields when no flow exists', async () => {
        const manager = { query: jest.fn(async () => []) };
        const map = await loadFlowListFields(manager as never, [{ id: 'a', ticketType: 'SERVICE' }, { id: 'b', ticketType: null }], IT);
        expect(manager.query).toHaveBeenCalledTimes(1);
        expect(map.get('a')).toEqual({
            requestKind: null, flowPhase: null, flowPhaseLabel: null,
            flowPhaseSince: null, installScheduledAt: null, flowPaused: false, needsMyAction: false,
        });
    });

    it('reads every request of the page in one batch and maps phaseSince + installScheduledAt', async () => {
        const past = new Date(Date.now() - 3 * 86_400_000).toISOString();
        const manager = {
            query: jest.fn(async (sql: string) => {
                if (sql.includes('request_flows')) return [
                    {
                        ticketId: 't-1', kind: 'HARDWARE', status: 'APPROVED', route: 'MANAGER', returnedReason: null,
                        managerId: 'm', gmId: null, requesterId: 'r', managerSigned: true, gmSigned: false, hasOpenSchedule: false,
                        hwApprovedAt: '2026-11-20T08:00:00.000Z', installScheduledAt: '2026-12-03T02:00:00.000Z',
                    },
                    {
                        ticketId: 't-2', kind: 'HARDWARE', status: 'INSTALLATION', route: 'NONE', returnedReason: null,
                        managerId: null, gmId: null, requesterId: 'r', managerSigned: false, gmSigned: false, hasOpenSchedule: true,
                        installScheduledAt: past, installScheduleStatus: 'CONFIRMED', installScheduleDeadline: past,
                    },
                    {
                        ticketId: 't-3', kind: 'HARDWARE', status: 'INSTALLATION', route: 'NONE', returnedReason: null,
                        managerId: null, gmId: null, requesterId: 'r', managerSigned: false, gmSigned: false, hasOpenSchedule: true,
                        installScheduledAt: past, installScheduleStatus: 'IN_PROGRESS', installScheduleDeadline: past,
                    },
                    {
                        ticketId: 't-4', kind: 'EFORM', status: 'CANCELLED', administrativeClosureReason: 'Bukti belum masuk',
                        route: null, returnedReason: null, managerId: null, gmId: null, requesterId: 'r',
                        managerSigned: false, gmSigned: false, hasOpenSchedule: false,
                    },
                ];
                return [];
            }),
        };
        const map = await loadFlowListFields(
            manager as never,
            [{ id: 't-1', ticketType: 'SERVICE' }, { id: 't-2', ticketType: 'SERVICE' }, { id: 't-3', ticketType: 'SERVICE' }, { id: 't-4', ticketType: 'EFORM_REQUEST' }],
            IT,
        );
        expect(manager.query).toHaveBeenCalledTimes(1);
        expect(map.get('t-1')).toMatchObject({
            requestKind: 'HARDWARE', flowPhase: 'procure', needsMyAction: true,
            flowPhaseSince: '2026-11-20T08:00:00.000Z', installScheduledAt: '2026-12-03T02:00:00.000Z',
        });
        expect(map.get('t-2')).toMatchObject({
            flowPhase: 'install', installScheduleMissed: true, needsMyAction: true,
        });
        expect(map.get('t-3')?.installScheduleMissed).toBeUndefined();
        expect(map.get('t-4')).toMatchObject({
            requestKind: 'EFORM',
            flowPhase: 'rejected',
            flowPhaseLabel: 'Ditutup tanpa pemberian akses',
            administrativeClosureReason: 'Bukti belum masuk',
        });
        expect(String(manager.query.mock.calls[0][0])).toContain('f."kadivId"');
        expect(String(manager.query.mock.calls[0][0])).toContain('f."signerRuleVersion"');
    });

    it('propagates signerRuleVersion for VPN_2027 E-Form rows and omits it on legacy rows', async () => {
        const manager = {
            query: jest.fn(async () => [
                {
                    ticketId: 't-new', kind: 'EFORM', formType: 'VPN', signerRuleVersion: 'VPN_2027',
                    status: 'AWAITING_SIGNED_UPLOAD', route: 'MANAGER_GM', returnedReason: null,
                    managerId: null, kadivId: 'k-1', gmId: 'g-1', requesterId: 'r',
                    managerSigned: false, gmSigned: false, hasOpenSchedule: false,
                },
                {
                    ticketId: 't-old', kind: 'EFORM', formType: 'VPN', signerRuleVersion: null,
                    status: 'AWAITING_SIGNED_UPLOAD', route: 'MANAGER_GM', returnedReason: null,
                    managerId: 'm-1', kadivId: null, gmId: 'g-1', requesterId: 'r',
                    managerSigned: false, gmSigned: false, hasOpenSchedule: false,
                },
            ]),
        };
        const map = await loadFlowListFields(manager as never, [{ id: 't-new' }, { id: 't-old' }], IT);
        expect(map.get('t-new')?.signerRuleVersion).toBe('VPN_2027');
        expect(map.get('t-old')?.signerRuleVersion).toBeUndefined();
    });
});
