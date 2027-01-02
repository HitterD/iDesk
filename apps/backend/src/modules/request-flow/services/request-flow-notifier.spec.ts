import { UserRole } from '../../users/enums/user-role.enum';
import { RequestFlowNotifier } from './request-flow-notifier';
import type { FlowContext } from './request-flow-reader';

const ctx = (version = 3): FlowContext => ({
    flow: { id: 'flow-1', documentVersion: version } as never, ticket: { id: 't-1', ticketNumber: '221126-QC-0035' } as never,
    kind: 'EFORM', requesterId: 'req-1', requesterName: 'Leony', number: 'F/ICT/04/0120',
} as unknown as FlowContext);

function setup(alreadyStored = false) {
    const notifications = { send: jest.fn(async () => ({ id: 'n' })) };
    const mail = { send: jest.fn(async () => undefined) };
    const users = { findOne: jest.fn(async () => ({ id: 'u', email: 'a@b.c' })), manager: { exists: jest.fn(async () => alreadyStored) } };
    return { notifier: new RequestFlowNotifier(notifications as never, mail as never, users as never), notifications, mail };
}

describe('RequestFlowNotifier dedupe', () => {
    it('the same notice of the same document version has the same notification id, a new version a new one', async () => {
        const { notifier, notifications } = setup();
        await notifier.tellRequester(ctx(3), 'Akses siap dicoba', 'x');
        await notifier.tellRequester(ctx(3), 'Akses siap dicoba', 'x');
        await notifier.tellRequester(ctx(4), 'Akses siap dicoba', 'x');
        const ids = notifications.send.mock.calls.map((c: any[]) => c[0].id);
        expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
        expect(ids[0]).toBe(ids[1]);
        expect(ids[2]).not.toBe(ids[0]);
    });

    it('different recipients get different ids', async () => {
        const { notifier, notifications } = setup();
        await notifier.tellUser(ctx(), 'u-1', 'Kembali ke IT', 'x');
        await notifier.tellUser(ctx(), 'u-2', 'Kembali ke IT', 'x');
        const ids = notifications.send.mock.calls.map((c: any[]) => c[0].id);
        expect(ids[0]).not.toBe(ids[1]);
    });

    it('a retry of a notice already stored sends no second email', async () => {
        const { notifier, mail } = setup(true);
        await notifier.tellRequester(ctx(), 'Akses siap dicoba', 'x');
        expect(mail.send).not.toHaveBeenCalled();
    });

    it('a first notice sends the email once', async () => {
        const { notifier, mail } = setup(false);
        await notifier.tellRequester(ctx(), 'Akses siap dicoba', 'x');
        expect(mail.send).toHaveBeenCalledTimes(1);
    });
});

describe('RequestFlowNotifier reminders', () => {
    const ids = (notifications: { send: jest.Mock }) => notifications.send.mock.calls.map((c: any[]) => c[0].id);

    it('a second reminder on the same document version is a new notice, not swallowed as a repeat', async () => {
        const { notifier, notifications } = setup();
        let clock = Date.parse('2026-11-23T08:00:00Z');
        notifier.now = () => clock;
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1', true);
        clock += 60 * 60 * 1000;
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1', true);
        const sent = ids(notifications);
        expect(sent).toHaveLength(2);
        expect(sent[0]).not.toBe(sent[1]);
    });

    it('a retry of the same reminder moments later is still one notice', async () => {
        const { notifier, notifications } = setup();
        const clock = Date.parse('2026-11-23T08:00:00Z');
        notifier.now = () => clock;
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1', true);
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1', true);
        const sent = ids(notifications);
        expect(sent[0]).toBe(sent[1]);
    });

    it('the first (non-reminder) request for a signature is unaffected by time', async () => {
        const { notifier, notifications } = setup();
        notifier.now = () => 1;
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1');
        notifier.now = () => 9_999_999_999;
        await notifier.askApprover(ctx(), 'MANAGER', 'mgr-1');
        const sent = ids(notifications);
        expect(sent[0]).toBe(sent[1]);
    });

    it('VPN_2027 names Kadep instead of generic Atasan while legacy VPN keeps its old title', async () => {
        const { notifier, notifications } = setup();
        const vpn2027 = {
            ...ctx(),
            eform: { formType: 'VPN' },
            flow: { id: 'flow-1', documentVersion: 1, signerRuleVersion: 'VPN_2027' },
        } as unknown as FlowContext;
        await notifier.askApprover(vpn2027, 'MANAGER', 'mgr-1');
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Persetujuan Kadep Diperlukan',
        }));

        const legacyVpn = {
            ...ctx(),
            eform: { formType: 'VPN' },
            flow: { id: 'flow-1', documentVersion: 1, signerRuleVersion: null },
        } as unknown as FlowContext;
        notifications.send.mockClear();
        await notifier.askApprover(legacyVpn, 'MANAGER', 'mgr-1');
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Persetujuan Diperlukan',
        }));
    });
});

