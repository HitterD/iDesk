import { HttpException } from '@nestjs/common';
import { LocalStrategy, MAX_FAILED_LOGINS } from './local.strategy';

function makeCache() {
    const store = new Map<string, unknown>();
    return {
        store,
        getAsync: jest.fn(async (k: string) => store.get(k)),
        setAsync: jest.fn(async (k: string, v: unknown) => { store.set(k, v); }),
        delAsync: jest.fn(async (k: string) => { store.delete(k); }),
    };
}

describe('LocalStrategy', () => {
    const user = { id: 'u1', email: 'a@b.c' };

    it('passes the request to credential validation and returns the iPop lockout message', async () => {
        const request = { ip: '192.0.2.9' };
        const auth = { validateUserWithDetails: jest.fn().mockResolvedValue({ success: false, errorCode: 'IPOP_LOCKED' }) };
        const strategy = new LocalStrategy(auth as never, makeCache() as never);
        const response = await strategy.validate(request as any, '00012345', 'bad').catch((e: HttpException) => e.getResponse());
        expect(auth.validateUserWithDetails).toHaveBeenCalledWith('00012345', 'bad', request);
        expect(response).toMatchObject({ errorCode: 'IPOP_LOCKED', message: expect.stringMatching(/15 menit.*ICT/) });
    });

    it('returns the same error code for an unknown account and a wrong password', async () => {
        const cache = makeCache();
        const auth = { validateUserWithDetails: jest.fn() };
        const strategy = new LocalStrategy(auth as never, cache as never);

        auth.validateUserWithDetails.mockResolvedValueOnce({ success: false, errorCode: 'USER_NOT_FOUND' });
        const a = await strategy.validate({} as any, 'x@y.z', 'p').catch((e: HttpException) => e.getResponse());
        auth.validateUserWithDetails.mockResolvedValueOnce({ success: false, errorCode: 'WRONG_PASSWORD' });
        const b = await strategy.validate({} as any, 'x@y.z', 'p').catch((e: HttpException) => e.getResponse());

        expect(a).toEqual(b);
    });

    it('still locks the iDesk account after repeated failures when the iPop fallback is locked', async () => {
        const auth = { validateUserWithDetails: jest.fn().mockResolvedValue({ success: false, errorCode: 'IPOP_LOCKED' }) };
        const strategy = new LocalStrategy(auth as never, makeCache() as never);
        for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
            await expect(strategy.validate({} as any, '00012345', 'bad')).rejects.toMatchObject({ status: 401 });
        }
        await expect(strategy.validate({} as any, '00012345', 'bad')).rejects.toMatchObject({ status: 429 });
        expect(auth.validateUserWithDetails).toHaveBeenCalledTimes(MAX_FAILED_LOGINS);
    });

    it('locks the account after too many failures, case-insensitively, and resets on success', async () => {
        const cache = makeCache();
        const auth = { validateUserWithDetails: jest.fn().mockResolvedValue({ success: false, errorCode: 'WRONG_PASSWORD' }) };
        const strategy = new LocalStrategy(auth as never, cache as never);

        for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
            await expect(strategy.validate({} as any, i % 2 ? 'A@B.C' : 'a@b.c', 'bad')).rejects.toMatchObject({ status: 401 });
        }
        auth.validateUserWithDetails.mockResolvedValue({ success: true, user });
        await expect(strategy.validate({} as any, 'a@b.c', 'good')).rejects.toMatchObject({ status: 429 });
        expect(auth.validateUserWithDetails).toHaveBeenCalledTimes(MAX_FAILED_LOGINS);

        cache.store.clear();
        await strategy.validate({} as any, 'a@b.c', 'bad').catch(() => undefined);
        await expect(strategy.validate({} as any, 'a@b.c', 'good')).resolves.toBe(user);
        expect(cache.store.size).toBe(0);
    });
});
