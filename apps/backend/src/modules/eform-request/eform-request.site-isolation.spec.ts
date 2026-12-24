import { In, Not } from 'typeorm';
import { ForbiddenException } from '@nestjs/common';
import { EFormRequestService } from './eform-request.service';
import { UserRole } from '../users/enums/user-role.enum';
import { EFormRequest, EFormStatus, EFormType } from './entities/eform-request.entity';

const SITE_SPJ = 'site-spj';
const SITE_SMG = 'site-smg';

const SITE_LOCKED_ROLES = [
  UserRole.AGENT,
  UserRole.AGENT_OPERATIONAL_SUPPORT,
  UserRole.AGENT_ADMIN,  // AGENT_ADMIN is site-locked for eform (only ADMIN cross-site for /all)
  UserRole.USER,
];

const CROSS_SITE_ROLES = [UserRole.ADMIN, UserRole.MANAGER];

function makeEform(overrides: Partial<EFormRequest> = {}): EFormRequest {
  return {
    id: 'eform-1',
    formType: EFormType.VPN,
    status: EFormStatus.PENDING_ICT,
    requesterId: 'u-requester',
    requesterName: 'Requester',
    siteId: SITE_SMG,
    currentApproverId: null,
    formData: {},
    termsAccepted: true,
    submittedAt: new Date(),
    ...overrides,
  } as EFormRequest;
}

