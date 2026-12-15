/**
 * Password reset, end to end with real bcrypt: after a reset the old password no longer
 * signs in, the new one does, and refresh sessions issued before the reset stop working.
 * Only storage and outside systems (mail, HRIS, cache) are faked.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PasswordResetService } from './password-reset.service';
import { SessionService } from './session.service';
import { CredentialValidatorService } from './credential-validator.service';
import { UserPasswordService } from '../../users/user-password.service';
import { UserRole } from '../../users/enums/user-role.enum';
import { JwtStrategy } from '../infrastructure/strategies/jwt.strategy';

// Lower bcrypt cost keeps the test quick; the code paths are the same as production.
jest.mock('../../../shared/core/config/security.config', () => ({
    ...jest.requireActual('../../../shared/core/config/security.config'),
    BCRYPT_ROUNDS: 4,
}));

const OLD_PASSWORD = 'Lama-Password-123';
const OLD_REFRESH_TOKEN = 'refresh-token-issued-before-reset';

async function setup() {
    const row: Record<string, any> = {
        id: 'user-1',
        email: 'budi@contoh.co.id',
        employeeId: '12345',
        fullName: 'Budi',
        role: UserRole.USER,
        isActive: true,
        mustChangePassword: false,
        password: await bcrypt.hash(OLD_PASSWORD, 4),
        hashedRefreshToken: await bcrypt.hash(OLD_REFRESH_TOKEN, 4),
    };
    const userRepo = {
        findOne: jest.fn(async ({ where }: any) => (where.id === row.id || where.email === row.email || where.employeeId === row.employeeId ? { ...row } : null)),
        update: jest.fn(async (id: string, patch: Record<string, unknown>) => { if (id === row.id) Object.assign(row, patch); }),
    };
    const events = new EventEmitter2();
    const userPassword = new UserPasswordService(userRepo as any, { logAsync: jest.fn() } as any, events);
    const usersService = {
        findByEmployeeId: async (nik: string) => (nik === row.employeeId ? { ...row } : undefined),
        findByEmail: async (email: string) => (email === row.email ? { ...row } : undefined),
        findById: async (id: string) => (id === row.id ? { ...row } : undefined),
        updatePassword: (id: string, hash: string) => userPassword.updatePassword(id, hash),
        update: async (id: string, patch: Record<string, unknown>) => { await userRepo.update(id, patch); return { ...row }; },
        removeRefreshToken: (id: string) => userPassword.removeRefreshToken(id),
        getUserIfRefreshTokenMatches: (t: string, id: string) => userPassword.getUserIfRefreshTokenMatches(t, id),
        resetPassword: (id: string, pw: string, by?: string, role?: string) => userPassword.resetPassword(id, pw, by, role),
    };
    const redisStore = { invalidateUserSessions: jest.fn() };
    const store = new Map<string, unknown>();
    const cacheStore = {
        getAsync: async (k: string) => store.get(k) ?? null,
        setAsync: async (k: string, v: unknown) => { store.set(k, v); },
        delAsync: async (k: string) => { store.delete(k); },
    };
    const sessions = new SessionService(usersService as any, redisStore as any, cacheStore as any);
    const jwt = new JwtStrategy({ getOrThrow: () => 'test-secret' } as any, cacheStore as any);
    const issuedBeforeReset = Math.floor(Date.now() / 1000) - 5;
    const useOldAccessToken = () => jwt.validate({
        sub: row.id, username: row.email, role: row.role, fullName: row.fullName, type: 'access', iat: issuedBeforeReset,
    } as any);
    events.on('user.sessions.revoke', (p) => sessions.handleRevokeEvent(p));

    const mail = { sendNow: jest.fn().mockResolvedValue({ success: true }) };
    const cache = { getAsync: jest.fn().mockResolvedValue(null), setAsync: jest.fn(), delAsync: jest.fn() };
    const reset = new PasswordResetService(usersService as any, sessions, mail as any, cache as any);

    // HRIS knows nothing of the iDesk password, so it rejects it and login falls back to the local hash,
    // which is the production path for a reset password.
    const hris = { verifyPassword: jest.fn().mockResolvedValue({ valid: true, eligible: true, match: false }) };
    const validator = new CredentialValidatorService(
        usersService as any, { logAsync: jest.fn() } as any, hris as any, {} as any, {} as any, { emit: jest.fn() } as any,
    );
    const login = async (identifier: string, password: string) => (await validator.validate(identifier, password)).success;
    const refresh = () => sessions.rotate(OLD_REFRESH_TOKEN, { sub: row.id });

    return { row, reset, usersService, mail, login, refresh, useOldAccessToken };
}

describe('Password reset really replaces the password (real bcrypt)', () => {
    it('forgot password: old password fails, emailed password works, old sessions end', async () => {
        const { row, reset, mail, login, refresh, useOldAccessToken } = await setup();
        expect(await login('12345', OLD_PASSWORD)).toBe(true);
        await expect(refresh()).resolves.toMatchObject({ id: 'user-1' });
        await expect(useOldAccessToken()).resolves.toMatchObject({ userId: 'user-1' });

        await reset.forgotPassword({ identifier: '12345', email: 'budi@contoh.co.id' });
        const emailed = mail.sendNow.mock.calls[0][0].context.password as string;

        expect(await login('12345', OLD_PASSWORD)).toBe(false);
        expect(await login('budi@contoh.co.id', OLD_PASSWORD)).toBe(false);
        expect(await login('12345', emailed)).toBe(true);
        expect(await login('budi@contoh.co.id', emailed)).toBe(true);
        expect(row.mustChangePassword).toBe(true);
        expect(row.hashedRefreshToken).toBeNull();
        await expect(refresh()).rejects.toBeInstanceOf(UnauthorizedException);
        await expect(useOldAccessToken()).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('admin reset: old password fails, new one works, old sessions end', async () => {
        const { row, usersService, login, refresh, useOldAccessToken } = await setup();

        await usersService.resetPassword('user-1', 'Baru-Password-456', 'admin-1', UserRole.ADMIN);

        expect(await login('12345', OLD_PASSWORD)).toBe(false);
        expect(await login('12345', 'Baru-Password-456')).toBe(true);
        expect(row.mustChangePassword).toBe(true);
        expect(row.hashedRefreshToken).toBeNull();
        await expect(refresh()).rejects.toBeInstanceOf(UnauthorizedException);
        // The revoke event is handled asynchronously; let it run.
        await new Promise((r) => setImmediate(r));
        await expect(useOldAccessToken()).rejects.toBeInstanceOf(UnauthorizedException);
    });
});
