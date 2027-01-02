import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { EFormRequest, EFormStatus, EFormType } from '../../eform-request/entities/eform-request.entity';
import { EFormSignature } from '../../eform-request/entities/eform-signature.entity';
import { Ticket } from '../../ticketing/entities/ticket.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { NasDraftService } from './nas-draft.service';
import type { FlowContext } from './request-flow-reader';

const TID = '0b6d3c4e-1111-4222-8333-444455556677';
const REQ_ID = '22222222-3333-4444-8555-666666666666';
const CREATOR_ID = '11111111-2222-4333-8444-555555555555';
const OTHER_ID = '33333333-4444-4555-8666-777777777777';
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeCtx(overEform: Partial<EFormRequest> = {}, overTicket: Record<string, unknown> = {}): FlowContext {
    return {
        flow: { id: 'flow-1', ticketId: TID, kind: 'EFORM', eformRequestId: 'ef-1', route: 'NONE', documentVersion: 1 },
        ticket: { id: TID, ticketNumber: '020127-QC-0010', siteId: 'site-1', createdById: CREATOR_ID, status: 'IN_PROGRESS', ...overTicket },
        kind: 'EFORM',
        requesterId: REQ_ID,
        requesterName: 'Rina Kirana',
        number: '',
        hardware: null,
        eform: {
            id: 'ef-1',
            formType: EFormType.SYNOLOGY_NAS,
            status: EFormStatus.DRAFT,
            approvalMode: 'IN_APP',
            requesterId: REQ_ID,
            requesterName: 'Rina Kirana',
            proposedById: CREATOR_ID,
            sourceTicketId: TID,
            termsAccepted: false,
            documentNumber: null,
            submittedAt: null,
            formData: { alasan: 'Akses folder QC' },
            ...overEform,
        },
        signed: { manager: false, gm: false },
        phase: 'other',
        step: null,
        approverId: null,
    } as unknown as FlowContext;
}

function setup(ctx = makeCtx(), lockedCtx: FlowContext = ctx) {
    const manager = {
        query: jest.fn(async () => [{ maxSeq: '4' }]),
        update: jest.fn(async () => undefined),
        create: jest.fn((_e: unknown, v: any) => ({ ...v })),
        save: jest.fn(async (_e: unknown, v: any) => ({ id: 'sig-1', ...v })),
    };
    const dataSource = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
    const reader = {
        load: jest.fn(async (_id: string, _mgr?: any, lock?: boolean) => (lock ? lockedCtx : ctx)),
    };
    const documents = { bump: jest.fn(async () => 2) };
    const publish = jest.fn(async () => undefined);
    const stepper = { tellWithin: jest.fn(async () => publish) };
    const notifications = { emitActionItemsRefresh: jest.fn() };
    const userSignatures = {
        prepareSigningSnapshot: jest.fn(async () => ({ signatureData: SIG, source: 'draw' as const, shouldSaveForNext: true })),
        commitSavedSignatureIfRequested: jest.fn(async () => true),
    };
    const jobs = { enqueueWith: jest.fn(async () => 'job-1'), run: jest.fn(async () => undefined) };
    const service = new NasDraftService(
        dataSource as never,
        reader as never,
        documents as never,
        stepper as never,
        jobs as never,
        notifications as never,
        userSignatures as never,
    );
    return { service, jobs, manager, reader, documents, stepper, publish, notifications, userSignatures };
}

const actor = (userId: string, role: UserRole) => ({ userId, role, siteId: 'site-1', fullName: 'Actor' });

