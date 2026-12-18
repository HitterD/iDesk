import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError } from 'axios';
import api, { resetLoginRedirectState } from '../api';
import { useAuth } from '../../stores/useAuth';
import { errorCodeOf, logoutReasonFromErrorCode, parseLogoutReason } from '../sessionEndReason';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

describe('logout reason helpers', () => {
    it.each([
        ['ACCOUNT_DISABLED', 'disabled'],
        ['SESSION_REPLACED', 'replaced'],
        ['SESSION_REVOKED', 'revoked'],
        ['SESSION_EXPIRED', 'expired'],
        ['SOMETHING_ELSE', 'expired'],
        [undefined, 'expired'],
    ])('maps %s to %s', (code, reason) => {
        expect(logoutReasonFromErrorCode(code)).toBe(reason);
    });

    it('reads errorCode from an axios error body', () => {
        expect(errorCodeOf({ response: { data: { errorCode: 'ACCOUNT_DISABLED' } } })).toBe('ACCOUNT_DISABLED');
        expect(errorCodeOf({ response: { data: 'text' } })).toBeUndefined();
        expect(errorCodeOf(null)).toBeUndefined();
    });

    it('accepts only known reasons from the login URL', () => {
        expect(parseLogoutReason('?reason=disabled&next=%2F')).toBe('disabled');
        expect(parseLogoutReason('?reason=<script>')).toBeNull();
        expect(parseLogoutReason('')).toBeNull();
    });
});

describe('forced logout carries the server reason to the login page', () => {
    const user = { id: 'one', email: 'one@idesk.com', fullName: 'One', role: 'USER' as const };
    const originalLocation = window.location;
    let replace: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        Object.defineProperty(navigator, 'locks', { value: {
            request: async (_name: string, _options: unknown, callback: () => unknown) => callback(),
        }, configurable: true });
        replace = vi.fn();
        Object.defineProperty(window, 'location', {
            value: { ...originalLocation, pathname: '/tickets', search: '', hash: '', replace },
            configurable: true,
        });
        resetLoginRedirectState();
        useAuth.getState().login(user, '2030-01-01T00:00:00.000Z');
    });

    afterEach(() => {
        Object.defineProperty(window, 'location', { value: originalLocation, configurable: true });
    });

    it.each([
        ['ACCOUNT_DISABLED', 'disabled'],
        ['SESSION_REPLACED', 'replaced'],
        [undefined, 'expired'],
    ])('refresh refused with %s sends the user to /login?reason=%s', async (errorCode, reason) => {
        api.defaults.adapter = async (config) => {
            const data = config.url === '/auth/refresh' && errorCode ? { errorCode } : {};
            throw new AxiosError('Unauthorized', undefined, config, undefined, {
                status: 401, data, config, headers: {}, statusText: 'Unauthorized',
            });
        };

        await expect(api.get('/tickets')).rejects.toThrow('Unauthorized');

        expect(useAuth.getState().isAuthenticated).toBe(false);
        expect(replace).toHaveBeenCalledWith(`/login?next=%2Ftickets&reason=${reason}`);
    });
});
