import { AuditService } from '../../audit/audit.service';
import { HrisGatewayAdapter, HrisUnavailableError } from '../../hris-gateway/hris-gateway.adapter';
import { HrisSyncService } from '../../hris-gateway/hris-sync.service';
import { UsersService } from '../../users/users.service';
import { HrisProvisioningService } from './hris-provisioning.service';
import { CredentialValidatorService } from './credential-validator.service';
import { IpopGrantRejectedError, IpopUnavailableError } from '../infrastructure/ipop-oidc.client';

jest.mock('./password-verifier', () => ({
    DUMMY_PASSWORD_HASH: 'dummy',
    verifyPassword: jest.fn(),
}));

import { verifyPassword } from './password-verifier';

describe('CredentialValidatorService', () => {
    const users = { findByEmail: jest.fn(), findByEmployeeId: jest.fn() } as any;
    const audit = { logAsync: jest.fn() } as any;
    const gateway = { verifyPassword: jest.fn() } as any;
    const sync = {} as HrisSyncService;
    const provisioning = { provision: jest.fn() } as any;
    const authEvents = { emit: jest.fn() } as any;
    const service = new CredentialValidatorService(users, audit, gateway, sync, provisioning, authEvents);

    beforeEach(() => jest.clearAllMocks());

    it('normalizes email identifiers and returns safe user data', async () => {
        users.findByEmail.mockResolvedValue({
            id: 'u1', email: 'user@example.com', fullName: 'User', role: 'USER', isActive: true,
            mustChangePassword: false, password: 'hash',
        });
        (verifyPassword as jest.Mock).mockResolvedValue(true);

        await expect(service.validate(' User@Example.com ', 'secret')).resolves.toMatchObject({
            success: true,
            user: expect.not.objectContaining({ password: expect.anything() }),
        });
        expect(users.findByEmail).toHaveBeenCalledWith('user@example.com');
    });

    it('authenticates NIK against HRIS when the HRIS password matches', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
        users.findByEmployeeId.mockResolvedValue({
            id: 'u1', email: 'nik@example.com', fullName: 'Karyawan', role: 'USER', isActive: true,
            mustChangePassword: false, password: 'hrisHash',
        });

        await expect(service.validate('00000024', 'hris-pass')).resolves.toMatchObject({
            success: true,
            user: expect.objectContaining({ id: 'u1' }),
        });
        // HRIS already authenticated — no need to check the local password.
        expect(verifyPassword).not.toHaveBeenCalled();
    });

    it('falls back to the local password when HRIS rejects the NIK password (admin reset)', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
        users.findByEmployeeId.mockResolvedValue({
            id: 'u1', email: 'nik@example.com', fullName: 'Karyawan', role: 'USER', isActive: true,
            mustChangePassword: true, password: 'localResetHash',
        });
        (verifyPassword as jest.Mock).mockResolvedValue(true);

        await expect(service.validate('00000024', 'ResetedByAdmin1')).resolves.toMatchObject({
            success: true,
            user: expect.objectContaining({ id: 'u1' }),
        });
        expect(verifyPassword).toHaveBeenCalledWith('ResetedByAdmin1', 'localResetHash');
    });

    it('fails closed when HRIS rejects and the local password is also wrong', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
        users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: true });
        (verifyPassword as jest.Mock).mockResolvedValue(false);

        await expect(service.validate('00000024', 'wrong')).resolves.toMatchObject({
            success: false, errorCode: 'WRONG_PASSWORD',
        });
    });

    it('falls back to the local password when HRIS is unavailable', async () => {
        gateway.verifyPassword.mockRejectedValue(new HrisUnavailableError());
        users.findByEmployeeId.mockResolvedValue({
            id: 'u1', email: 'nik@example.com', fullName: 'Karyawan', role: 'USER', isActive: true,
            mustChangePassword: true, password: 'localResetHash',
        });
        (verifyPassword as jest.Mock).mockResolvedValue(true);

        await expect(service.validate('00000024', 'ResetedByAdmin1')).resolves.toMatchObject({
            success: true,
            user: expect.objectContaining({ id: 'u1' }),
        });
    });

    it('denies login for an employee HRIS marks ineligible, even with a matching local password', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: false, match: false });
        users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: true });
        (verifyPassword as jest.Mock).mockResolvedValue(true);

        await expect(service.validate('00000024', 'anything')).resolves.toMatchObject({
            success: false, errorCode: 'ACCOUNT_DISABLED',
        });
        // Eligibility is HRIS's authority — the local password must not bypass it.
        expect(verifyPassword).not.toHaveBeenCalled();
    });

    describe('when HRIS login verification is disabled', () => {
        const originalFlag = process.env.HRIS_LOGIN_VERIFY_ENABLED;

        beforeEach(() => { process.env.HRIS_LOGIN_VERIFY_ENABLED = 'false'; });
        afterEach(() => {
            if (originalFlag === undefined) delete process.env.HRIS_LOGIN_VERIFY_ENABLED;
            else process.env.HRIS_LOGIN_VERIFY_ENABLED = originalFlag;
        });

        it('authenticates a NIK against the local password without calling HRIS', async () => {
            users.findByEmployeeId.mockResolvedValue({
                id: 'u1', email: 'nik@example.com', fullName: 'Karyawan', role: 'USER', isActive: true,
                mustChangePassword: false, password: 'localHash',
            });
            (verifyPassword as jest.Mock).mockResolvedValue(true);

            await expect(service.validate('00000024', 'LocalPassword1')).resolves.toMatchObject({
                success: true,
                user: expect.objectContaining({ id: 'u1' }),
            });
            expect(gateway.verifyPassword).not.toHaveBeenCalled();
            expect(verifyPassword).toHaveBeenCalledWith('LocalPassword1', 'localHash');
        });

        it('still rejects a wrong local password', async () => {
            users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: true });
            (verifyPassword as jest.Mock).mockResolvedValue(false);

            await expect(service.validate('00000024', 'wrong')).resolves.toMatchObject({
                success: false, errorCode: 'WRONG_PASSWORD',
            });
            expect(gateway.verifyPassword).not.toHaveBeenCalled();
        });
    });

    it('rejects an unknown NIK with no local account', async () => {
        gateway.verifyPassword.mockResolvedValue({ valid: false, eligible: false, match: false });
        users.findByEmployeeId.mockResolvedValue(undefined);
        (verifyPassword as jest.Mock).mockResolvedValue(false);

        await expect(service.validate('99999999', 'whatever')).resolves.toMatchObject({
            success: false, errorCode: 'USER_NOT_FOUND',
        });
    });

    describe('NIK + iPop password', () => {
        const ipop = { isPasswordLoginEnabled: jest.fn(), passwordGrant: jest.fn() } as any;
        const linker = { resolve: jest.fn() } as any;
        const failures = new Map<string, number>();
        const cache = {
            getAsync: jest.fn(async (key: string) => failures.get(key) ?? null),
            setAsync: jest.fn(async (key: string, value: number) => { failures.set(key, value); }),
            delAsync: jest.fn(async (key: string) => failures.delete(key)),
        };
        const withIpop = new CredentialValidatorService(users, audit, gateway, sync, provisioning, authEvents, ipop, linker, cache as any);
        const linked = { id: 'u1', email: 'a@santos.co.id', fullName: 'A', role: 'USER', mustChangePassword: true };

        beforeEach(() => {
            failures.clear();
            ipop.isPasswordLoginEnabled.mockReturnValue(true);
            gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
            users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: true });
            (verifyPassword as jest.Mock).mockResolvedValue(false);
        });

        it('is not asked when the HRIS/local password already works', async () => {
            gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: true });
            users.findByEmployeeId.mockResolvedValue({ id: 'u1', email: 'a@santos.co.id', isActive: true });

            await expect(withIpop.validate('00012345', 'pw')).resolves.toMatchObject({ success: true });
            expect(ipop.passwordGrant).not.toHaveBeenCalled();
        });

        it('signs in with the iPop password after the iDesk check fails', async () => {
            ipop.passwordGrant.mockResolvedValue({ sub: 's', nik: '00012345' });
            linker.resolve.mockResolvedValue({ ok: true, user: linked });

            await expect(withIpop.validate('00012345', 'ipop-pw')).resolves.toEqual({
                success: true, user: { ...linked, mustChangePassword: false },
            });
            expect(ipop.passwordGrant).toHaveBeenCalledTimes(1);
        });

        it('keeps the original error when iPop rejects the password', async () => {
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant'));

            await expect(withIpop.validate('00012345', 'nope')).resolves.toMatchObject({ success: false, errorCode: 'WRONG_PASSWORD' });
        });

        it('keeps the original error when iPop is unreachable', async () => {
            ipop.passwordGrant.mockRejectedValue(new IpopUnavailableError('down'));

            await expect(withIpop.validate('00012345', 'nope')).resolves.toMatchObject({ success: false, errorCode: 'WRONG_PASSWORD' });
        });

        it('does not sign in an account iPop knows but iDesk cannot match', async () => {
            ipop.passwordGrant.mockResolvedValue({ sub: 's', nik: '00012345' });
            linker.resolve.mockResolvedValue({ ok: false, reason: 'NOT_LINKED' });

            await expect(withIpop.validate('00012345', 'ipop-pw')).resolves.toMatchObject({ success: false });
        });

        it.each(['Too many wrong passwords from this app. Try again later.', 'Too many attempts.'])('exposes a lockout: %s', async (description) => {
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant', description));
            await expect(withIpop.validate('00012345', 'nope')).resolves.toMatchObject({ success: false, errorCode: 'IPOP_LOCKED' });
            expect(ipop.passwordGrant).toHaveBeenCalledTimes(1);
        });

        it('does not call iPop for empty credentials, absent HRIS NIKs or disabled accounts with a wrong password', async () => {
            await withIpop.validate('   ', 'pw');
            await withIpop.validate('00012345', '');
            gateway.verifyPassword.mockResolvedValue({ valid: false, eligible: false, match: false });
            await withIpop.validate('00012345', 'pw');
            gateway.verifyPassword.mockResolvedValue({ valid: true, eligible: true, match: false });
            users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: false });
            await withIpop.validate('00012345', 'pw');
            expect(ipop.passwordGrant).not.toHaveBeenCalled();
        });

        it('blocks the sixth iPop password attempt for the same NIK, but permits local sign-in', async () => {
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant'));
            for (let i = 0; i < 4; i++) await withIpop.validate('00012345', 'wrong');
            await expect(withIpop.validate('00012345', 'wrong')).resolves.toMatchObject({ success: false, errorCode: 'IPOP_LOCKED' });
            await expect(withIpop.validate(' 00012345 ', 'wrong')).resolves.toMatchObject({ success: false, errorCode: 'IPOP_LOCKED' });
            expect(ipop.passwordGrant).toHaveBeenCalledTimes(5);
            expect(cache.setAsync).toHaveBeenLastCalledWith(expect.any(String), 5, 900);
            (verifyPassword as jest.Mock).mockResolvedValue(true);
            await expect(withIpop.validate('00012345', 'local')).resolves.toMatchObject({ success: true });
        });

        it('does not overspend the per-NIK grant budget when requests overlap', async () => {
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant'));
            const results = await Promise.all(Array.from({ length: 6 }, () => withIpop.validate('00012345', 'wrong')));
            expect(ipop.passwordGrant).toHaveBeenCalledTimes(5);
            expect(results).toContainEqual({ success: false, errorCode: 'IPOP_LOCKED' });
        });

        it('rejects a NIK with no iDesk account before calling iPop', async () => {
            users.findByEmployeeId.mockResolvedValue(undefined);
            await expect(withIpop.validate('00012345', 'pw')).resolves.toMatchObject({ success: false });
            expect(ipop.passwordGrant).not.toHaveBeenCalled();
        });

        it('resets iPop failures after a successful grant', async () => {
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant'));
            for (let i = 0; i < 4; i++) await withIpop.validate('00012345', 'wrong');
            ipop.passwordGrant.mockResolvedValueOnce({ sub: 's', nik: '00012345' });
            linker.resolve.mockResolvedValue({ ok: true, user: linked });
            await expect(withIpop.validate('00012345', 'correct')).resolves.toMatchObject({ success: true });
            await withIpop.validate('00012345', 'wrong');
            await withIpop.validate('00012345', 'wrong');
            expect(ipop.passwordGrant).toHaveBeenCalledTimes(7);
        });

        it('uses the Express-resolved IP rather than the raw forwarded header', async () => {
            const req = { ip: '192.0.2.9', headers: { 'x-forwarded-for': '198.51.100.2, 192.0.2.9' } } as any;
            ipop.passwordGrant.mockRejectedValue(new IpopGrantRejectedError('invalid_grant'));
            await withIpop.validate('00012345', 'nope', req);
            expect(ipop.passwordGrant).toHaveBeenCalledWith('00012345', 'nope', '192.0.2.9');
        });

        it('never asks iPop for email logins or disabled accounts', async () => {
            users.findByEmail.mockResolvedValue(undefined);
            await withIpop.validate('a@santos.co.id', 'pw');
            users.findByEmployeeId.mockResolvedValue({ id: 'u1', password: 'localHash', isActive: false });
            (verifyPassword as jest.Mock).mockResolvedValue(true);
            await withIpop.validate('00012345', 'pw');

            expect(ipop.passwordGrant).not.toHaveBeenCalled();
        });
    });
});