describe('NasDraftService.submit', () => {
    it('lets the requester accept terms, sign, and submit the draft into normal PENDING_REVIEW flow', async () => {
        const env = setup();
        const result = await env.service.submit(
            actor(REQ_ID, UserRole.USER),
            TID,
            { termsAccepted: true, documentVersion: 1, signatureData: SIG, signatureSource: 'draw', saveForNext: true },
        );

        expect(result).toEqual({ status: EFormStatus.PENDING_REVIEW, documentNumber: 'F/ICT/04-NAS/0005', version: 2 });
        expect(env.manager.update).toHaveBeenCalledWith(EFormRequest, { id: 'ef-1' }, expect.objectContaining({
            status: EFormStatus.PENDING_REVIEW,
            termsAccepted: true,
            documentNumber: 'F/ICT/04-NAS/0005',
            submittedAt: expect.any(Date),
        }));
        expect(env.manager.save).toHaveBeenCalledWith(EFormSignature, expect.objectContaining({
            eformRequestId: 'ef-1',
            signerId: REQ_ID,
            signerName: 'Rina Kirana',
            signerRole: 'REQUESTER',
            signatureData: SIG,
            how: 'digital',
        }));
        expect(env.documents.bump).toHaveBeenCalledWith('flow-1', 'DIG', expect.stringContaining('pemohon'), REQ_ID, env.manager);
        expect(env.stepper.tellWithin).toHaveBeenCalledWith(env.manager, expect.anything(), expect.objectContaining({
            actorId: REQ_ID,
            phase: 'SUBMITTED',
            signatureSource: 'draw',
            savedForNext: true,
        }));
        expect(env.publish).toHaveBeenCalledTimes(1);
        expect(env.userSignatures.commitSavedSignatureIfRequested).toHaveBeenCalledWith(expect.objectContaining({
            userId: REQ_ID,
            signatureData: SIG,
            shouldSaveForNext: true,
        }));
        expect(env.notifications.emitActionItemsRefresh).toHaveBeenCalledWith(REQ_ID, 'EFORM', 'ef-1');
        // The job is stored with the submit's own manager (same transaction) and run after it.
        expect(env.jobs.enqueueWith).toHaveBeenCalledWith(env.manager, expect.objectContaining({ requesterId: REQ_ID }));
        expect(env.jobs.run).toHaveBeenCalledWith('job-1');
        // Only now does the ticket itself carry the reason.
        expect(env.manager.update).toHaveBeenCalledWith(Ticket, { id: TID }, { description: 'Akses folder QC' });
    });

    it('does not sign a draft that changed after the requester opened it', async () => {
        const env = setup();
        await expect(env.service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 0, signatureData: SIG }))
            .rejects.toThrow('diubah');
        expect(env.manager.update).not.toHaveBeenCalled();
        expect(env.jobs.enqueueWith).not.toHaveBeenCalled();
    });

    it.each(['CANCELLED', 'RESOLVED', 'CLOSED'])('does not submit a draft on a %s ticket', async (status) => {
        const env = setup(makeCtx({}, { status }));
        await expect(env.service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(ConflictException);
        expect(env.manager.update).not.toHaveBeenCalled();
    });

    it.each([
        ['creator ADMIN', CREATOR_ID, UserRole.ADMIN],
        ['creator OPS', CREATOR_ID, UserRole.AGENT_OPERATIONAL_SUPPORT],
        ['same-site AGENT', OTHER_ID, UserRole.AGENT],
        ['same-site AGENT_ADMIN', OTHER_ID, UserRole.AGENT_ADMIN],
        ['MANAGER', OTHER_ID, UserRole.MANAGER],
        ['other USER', OTHER_ID, UserRole.USER],
    ])('rejects %s with 403 and never reads signature or writes to DB', async (_label, userId, role) => {
        const env = setup();
        await expect(env.service.submit(
            actor(userId, role),
            TID,
            { termsAccepted: true, documentVersion: 1, signatureData: SIG },
        )).rejects.toBeInstanceOf(ForbiddenException);
        expect(env.userSignatures.prepareSigningSnapshot).not.toHaveBeenCalled();
        expect(env.manager.update).not.toHaveBeenCalled();
        expect(env.jobs.run).not.toHaveBeenCalled();
    });

    it('rejects non-SYNOLOGY_NAS, non-DRAFT, non-delegated draft, and concurrent double-submit with 409', async () => {
        await expect(setup(makeCtx({ formType: EFormType.VPN })).service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(ConflictException);
        await expect(setup(makeCtx({ status: EFormStatus.PENDING_REVIEW })).service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(ConflictException);
        await expect(setup(makeCtx({ proposedById: null })).service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(ConflictException);
        await expect(setup(makeCtx(), makeCtx({ status: EFormStatus.PENDING_REVIEW })).service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects missing terms acceptance and invalid ticket UUID with 400', async () => {
        const env = setup();
        await expect(env.service.submit(actor(REQ_ID, UserRole.USER), TID, { termsAccepted: false, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(env.service.submit(actor(REQ_ID, UserRole.USER), 'not-a-uuid', { termsAccepted: true, documentVersion: 1, signatureData: SIG }))
            .rejects.toBeInstanceOf(BadRequestException);
    });
});
