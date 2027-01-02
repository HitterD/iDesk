import { ROLES_KEY } from '../../../shared/core/decorators/roles.decorator';
import { UserRole } from '../../users/enums/user-role.enum';
import { REQUEST_PROCESSOR_ROLES } from '../domain/request-roles';
import { RequestFlowController } from './request-flow.controller';

describe('RequestFlowController roles', () => {
    const rolesOf = (method: keyof RequestFlowController) => Reflect.getMetadata(ROLES_KEY, RequestFlowController.prototype[method]) as UserRole[];

    it('install-done is limited to the request processor roles', () => {
        expect(rolesOf('installDone')).toEqual([...REQUEST_PROCESSOR_ROLES]);
        expect(rolesOf('installDone')).not.toContain(UserRole.USER);
        expect(rolesOf('installDone')).not.toContain(UserRole.MANAGER);
    });

    it.each(['fulfill', 'documentNumber'] as const)('%s is processor-only', (method) => {
        expect(rolesOf(method)).toEqual([...REQUEST_PROCESSOR_ROLES]);
    });

    it('submitNasDraft is open to every signed-in role; ownership is enforced in NasDraftService', () => {
        expect(rolesOf('submitNasDraft')).toEqual(Object.values(UserRole));
    });

    it('confirm and credentials are open to every signed-in role; the service decides', () => {
        expect(rolesOf('confirm')).toEqual(Object.values(UserRole));
        expect(rolesOf('credentials')).toEqual(Object.values(UserRole));
    });

    it.each(['centerSchedule', 'centerAccess', 'centerSummary', 'centerRemind', 'centerRevoke'] as const)('%s is processor-only', (method) => {
        expect(rolesOf(method)).toEqual([...REQUEST_PROCESSOR_ROLES]);
    });

    it('reject is for IT only; cancel is open to every role and the service decides (requester or IT)', () => {
        expect(rolesOf('rejectByIt')).toEqual([...REQUEST_PROCESSOR_ROLES]);
        expect(rolesOf('cancel')).toEqual(Object.values(UserRole));
    });

    it('by-legacy is open to every signed-in role; the service checks who may open the ticket', () => {
        expect(rolesOf('byLegacy')).toEqual(Object.values(UserRole));
    });

    it('my-access is open to every signed-in role', () => {
        expect(rolesOf('myAccess')).toEqual(Object.values(UserRole));
    });

    it('approval history is open to every signed-in role; the service returns only my own signatures', () => {
        expect(rolesOf('approvalHistory')).toEqual(Object.values(UserRole));
    });

    it('approvals is open to every signed-in role; only the flow approvers get rows', () => {
        expect(rolesOf('approvals')).toEqual(Object.values(UserRole));
    });

    it('static routes are declared before the :ticketId routes so they are not swallowed by them', () => {
        const names = Object.getOwnPropertyNames(RequestFlowController.prototype);
        const path = (m: string) => Reflect.getMetadata('path', RequestFlowController.prototype[m as keyof RequestFlowController]) as string;
        const firstParam = names.findIndex((n) => String(path(n)).startsWith(':ticketId'));
        for (const m of ['approvals', 'approvalHistory', 'byLegacy', 'myAccess', 'centerSchedule', 'centerAccess', 'centerSummary']) {
            expect(names.indexOf(m)).toBeLessThan(firstParam);
        }
    });

    it.each(['editItems', 'procure', 'arrivals', 'review', 'previewFinalDocument', 'repairFinalDocument'] as const)('%s stays processor-only too', (method) => {
        expect(rolesOf(method)).toEqual([...REQUEST_PROCESSOR_ROLES]);
    });

    it('downloadSignedFormFile serves PDF without sandbox CSP and images with sandbox CSP, both with nosniff', async () => {
        const getFile = jest.fn()
            .mockResolvedValueOnce({ path: '/tmp/safe.pdf', fileName: 'form.pdf', mimeType: 'application/pdf' })
            .mockResolvedValueOnce({ path: '/tmp/safe.jpg', fileName: 'scan.jpg', mimeType: 'image/jpeg' });
        const ctrl = new RequestFlowController(
            null as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, { getFile } as never, null as never, null as never, null as never, null as never,
        );
        const res = { set: jest.fn(), sendFile: jest.fn(), headersSent: false };
        const req = { user: { userId: 'u-1', role: UserRole.USER, siteId: 's-1' } as any };

        await ctrl.downloadSignedFormFile(req, 't-1', 'up-1', 'f-1', undefined, res as any);
        expect(res.set).toHaveBeenNthCalledWith(1, expect.objectContaining({
            'Content-Type': 'application/pdf',
            'Content-Security-Policy': "default-src 'none'",
            'X-Content-Type-Options': 'nosniff',
        }));
        expect(res.sendFile).toHaveBeenNthCalledWith(1, '/tmp/safe.pdf', expect.any(Function));

        await ctrl.downloadSignedFormFile(req, 't-1', 'up-1', 'f-2', undefined, res as any);
        expect(res.set).toHaveBeenNthCalledWith(2, expect.objectContaining({
            'Content-Type': 'image/jpeg',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'X-Content-Type-Options': 'nosniff',
        }));
        expect(res.sendFile).toHaveBeenNthCalledWith(2, '/tmp/safe.jpg', expect.any(Function));
    });

    it('approverOptions and ticketApproverOptions return a plain array and expose truncation via X-Approver-Truncated header', async () => {
        const items = [{ id: 'u-1', fullName: 'Willy Hartono', jobTitle: 'GM ICT', department: 'ICT', site: 'JTB' }];
        const approverDirectory = {
            search: jest.fn().mockResolvedValueOnce({ items, truncated: true }),
            searchForRequester: jest.fn().mockResolvedValueOnce({ items, truncated: true }),
            searchForTicket: jest.fn().mockResolvedValueOnce({ items, truncated: false }),
        };
        const ctrl = new RequestFlowController(
            null as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, null as never, approverDirectory as never, null as never, null as never, null as never,
        );
        const res = { setHeader: jest.fn() };
        const req = { user: { userId: 'u-me', role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-krw' } as any };

        const first = await ctrl.approverOptions(req, 'gm', '22222222-3333-4444-8555-666666666666', res as any);
        expect(first).toEqual(items);
        expect(approverDirectory.searchForRequester).toHaveBeenCalledWith(req.user, 'gm', '22222222-3333-4444-8555-666666666666');
        expect(res.setHeader).toHaveBeenNthCalledWith(1, 'X-Approver-Truncated', 'true');

        const second = await ctrl.ticketApproverOptions(req, 't-1', 'gm', res as any);
        expect(second).toEqual(items);
        expect(res.setHeader).toHaveBeenNthCalledWith(2, 'X-Approver-Truncated', 'false');
    });

    it('signerPolicy forwards req.user and optional requesterId to RequestFlowService', async () => {
        const flows = { signerPolicy: jest.fn().mockResolvedValue({ policy: 'GM_ONLY' }) };
        const ctrl = new RequestFlowController(
            flows as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, null as never, null as never,
            null as never, null as never, null as never, null as never, null as never, null as never, null as never, null as never,
        );
        const req = { user: { userId: 'u-me', role: UserRole.ADMIN, siteId: 'site-1' } as any };
        await ctrl.signerPolicy(req, '22222222-3333-4444-8555-666666666666');
        expect(flows.signerPolicy).toHaveBeenCalledWith(req.user, '22222222-3333-4444-8555-666666666666');
    });
});
