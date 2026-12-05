import { EFormApproval } from '../../eform-request/entities/eform-approval.entity';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { RequestFlow } from '../entities/request-flow.entity';
import { RequestFlowReader } from './request-flow-reader';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';

function readerWith(opts: { flow: Partial<RequestFlow>; eform: Partial<EFormRequest>; gmUser?: { id: string; isActive: boolean } | null }) {
    const manager = {
        findOne: jest.fn(async (entity: unknown) => {
            if (entity === RequestFlow) return { id: 'flow-1', ticketId: TID, kind: 'EFORM', eformRequestId: 'ef-1', route: 'MANAGER_GM', managerId: 'mgr-1', gmId: 'gm-1', returnedReason: null, ...opts.flow };
            if (entity === Ticket) return { id: TID, siteId: 'site-1', ticketNumber: '011226-GEN-0001' };
            if (entity === EFormRequest) return {
                id: 'ef-1', requesterId: 'req-1', requesterName: 'Andi', formType: EFormType.VPN, documentNumber: 'F/ICT/04/0001',
                status: EFormStatus.PENDING_GM, requiresGm: true, gmApproverId: 'gm-1', currentApproverId: 'gm-1', ...opts.eform,
            };
            if (entity === User) return opts.gmUser === undefined ? { id: 'gm-1', isActive: true } : opts.gmUser;
            return null;
        }),
        find: jest.fn(async (entity: unknown) => {
            if (entity === EFormApproval) return [{ eformRequestId: 'ef-1', role: 'MANAGER', action: 'APPROVED', actionAt: new Date() }];
            return [];
        }),
    };
    return new RequestFlowReader({ manager } as never);
}

describe('RequestFlowReader active GM check (#10)', () => {
    it('keeps active GM in approval phase as current approver', async () => {
        const ctx = await readerWith({ flow: { gmId: 'gm-1' }, eform: {} }).load(TID);
        expect(ctx.phase).toBe('approval');
        expect(ctx.step).toBe('GM');
        expect(ctx.approverId).toBe('gm-1');
    });

    it('redirects PENDING_GM to review when GM account is inactive (#10)', async () => {
        const ctx = await readerWith({
            flow: { gmId: 'gm-1' },
            eform: { gmApproverId: 'gm-1', currentApproverId: 'gm-1' },
            gmUser: { id: 'gm-1', isActive: false },
        }).load(TID);
        expect(ctx.phase).toBe('review');
        expect(ctx.step).toBeNull();
        expect(ctx.approverId).toBeNull();
    });

    it('redirects PENDING_GM to review when GM account was deleted or missing (#10)', async () => {
        const ctx = await readerWith({ flow: { gmId: 'gm-gone' }, eform: {}, gmUser: null }).load(TID);
        expect(ctx.phase).toBe('review');
        expect(ctx.step).toBeNull();
        expect(ctx.approverId).toBeNull();
    });
});
