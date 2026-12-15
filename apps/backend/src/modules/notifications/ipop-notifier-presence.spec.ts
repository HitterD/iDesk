import * as webpush from 'web-push';
import { PUSH_TEST_TYPE, PushChannelService } from './channels/push-channel.service';
import { PushSubscriptionController } from './push-subscription.controller';
import {
    IpopNotifierPresenceService,
    NOTIFIER_PRESENCE_CACHE_SECONDS,
    NOTIFIER_PRESENCE_DEADLINE_MS,
    NOTIFIER_PRESENCE_MAX_PARALLEL,
    NOTIFIER_PRESENCE_PATH,
} from './ipop-notifier-presence.service';

jest.mock('web-push', () => ({
    setVapidDetails: jest.fn(),
    generateVAPIDKeys: jest.fn(),
    sendNotification: jest.fn(async () => undefined),
}));

const ENV = {
    IPOP_BASE_URL: 'https://ipop.example/',
    IPOP_CLIENT_ID: 'ipop',
    IPOP_CLIENT_SECRET: 's'.repeat(32),
};

function presenceService(env: Record<string, string | undefined> = ENV, email: string | null = 'budi@santos.co.id') {
    const users = { findOne: jest.fn(async () => (email === null ? null : { id: 'user-1', email })) };
    const store = new Map<string, unknown>();
    const cache = {
        getAsync: jest.fn(async (key: string) => (store.has(key) ? store.get(key) : null)),
        setAsync: jest.fn(async (key: string, value: unknown) => { store.set(key, value); }),
    };
    const service = new IpopNotifierPresenceService({ get: (key: string) => env[key] } as never, users as never, cache as never);
    return { service, users, cache };
}

function answerWith(body: unknown, ok = true, status = 200): jest.SpyInstance {
    return jest.spyOn(global, 'fetch').mockResolvedValue({ ok, status, json: async () => body } as Response);
}