describe('RequestFlowNotifier.tellIctOnIssue', () => {
    const withTicket = (ticket: object): FlowContext => ({ ...ctx(), ticket: { id: 't-1', ticketNumber: '221126-QC-0035', siteId: 'site-1', ...ticket } } as unknown as FlowContext);
    const recipients = (notifications: { send: jest.Mock }) => notifications.send.mock.calls.map((c: any[]) => c[0].userId);

    it('tells the assignee what the requester reported, with an existing notification type', async () => {
        const { notifier, notifications } = setup();
        await notifier.tellIctOnIssue(withTicket({ assignedToId: 'it-1' }), 'req-1', 'Password salah');
        expect(notifications.send).toHaveBeenCalledTimes(1);
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'it-1', type: 'TICKET_UPDATED', title: 'Akses belum berfungsi', message: '221126-QC-0035 (Leony): Password salah',
        }));
    });

    it('reaches the site ICT when nobody holds the ticket, and never the person who reported it', async () => {
        const { notifier, notifications } = setup();
        const findStaffAtSite = jest.fn(async () => [{ id: 'it-1' }, { id: 'it-2' }]);
        Object.assign(notifications, { findStaffAtSite });
        await notifier.tellIctOnIssue(withTicket({ assignedToId: null }), 'req-1', 'Password salah');
        expect(findStaffAtSite).toHaveBeenCalledWith(expect.any(Array), 'site-1', ['req-1']);
        expect(recipients(notifications)).toEqual(['it-1', 'it-2']);
        notifications.send.mockClear();
        await notifier.tellIctOnIssue(withTicket({ assignedToId: 'it-1' }), 'it-1', 'Password salah');
        expect(notifications.send).not.toHaveBeenCalled();
    });
});

describe('RequestFlowNotifier.tellCreatedOnBehalf', () => {
    it('sends an in-app notification to the target requester with their portal link', async () => {
        const { notifier, notifications } = setup();
        await notifier.tellCreatedOnBehalf({
            ticketId: 't-del',
            ticketNumber: '020127-SLS-0001',
            title: 'Akses VPN',
            requesterId: 'req-target',
            requesterRole: UserRole.USER,
            creatorName: 'Nadia Kusuma',
            needsSignedForm: true,
        });
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'req-target',
            type: 'TICKET_UPDATED',
            title: 'E-Form dibuatkan untuk Anda',
            message: expect.stringContaining('Nadia Kusuma'),
            ticketId: 't-del',
            link: '/client/tickets/t-del',
        }));

        notifications.send.mockClear();
        await notifier.tellCreatedOnBehalf({
            ticketId: 't-del-2',
            ticketNumber: '020127-SLS-0002',
            title: 'Akses VPN',
            requesterId: 'mgr-target',
            requesterRole: UserRole.MANAGER,
            creatorName: 'Nadia Kusuma',
            needsSignedForm: false,
        });
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'mgr-target',
            link: '/tickets/t-del-2',
        }));
    });
});

describe('RequestFlowNotifier NAS draft handover', () => {
    it('tellNasDraftReady sends in-app notice, email, and refreshes requester action items', async () => {
        const { notifier, notifications, mail } = setup();
        const emitActionItemsRefresh = jest.fn();
        Object.assign(notifications, { emitActionItemsRefresh });
        await notifier.tellNasDraftReady({
            ticketId: 't-nas',
            ticketNumber: '020127-QC-0010',
            eformRequestId: 'ef-nas',
            requesterId: 'req-target',
            requesterRole: UserRole.USER,
            creatorName: 'Nadia Kusuma',
        });
        expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'req-target',
            type: 'TICKET_UPDATED',
            title: 'Draf Synology NAS menunggu Anda',
            message: expect.stringContaining('Nadia Kusuma'),
            ticketId: 't-nas',
            link: '/client/tickets/t-nas',
        }));
        expect(mail.send).toHaveBeenCalledTimes(1);
        expect(emitActionItemsRefresh).toHaveBeenCalledWith('req-target', 'EFORM', 'ef-nas');
    });

    it('tellIctOnNasSubmitted notifies site ICT staff when unassigned and excludes requester', async () => {
        const { notifier, notifications } = setup();
        const findStaffAtSite = jest.fn(async () => [{ id: 'it-1' }, { id: 'it-2' }]);
        Object.assign(notifications, { findStaffAtSite });
        const nasCtx = { ...ctx(), ticket: { id: 't-nas', ticketNumber: '020127-QC-0010', siteId: 'site-1', assignedToId: null } } as unknown as FlowContext;
        await notifier.tellIctOnNasSubmitted(nasCtx, 'req-1');
        expect(findStaffAtSite).toHaveBeenCalledWith(expect.any(Array), 'site-1', ['req-1']);
        expect(notifications.send).toHaveBeenCalledTimes(2);
    });
});
