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

    it('returns the same error code for an unknown account and a wrong password', async () => {
        const cache = makeCache();
        const auth = { validateUserWithDetails: jest.fn() };
        const strategy = new LocalStrategy(auth as never, cache as never);

        auth.validateUserWithDetails.mockResolvedValueOnce({ success: false, errorCode: 'USER_NOT_FOUND' });
        const a = await strategy.validate('x@y.z', 'p').catch((e: HttpException) => e.getResponse());
        auth.validateUserWithDetails.mockResolvedValueOnce({ success: false, errorCode: 'WRONG_PASSWORD' });
        const b = await strategy.validate('x@y.z', 'p').catch((e: HttpException) => e.getResponse());

        expect(a).toEqual(b);
    });

    it('locks the account after too many failures, case-insensitively, and resets on success', async () => {
        const cache = makeCache();
        const auth = { validateUserWithDetails: jest.fn().mockResolvedValue({ success: false, errorCode: 'WRONG_PASSWORD' }) };
        const strategy = new LocalStrategy(auth as never, cache as never);

        for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
            await expect(strategy.validate(i % 2 ? 'A@B.C' : 'a@b.c', 'bad')).rejects.toMatchObject({ status: 401 });
        }
        auth.validateUserWithDetails.mockResolvedValue({ success: true, user });
        await expect(strategy.validate('a@b.c', 'good')).rejects.toMatchObject({ status: 429 });
        expect(auth.validateUserWithDetails).toHaveBeenCalledTimes(MAX_FAILED_LOGINS);

        cache.store.clear();
        await strategy.validate('a@b.c', 'bad').catch(() => undefined);
        await expect(strategy.validate('a@b.c', 'good')).resolves.toBe(user);
        expect(cache.store.size).toBe(0);
    });
});
