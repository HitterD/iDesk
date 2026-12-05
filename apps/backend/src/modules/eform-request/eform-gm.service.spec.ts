import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetGmStepDto } from './dto/set-gm-step.dto';
import { EFormGmService } from './eform-gm.service';
import { EFormStatus, EFormType } from './entities';
import { UserRole } from '../users/enums/user-role.enum';
import { AuditAction } from '../audit/entities/audit-log.entity';

const ID = '0b6d3c4e-1111-4222-8333-444455556666';
const ICT = { role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: 'site-1' };
const SIGNATURE = 'data:image/png;base64,AA';

describe('EFormGmService', () => {
    let repo: any;
    let approvals: any;
    let signatures: any;
    let requests: any;
    let audit: any;
    let flows: { has: jest.Mock };
    let emit: jest.Mock;
    let service: EFormGmService;

    const load = (overrides: Record<string, unknown> = {}) => {
        const request = {
            id: ID, formType: EFormType.VPN, siteId: 'site-1', requesterId: 'u-req', status: EFormStatus.PENDING_GM,
            currentApproverId: 'gm-1', requiresGm: true, gmApproverId: 'gm-1', gmApprovedAt: null, ...overrides,
        };
        repo.findOne.mockResolvedValue(request);
        return request;
    };

    beforeEach(() => {
        repo = { findOne: jest.fn(), save: jest.fn(async (v: any) => v) };
        approvals = { update: jest.fn(), save: jest.fn(), findOne: jest.fn().mockResolvedValue(null), exists: jest.fn().mockResolvedValue(true), delete: jest.fn() };
        signatures = { save: jest.fn() };
        requests = { assertActiveUser: jest.fn() };
        audit = { logAsync: jest.fn() };
        flows = { has: jest.fn().mockResolvedValue(false) };
        emit = jest.fn();
        service = new EFormGmService(repo, approvals, signatures, requests, audit, { emit } as any, flows as any);
    });

    describe('approveByGm', () => {
        it('records the GM signature and hands the request to IT', async () => {
            load();
            const saved = await service.approveByGm(ID, 'gm-1', 'Pak GM', { action: 'APPROVE', signatureData: SIGNATURE });

            expect(saved).toMatchObject({ status: EFormStatus.PENDING_ICT, currentApproverId: null });
            expect(saved.gmApprovedAt).toBeInstanceOf(Date);
            expect(signatures.save).toHaveBeenCalledWith(expect.objectContaining({ signerId: 'gm-1', signerRole: 'GM' }));
            expect(approvals.update).toHaveBeenCalledWith(expect.objectContaining({ approverId: 'gm-1', role: 'GM' }), expect.objectContaining({ action: 'APPROVED' }));
            expect(emit).toHaveBeenCalledWith('eform.gm-approved', { request: saved, userId: 'gm-1', inApp: true });
        });

        it('lets the GM reject with a reason', async () => {
            load();
            const saved = await service.approveByGm(ID, 'gm-1', 'Pak GM', { action: 'REJECT', rejectionReason: 'Tidak perlu' } as any);

            expect(saved).toMatchObject({ status: EFormStatus.REJECTED, rejectionReason: 'Tidak perlu' });
            expect(emit).toHaveBeenCalledWith('eform.rejected', { request: saved, userId: 'gm-1' });
        });

        it('refuses anyone but the chosen GM', async () => {
            load();
            await expect(service.approveByGm(ID, 'someone', 'X', { action: 'APPROVE', signatureData: SIGNATURE })).rejects.toBeInstanceOf(ForbiddenException);
            expect(repo.save).not.toHaveBeenCalled();
        });

        it('refuses outside the GM step', async () => {
            load({ status: EFormStatus.PENDING_ICT });
            await expect(service.approveByGm(ID, 'gm-1', 'Pak GM', { action: 'APPROVE', signatureData: SIGNATURE })).rejects.toBeInstanceOf(BadRequestException);
        });

        it('refuses when the chosen GM became inactive before approving (#10)', async () => {
            load();
            requests.assertActiveUser.mockRejectedValueOnce(new BadRequestException('GM yang dipilih tidak ditemukan atau tidak aktif'));
            await expect(service.approveByGm(ID, 'gm-1', 'Pak GM', { action: 'APPROVE', signatureData: SIGNATURE })).rejects.toBeInstanceOf(BadRequestException);
            expect(repo.save).not.toHaveBeenCalled();
        });

        it('asks for a signature', async () => {
            load();
            await expect(service.approveByGm(ID, 'gm-1', 'Pak GM', { action: 'APPROVE' } as any)).rejects.toBeInstanceOf(BadRequestException);
            expect(repo.save).not.toHaveBeenCalled();
        });
    });

    describe('setGmStep', () => {
        it('is ICT only', async () => {
            load();
            await expect(service.setGmStep({ role: UserRole.USER, siteId: 'site-1' }, ID, 'u', { requiresGm: false })).rejects.toBeInstanceOf(ForbiddenException);
        });

        it('keeps ICT on its own site', async () => {
            load({ siteId: 'site-2' });
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: false })).rejects.toBeInstanceOf(ForbiddenException);
            expect(repo.save).not.toHaveBeenCalled();
        });

        it('sets the step before the manager without moving the request', async () => {
            load({ status: EFormStatus.PENDING_MANAGER, currentApproverId: 'mgr-1', requiresGm: false, gmApproverId: null });
            const saved = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-2' });

            expect(saved).toMatchObject({ status: EFormStatus.PENDING_MANAGER, currentApproverId: 'mgr-1', requiresGm: true, gmApproverId: 'gm-2' });
            expect(requests.assertActiveUser).toHaveBeenCalledWith('gm-2', 'u-req');
            expect(approvals.save).not.toHaveBeenCalled();
            expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ action: AuditAction.EFORM_GM_STEP_UPDATE }));
        });

        it('skips the GM while waiting on them, sending the request to IT', async () => {
            load();
            approvals.findOne.mockResolvedValue({ id: 'ap-1', approverId: 'gm-1' });
            const saved = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: false, gmApproverId: 'gm-1' });

            expect(saved).toMatchObject({ status: EFormStatus.PENDING_ICT, currentApproverId: null, requiresGm: false, gmApproverId: null });
            expect(approvals.delete).toHaveBeenCalledWith('ap-1');
        });

        it('adds the GM to a request already with IT and asks them', async () => {
            load({ formType: EFormType.WEBSITE, status: EFormStatus.PENDING_ICT, currentApproverId: null, requiresGm: false, gmApproverId: null });
            const saved = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-2' });

            expect(saved).toMatchObject({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-2' });
            expect(approvals.save).toHaveBeenCalledWith(expect.objectContaining({ approverId: 'gm-2', role: 'GM', action: 'PENDING' }));
            expect(emit).toHaveBeenCalledWith('eform.gm-requested', { request: saved, gmId: 'gm-2' });
        });

        it('swaps the GM: the old pending approval goes, the new GM is asked', async () => {
            load();
            approvals.findOne.mockResolvedValue({ id: 'ap-1', approverId: 'gm-1' });
            const saved = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-2' });

            expect(saved).toMatchObject({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-2' });
            expect(approvals.delete).toHaveBeenCalledWith('ap-1');
            expect(approvals.save).toHaveBeenCalledWith(expect.objectContaining({ approverId: 'gm-2' }));
        });

        it('rejects enabling GM step without an active GM approver on IN_APP instead of leaving PENDING_GM/null (#10)', async () => {
            load();
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: null })).rejects.toBeInstanceOf(BadRequestException);
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true })).rejects.toBeInstanceOf(BadRequestException);
            expect(repo.save).not.toHaveBeenCalled();
        });

        it('rejects gm-step changes on PAPER_UPLOAD requests so paper TTD flow stays untouched', async () => {
            load({ approvalMode: 'PAPER_UPLOAD', status: EFormStatus.AWAITING_SIGNED_UPLOAD });
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-2' })).rejects.toBeInstanceOf(BadRequestException);
            expect(repo.save).not.toHaveBeenCalled();
        });

        it('does not re-ask the same GM', async () => {
            load();
            approvals.findOne.mockResolvedValue({ id: 'ap-1', approverId: 'gm-1' });
            await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-1' });

            expect(approvals.delete).not.toHaveBeenCalled();
            expect(approvals.save).not.toHaveBeenCalled();
            expect(emit).not.toHaveBeenCalled();
        });

        it('cannot ask the GM again once they approved', async () => {
            load({ status: EFormStatus.PENDING_ICT, currentApproverId: null, gmApprovedAt: new Date() });
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-2' })).rejects.toBeInstanceOf(BadRequestException);
        });

        it('recovers a PENDING_REVIEW request after manager approved when GM became inactive (assigns active GM or skips GM)', async () => {
            load({ status: EFormStatus.PENDING_REVIEW, currentApproverId: null, requiresGm: true, gmApproverId: null });
            const assigned = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-active' });
            expect(assigned).toMatchObject({ status: EFormStatus.PENDING_GM, currentApproverId: 'gm-active', requiresGm: true, gmApproverId: 'gm-active' });
            expect(approvals.save).toHaveBeenCalledWith(expect.objectContaining({ approverId: 'gm-active', role: 'GM', action: 'PENDING' }));
            expect(emit).toHaveBeenCalledWith('eform.gm-requested', { request: assigned, gmId: 'gm-active' });

            load({ status: EFormStatus.PENDING_REVIEW, currentApproverId: null, requiresGm: true, gmApproverId: null });
            const skipped = await service.setGmStep(ICT, ID, 'u-ict', { requiresGm: false, gmApproverId: null });
            expect(skipped).toMatchObject({ status: EFormStatus.PENDING_ICT, currentApproverId: null, requiresGm: false, gmApproverId: null });
        });

        it('blocks PENDING_REVIEW recovery without prior manager approval, ticket-linked flow, or cross-site ICT', async () => {
            load({ status: EFormStatus.PENDING_REVIEW, currentApproverId: null, gmApproverId: null });
            approvals.exists.mockResolvedValueOnce(false);
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-active' })).rejects.toBeInstanceOf(BadRequestException);

            flows.has.mockResolvedValueOnce(true);
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-active' })).rejects.toBeInstanceOf(ConflictException);

            load({ siteId: 'site-2', status: EFormStatus.PENDING_REVIEW, currentApproverId: null, gmApproverId: null });
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: true, gmApproverId: 'gm-active' })).rejects.toBeInstanceOf(ForbiddenException);
        });

        it.each([EFormStatus.CONFIRMED, EFormStatus.REJECTED, EFormStatus.DRAFT])('is closed once %s', async (status) => {
            load({ status });
            await expect(service.setGmStep(ICT, ID, 'u-ict', { requiresGm: false })).rejects.toBeInstanceOf(BadRequestException);
        });
    });

    describe('SetGmStepDto validation (#10)', () => {
        const errorsOf = async (raw: Record<string, unknown>) =>
            (await validate(plainToInstance(SetGmStepDto, raw), { whitelist: true, forbidNonWhitelisted: true })).length;

        it('rejects requiresGm: true with null or missing gmApproverId and allows turning GM off cleanly', async () => {
            expect(await errorsOf({ requiresGm: true, gmApproverId: null })).toBeGreaterThan(0);
            expect(await errorsOf({ requiresGm: true })).toBeGreaterThan(0);
            expect(await errorsOf({ requiresGm: true, gmApproverId: ID })).toBe(0);
            expect(await errorsOf({ requiresGm: false, gmApproverId: null })).toBe(0);
            expect(await errorsOf({ requiresGm: false })).toBe(0);
        });
    });
});