describe('IpopNotifierPresenceService', () => {
    afterEach(() => jest.restoreAllMocks());

    it('asks iPop with a signed POST for the user email and reports online', async () => {
        const fetchSpy = answerWith({ online: true });
        const { service } = presenceService();

        await expect(service.isOnline('user-1')).resolves.toBe(true);

        const [url, init] = fetchSpy.mock.calls[0];
        expect(url).toBe(`https://ipop.example${NOTIFIER_PRESENCE_PATH}`);
        expect(init.method).toBe('POST');
        expect(init.body).toBe('{"email":"budi@santos.co.id"}');
        expect(init.headers).toEqual(expect.objectContaining({ 'x-ipop-client-id': 'ipop', 'x-ipop-signature': expect.any(String) }));
    });

    it('reports offline when iPop says so', async () => {
        answerWith({ online: false });
        await expect(presenceService().service.isOnline('user-1')).resolves.toBe(false);
    });

    it.each([
        ['an HTTP error', () => answerWith({}, false, 503)],
        ['a network error', () => jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'))],
        ['a timeout', () => jest.spyOn(global, 'fetch').mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))],
        ['an unexpected body', () => answerWith({ status: 'ok' })],
    ])('fails open (offline) on %s', async (_label, arrange) => {
        arrange();
        await expect(presenceService().service.isOnline('user-1')).resolves.toBe(false);
    });

    it('caches the answer per user for 30 seconds, including a failed lookup', async () => {
        const fetchSpy = answerWith({ online: true });
        const { service, cache } = presenceService();

        await service.isOnline('user-1');
        await service.isOnline('user-1');

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(cache.setAsync).toHaveBeenCalledWith('ipop:notifier-presence:user-1', true, NOTIFIER_PRESENCE_CACHE_SECONDS);

        fetchSpy.mockRejectedValue(new Error('down'));
        await service.isOnline('user-2');
        await service.isOnline('user-2');
        expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('shares one lookup between concurrent callers for the same user', async () => {
        const fetchSpy = answerWith({ online: true });
        const { service } = presenceService();

        await expect(Promise.all([service.isOnline('user-1'), service.isOnline('user-1')])).resolves.toEqual([true, true]);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('limits parallel lookups and still answers every user', async () => {
        let running = 0;
        let peak = 0;
        jest.spyOn(global, 'fetch').mockImplementation(async () => {
            running++;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, 5));
            running--;
            return { ok: true, status: 200, json: async () => ({ online: true }) } as Response;
        });
        const { service } = presenceService();
        const ids = Array.from({ length: NOTIFIER_PRESENCE_MAX_PARALLEL * 3 }, (_, i) => `user-${i}`);

        const answers = await Promise.all(ids.map((id) => service.isOnline(id)));

        expect(answers.every(Boolean)).toBe(true);
        expect(peak).toBe(NOTIFIER_PRESENCE_MAX_PARALLEL);
    });

    it('gives up after the deadline for many recipients when iPop hangs, so every push goes out', async () => {
        jest.useFakeTimers();
        try {
            jest.spyOn(global, 'fetch').mockImplementation(() => new Promise<Response>(() => undefined));
            const { service } = presenceService();
            const ids = Array.from({ length: NOTIFIER_PRESENCE_MAX_PARALLEL * 5 }, (_, i) => `user-${i}`);

            const answers = Promise.all(ids.map((id) => service.isOnline(id)));
            await jest.advanceTimersByTimeAsync(NOTIFIER_PRESENCE_DEADLINE_MS);

            await expect(answers).resolves.toEqual(ids.map(() => false));
        } finally {
            jest.useRealTimers();
        }
    });

    it('still caches the real answer of a lookup that finished after the deadline', async () => {
        jest.useFakeTimers();
        try {
            let finish!: (res: Response) => void;
            jest.spyOn(global, 'fetch').mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
            const { service, cache } = presenceService();

            const first = service.isOnline('user-1');
            await jest.advanceTimersByTimeAsync(NOTIFIER_PRESENCE_DEADLINE_MS);
            await expect(first).resolves.toBe(false);

            finish({ ok: true, status: 200, json: async () => ({ online: true }) } as Response);
            await jest.advanceTimersByTimeAsync(0);

            expect(cache.setAsync).toHaveBeenCalledWith('ipop:notifier-presence:user-1', true, NOTIFIER_PRESENCE_CACHE_SECONDS);
            await expect(service.isOnline('user-1')).resolves.toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it('does not call iPop for a user without an email', async () => {
        const fetchSpy = answerWith({ online: true });
        await expect(presenceService(ENV, null).service.isOnline('user-1')).resolves.toBe(false);
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it.each([
        ['the base URL is missing', { ...ENV, IPOP_BASE_URL: undefined }],
        ['the client secret is missing', { ...ENV, IPOP_CLIENT_SECRET: '' }],
        ['the flag turns it off', { ...ENV, IPOP_NOTIFIER_PRESENCE_ENABLED: 'false' }],
    ])('is off and never calls iPop when %s', async (_label, env) => {
        const fetchSpy = answerWith({ online: true });
        const { service } = presenceService(env);

        expect(service.isEnabled()).toBe(false);
        await expect(service.isOnline('user-1')).resolves.toBe(false);
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

describe('Web Push while the iPop Notifier is online', () => {
    beforeEach(() => jest.clearAllMocks());

    function channel(online: boolean | Error) {
        const presence = { isOnline: jest.fn(async () => { if (online instanceof Error) throw online; return online; }) };
        const repo = {
            find: jest.fn(async () => [{ id: 'sub-1', endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a', failedAttempts: 0 }]),
            update: jest.fn(async () => undefined),
        };
        const cache = { getAsync: jest.fn(async () => null), setAsync: jest.fn(async () => undefined) };
        const config = { get: (key: string) => ({ VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' } as Record<string, string>)[key] };
        const service = new PushChannelService(repo as never, config as never, cache as never, {} as never, presence as never);
        return { service, presence, repo };
    }
    const payload = (type = 'TICKET_ASSIGNED') => ({
        notificationId: 'n-1', recipient: 'user-1', title: 'Tiket baru', body: 'Isi', data: { type, link: '/tickets/1' },
    });

    it('skips the push when the Notifier is online, as handled (not a failure that gets retried)', async () => {
        const { service, repo } = channel(true);
        await service.onApplicationBootstrap();

        const result = await service.send(payload());

        expect(result).toEqual(expect.objectContaining({ success: true, skipped: true }));
        expect(result.error).toBeUndefined();
        expect(webpush.sendNotification).not.toHaveBeenCalled();
        expect(repo.find).not.toHaveBeenCalled();
    });

    it('sends the push when the Notifier is offline', async () => {
        const { service } = channel(false);
        await service.onApplicationBootstrap();

        const result = await service.send(payload());

        expect(result.success).toBe(true);
        expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    });

    it('still sends the test toast while the Notifier is online', async () => {
        const { service, presence } = channel(true);
        await service.onApplicationBootstrap();

        const result = await service.send(payload(PUSH_TEST_TYPE));

        expect(result.success).toBe(true);
        expect(presence.isOnline).not.toHaveBeenCalled();
        expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    });
});

describe('PushSubscriptionController notifier presence', () => {
    it('reports the signed-in user presence', async () => {
        const presence = { isOnline: jest.fn(async () => true) };
        const controller = new PushSubscriptionController({} as never, presence as never);

        await expect(controller.getNotifierPresence({ user: { userId: 'user-1' } })).resolves.toEqual({ online: true });
        expect(presence.isOnline).toHaveBeenCalledWith('user-1');
    });
});