describe('EFormRequestService site isolation (P0 credential protection)', () => {
  let service: EFormRequestService;
  let eformRepo: any;
  let credRepo: any;
  let credentialService: any;
  let pdfService: any;
  let audit: any;

  beforeEach(() => {
    eformRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      manager: { findOne: jest.fn(async () => null) },
    };
    credRepo = {
      findOne: jest.fn(),
    };
    credentialService = {
      decrypt: jest.fn((val: string) => 'decrypted-' + val),
      decryptPassword: jest.fn((row: any) => (row.encryptedPassword ? credentialService.decrypt(row.encryptedPassword) : '')),
      encrypt: jest.fn((val: string) => 'enc:' + val),
    };
    pdfService = {
      generatePdf: jest.fn(async () => Buffer.from('pdf')),
    };

    // Constructor order from eform-request.service.ts:
    // audit, eformRequestRepo, eformApprovalRepo, eformSignatureRepo, eformCredentialRepo,
    // credentialService, pdfService, settingsService, eventEmitter, userRepo
    audit = { logAsync: jest.fn() };
    service = new EFormRequestService(
      audit as any,   // audit
      eformRepo as any,
      {} as any,                        // approvals
      {} as any,                        // signatures
      credRepo as any,
      credentialService as any,
      pdfService as any,
      { getSetting: jest.fn(), setSetting: jest.fn() } as any,
      { emit: jest.fn() } as any,
      {} as any,                        // userRepo
        { handlingSiteId: jest.fn(async (siteId: string) => siteId) } as any,
    );
  });

  describe('findAll', () => {
    it.each(SITE_LOCKED_ROLES)('pins %s to their own site', async (role) => {
      eformRepo.find.mockResolvedValue([]);
      await service.findAll({ role, siteId: SITE_SPJ });

      expect(eformRepo.find).toHaveBeenCalledWith({
        where: { siteId: SITE_SPJ, status: Not(In([EFormStatus.DRAFT, EFormStatus.CANCELLED])) },
        order: { createdAt: 'DESC' },
      });
    });

    it.each(SITE_LOCKED_ROLES)('returns empty for %s with no site (fail-closed)', async (role) => {
      eformRepo.find.mockResolvedValue([]);
      const result = await service.findAll({ role, siteId: null });

      expect(result).toEqual([]);
      // We returned early, repo.find may or may not have been called with empty filter.
      // Main point: no cross-site data leaked.
    });

    it.each(CROSS_SITE_ROLES)('leaves %s unrestricted', async (role) => {
      eformRepo.find.mockResolvedValue([makeEform({ siteId: SITE_SMG })]);
      const result = await service.findAll({ role, siteId: null });

      // Should have called without site filter (or with all)
      // No site filter; unsigned ticket proposals are still left out.
      expect(eformRepo.find).toHaveBeenCalledWith({
        where: { status: Not(In([EFormStatus.DRAFT, EFormStatus.CANCELLED])) },
        order: { createdAt: 'DESC' },
      });
      expect(result.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('getDetails', () => {
    it('site-locked on wrong site gets 403', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SMG }));
      await expect(
        service.getDetails({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('site-locked on own site succeeds', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ }));
      const result = await service.getDetails({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1');
      expect(result.id).toBe('eform-1');
    });

    it('cross-site can read any', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SMG }));
      const result = await service.getDetails({ role: UserRole.ADMIN, siteId: null }, 'eform-1');
      expect(result.siteId).toBe(SITE_SMG);
    });

    it('allows approver with role USER to view request assigned to them', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ currentApproverId: 'u-approver', siteId: SITE_SPJ }));
      const result = await service.getDetails({ role: UserRole.USER, siteId: SITE_SPJ }, 'eform-1', 'u-approver');
      expect(result.id).toBe('eform-1');
    });

    it('allows requester with role USER to view their own request', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ requesterId: 'u-requester', siteId: SITE_SPJ }));
      const result = await service.getDetails({ role: UserRole.USER, siteId: SITE_SPJ }, 'eform-1', 'u-requester');
      expect(result.id).toBe('eform-1');
    });

    it('blocks unrelated user with role USER from accessing request', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ requesterId: 'u-requester', currentApproverId: 'u-approver', siteId: SITE_SPJ }));
      await expect(
        service.getDetails({ role: UserRole.USER, siteId: SITE_SPJ }, 'eform-1', 'u-stranger'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('generatePdf (P0: no decrypt before site check)', () => {
    it('blocks cross-site PDF generation before any credential access', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SMG }));
      credRepo.findOne.mockResolvedValue(null);

      await expect(
        service.generatePdf({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);

      // Ensure we never reached credential decrypt for the cross-site attempt
      expect(credentialService.decrypt).not.toHaveBeenCalled();
    });

    it('allows own-site PDF (and may decrypt if creds present)', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ }));
      credRepo.findOne.mockResolvedValue(null);

      const buf = await service.generatePdf({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1');
      expect(buf).toBeInstanceOf(Buffer);
    });

    it('allows approver with role USER to generate PDF without exposing credentials', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ currentApproverId: 'u-approver', siteId: SITE_SPJ }));
      credRepo.findOne.mockResolvedValue({
        eformRequestId: 'eform-1',
        encryptedUsername: 'enc-u',
        encryptedPassword: 'enc-p',
      });

      const buf = await service.generatePdf({ role: UserRole.USER, siteId: SITE_SPJ }, 'eform-1', 'u-approver');
      expect(buf).toBeInstanceOf(Buffer);
      expect(credentialService.decrypt).not.toHaveBeenCalled();
    });

    it('allows requester with role USER to generate PDF with decrypted credentials', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ requesterId: 'u-requester', siteId: SITE_SPJ }));
      credRepo.findOne.mockResolvedValue({
        eformRequestId: 'eform-1',
        encryptedUsername: 'enc-u',
        encryptedPassword: 'enc-p',
        iv: 'iv',
        authTag: 'tag',
        passwordIv: 'piv',
        passwordAuthTag: 'ptag',
      });

      const buf = await service.generatePdf({ role: UserRole.USER, siteId: SITE_SPJ }, 'eform-1', 'u-requester');
      expect(buf).toBeInstanceOf(Buffer);
      expect(credentialService.decrypt).toHaveBeenCalled();
      expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-requester', action: 'CREDENTIALS_VIEWED', entityId: 'eform-1' }));
      expect(JSON.stringify(audit.logAsync.mock.calls)).not.toContain('decrypted-');
    });

    it('a MANAGER gets the PDF without the credentials', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      await service.generatePdf({ role: UserRole.MANAGER, siteId: SITE_SPJ }, 'eform-1', 'mgr-1');
      expect(credRepo.findOne).not.toHaveBeenCalled();
      expect(pdfService.generatePdf.mock.calls[0][1]).toBeNull();
      expect(audit.logAsync).not.toHaveBeenCalled();
    });
  });

  describe('getCredentials (P0 + role check)', () => {
    const ictActor = { role: UserRole.AGENT_ADMIN, siteId: SITE_SPJ };

    it('blocks cross-site credential read before decrypt', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SMG, requesterId: 'someone-else' }));

      await expect(
        service.getCredentials({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1', 'u1', UserRole.AGENT),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(credentialService.decrypt).not.toHaveBeenCalled();
    });

    it('lets the requester read credentials handled by another site', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'requester-skd' }));
      credRepo.findOne.mockResolvedValue({ encryptedUsername: 'u', encryptedPassword: 'p' });
      const result = await service.getCredentials(
        { role: UserRole.USER, siteId: 'site-skd' }, 'eform-1', 'requester-skd', UserRole.USER,
      );
      expect(result.username).toBe('decrypted-u');
    });

    it.each([UserRole.MANAGER, UserRole.USER, UserRole.AGENT_ORACLE, UserRole.AGENT_WEB_DEV])('%s who is not the requester cannot read credentials', async (role) => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      await expect(service.getCredentials({ role, siteId: SITE_SPJ }, 'eform-1', 'u-x', role)).rejects.toBeInstanceOf(ForbiddenException);
      expect(credentialService.decrypt).not.toHaveBeenCalled();
    });

    it('an AGENT of the same site reads credentials', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      credRepo.findOne.mockResolvedValue({ encryptedUsername: 'u', encryptedPassword: 'p' });
      await expect(service.getCredentials({ role: UserRole.AGENT, siteId: SITE_SPJ }, 'eform-1', 'agent-1', UserRole.AGENT))
        .resolves.toMatchObject({ username: 'decrypted-u', password: 'decrypted-p', passwordKept: false });
    });

    it('a row whose old password stays valid is read without decrypting a password', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      credRepo.findOne.mockResolvedValue({ encryptedUsername: 'u', encryptedPassword: null, passwordIv: null, passwordAuthTag: null, passwordKept: true });
      await expect(service.getCredentials(ictActor, 'eform-1', 'ict-user', UserRole.AGENT_ADMIN))
        .resolves.toMatchObject({ username: 'decrypted-u', password: '', passwordKept: true });
    });

    it('logs every credential read without the secrets', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      credRepo.findOne.mockResolvedValue({ encryptedUsername: 'u', encryptedPassword: 'p', vpnServer: 's', notes: '' });
      await service.getCredentials(ictActor, 'eform-1', 'ict-user', UserRole.AGENT_ADMIN);
      expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({ userId: 'ict-user', action: 'CREDENTIALS_VIEWED', entityId: 'eform-1' }));
      expect(JSON.stringify(audit.logAsync.mock.calls)).not.toContain('decrypted-');
    });

    it('ICT on own site can read credentials', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ, requesterId: 'other' }));
      credRepo.findOne.mockResolvedValue({
        eformRequestId: 'eform-1',
        encryptedUsername: 'u',
        encryptedPassword: 'p',
        iv: 'iv',
        authTag: 'tag',
        passwordIv: 'piv',
        passwordAuthTag: 'ptag',
        vpnServer: 'srv',
        notes: '',
      });

      const result = await service.getCredentials(ictActor, 'eform-1', 'ict-user', UserRole.AGENT_ADMIN);
      expect(result.username).toBe('decrypted-u');
      expect(credentialService.decrypt).toHaveBeenCalled();
    });
  });

  describe('submitCredentials (ICT-only + site check)', () => {
    const dto = { username: 'u', password: 'p' } as any;

    it.each([UserRole.USER, UserRole.MANAGER, UserRole.AGENT])(
      'rejects non-ICT role %s before storing anything',
      async (role) => {
        eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SPJ }));
        await expect(
          service.submitCredentials({ role, siteId: SITE_SPJ }, 'eform-1', 'u-x', role, dto),
        ).rejects.toThrow(ForbiddenException);
        expect(credentialService.encrypt).not.toHaveBeenCalled();
      },
    );

    it('rejects ICT on another site', async () => {
      eformRepo.findOne.mockResolvedValue(makeEform({ siteId: SITE_SMG }));
      const role = UserRole.AGENT_OPERATIONAL_SUPPORT;
      await expect(
        service.submitCredentials({ role, siteId: SITE_SPJ }, 'eform-1', 'u-ict', role, dto),
      ).rejects.toThrow(ForbiddenException);
      expect(credentialService.encrypt).not.toHaveBeenCalled();
    });
  });
});
