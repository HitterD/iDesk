import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { AuditService } from '../../audit/audit.service';
import { HrisGatewayAdapter, HrisInvalidResponseError, HrisUnavailableError } from '../../hris-gateway/hris-gateway.adapter';
import { HrisSyncService } from '../../hris-gateway/hris-sync.service';
import { UsersService } from '../../users/users.service';
import { TokenService } from './token.service';
import { SessionService } from './session.service';
import { CredentialValidatorService } from './credential-validator.service';
import { HrisProvisioningService } from './hris-provisioning.service';
import { AuthEventPublisher } from './auth-events';
import { AUTH_EVENT } from './auth-events';

jest.mock('bcrypt');

describe('AuthService HRIS NIK login', () => {
    let service: AuthService;
    let users: {
        findByEmail: jest.Mock;
        findByEmployeeId: jest.Mock;
        findById: jest.Mock;
        update: jest.Mock;
        updatePassword: jest.Mock;
        setCurrentRefreshToken: jest.Mock;
        removeRefreshToken: jest.Mock;
        getUserIfRefreshTokenMatches: jest.Mock;
    };
    let gateway: { verifyPassword: jest.Mock; getEmployee: jest.Mock };
    let sync: { provisionEmployee: jest.Mock; reactivateIfHrisDeactivated: jest.Mock };
    let audit: { log: jest.Mock; logAsync: jest.Mock };
    let authEvents: { emit: jest.Mock };

    const user = {
        id: 'user-1',
        employeeId: '00000024',
        email: 'user@example.com',
        fullName: 'Test User',
        role: 'USER',
        password: 'local-hash',
        isActive: true,
    };

    beforeEach(async () => {
        users = {
            findByEmail: jest.fn(),
            findByEmployeeId: jest.fn(),
            findById: jest.fn(),
            update: jest.fn().mockResolvedValue(undefined),
            updatePassword: jest.fn(),
            setCurrentRefreshToken: jest.fn(),
            removeRefreshToken: jest.fn(),
            getUserIfRefreshTokenMatches: jest.fn(),
        };
        gateway = { verifyPassword: jest.fn(), getEmployee: jest.fn() };
        sync = { provisionEmployee: jest.fn(), reactivateIfHrisDeactivated: jest.fn().mockResolvedValue(false) };
        audit = { log: jest.fn().mockResolvedValue({}), logAsync: jest.fn() };

        const module = await Test.createTestingModule({
            providers: [
                AuthService,
                { provide: UsersService, useValue: users },
                {
                    provide: TokenService,
                    useValue: { issueRefreshToken: jest.fn(), verifyRefreshToken: jest.fn() },
                },
                {
                    provide: SessionService,
                    useValue: { persist: jest.fn(), rotate: jest.fn(), invalidateUser: jest.fn() },
                },
                CredentialValidatorService,
                HrisProvisioningService,
                { provide: AuthEventPublisher, useValue: { emit: jest.fn() } },
                { provide: AuditService, useValue: audit },
                { provide: HrisGatewayAdapter, useValue: gateway },
                { provide: HrisSyncService, useValue: sync },
            ],
        }).compile();
        service = module.get(AuthService);
        authEvents = module.get(AuthEventPublisher);
    });

    afterEach(() => jest.clearAllMocks());

    it('keeps email login on existing path', async () => {
        users.findByEmail.mockResolvedValue(undefined);

        await expect(service.validateUserWithDetails('user@example.com', 'password')).resolves.toMatchObject({
            success: false,
            errorCode: 'USER_NOT_FOUND',
        });
        expect(gateway.verifyPassword).not.toHaveBeenCalled();
    });

    it('accepts Gateway-matched NIK user', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        users.findByEmployeeId.mockResolvedValue(user);

        await expect(service.validateUserWithDetails('00000024', 'hris-password')).resolves.toMatchObject({
            success: true,
            user: expect.not.objectContaining({ password: expect.anything() }),
        });
    });

    it.each([
        [{ valid: false, eligible: false, match: false }, 'USER_NOT_FOUND'],
        [{ valid: true, eligible: false, match: false }, 'ACCOUNT_DISABLED'],
    ])('returns %s for rejected HRIS identity', async (result, errorCode) => {
        gateway.verifyPassword.mockResolvedValue(result);

        await expect(service.validateUserWithDetails('00000024', 'x')).resolves.toMatchObject({
            success: false,
            errorCode,
        });
    });

    it('falls back to the local password when HRIS rejects the password (admin reset)', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
        users.findByEmployeeId.mockResolvedValue(user);
        (bcrypt.compare as jest.Mock).mockResolvedValue(true);

        await expect(service.validateUserWithDetails('00000024', 'admin-reset-pass')).resolves.toMatchObject({
            success: true,
            user: expect.not.objectContaining({ password: expect.anything() }),
        });
        expect(bcrypt.compare).toHaveBeenCalled();
    });

    it('rejects when both HRIS and the local password fail', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
        users.findByEmployeeId.mockResolvedValue(user);
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);

        await expect(service.validateUserWithDetails('00000024', 'wrong')).resolves.toMatchObject({
            success: false,
            errorCode: 'WRONG_PASSWORD',
        });
    });

    it.each([
        [new HrisUnavailableError(), 'unreachable Gateway'],
        [new HrisInvalidResponseError(), 'malformed Gateway response'],
    ])('falls back to the local password on %s', async (error) => {
        gateway.verifyPassword.mockRejectedValue(error);
        users.findByEmployeeId.mockResolvedValue(user);
        (bcrypt.compare as jest.Mock).mockResolvedValue(true);

        await expect(service.validateUserWithDetails('00000024', 'admin-reset-pass')).resolves.toMatchObject({
            success: true,
        });
        expect(bcrypt.compare).toHaveBeenCalled();
        expect(users.findByEmployeeId).toHaveBeenCalled();
    });

    it('provisions a new NIK user only after Gateway match succeeds', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        users.findByEmployeeId.mockResolvedValue(undefined);
        gateway.getEmployee.mockResolvedValue({ nik_hris: '00000024', nama_karyawan: 'New Employee' });
        sync.provisionEmployee.mockResolvedValue(user);

        await expect(service.validateUserWithDetails('00000024', 'hris-password')).resolves.toMatchObject({ success: true });
        expect(sync.provisionEmployee).toHaveBeenCalledWith(expect.objectContaining({ nik_hris: '00000024' }));
    });

    it('does not provision a new user when Gateway is down even with default password', async () => {
        gateway.verifyPassword.mockRejectedValue(new HrisUnavailableError());
        users.findByEmployeeId.mockResolvedValue(undefined);

        await expect(service.validateUserWithDetails('00000024', '123456')).resolves.toMatchObject({
            success: false,
            errorCode: 'USER_NOT_FOUND',
        });
        expect(gateway.getEmployee).not.toHaveBeenCalled();
        expect(sync.provisionEmployee).not.toHaveBeenCalled();
    });

    it('rejects locally disabled users after successful HRIS verification', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        users.findByEmployeeId.mockResolvedValue({ ...user, isActive: false });

        await expect(service.validateUserWithDetails('00000024', 'hris-password')).resolves.toMatchObject({
            success: false,
            errorCode: 'ACCOUNT_DISABLED',
        });
    });

    it('signs in an account the HRIS sweep switched off once HRIS confirms the employee is eligible', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        const disabled = { ...user, isActive: false, deactivationReason: 'HRIS_DEPARTED' };
        users.findByEmployeeId.mockResolvedValue(disabled);
        sync.reactivateIfHrisDeactivated.mockResolvedValue(true);

        await expect(service.validateUserWithDetails('00000024', 'hris-password')).resolves.toMatchObject({
            success: true,
            user: expect.objectContaining({ id: 'user-1' }),
        });
        expect(sync.reactivateIfHrisDeactivated).toHaveBeenCalledWith(disabled, 'login');
    });

    it('keeps an account an admin switched off refused even when HRIS matches', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        users.findByEmployeeId.mockResolvedValue({ ...user, isActive: false, deactivationReason: 'ADMIN' });

        await expect(service.validateUserWithDetails('00000024', 'hris-password')).resolves.toMatchObject({
            success: false,
            errorCode: 'ACCOUNT_DISABLED',
        });
    });

    it('masks the NIK in failed-login audit entries', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: false, eligible: false, match: false });

        await service.validateUserWithDetails('00000024', 'x');

        expect(audit.logAsync).toHaveBeenCalledWith(expect.objectContaining({
            newValue: { nik: '00***24', reason: 'USER_NOT_FOUND' },
        }));
    });
});
