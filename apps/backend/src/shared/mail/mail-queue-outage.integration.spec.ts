import { randomUUID } from 'crypto';
import Bull = require('bull');
import { Queue } from 'bull';
import { MailDispatchService } from './mail-dispatch.service';
import { RedisProxy } from './testing/redis-proxy';

const maybeDescribe = process.env.TEST_REDIS_URL ? describe : describe.skip;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Real Bull and Redis; the app reaches Redis through a proxy that the test cuts or freezes. */
maybeDescribe('queued mail while Redis is unreachable (integration)', () => {
    let proxy: RedisProxy;
    let queue: Queue;
    /** Same queue, straight to Redis: what really got stored. */
    let store: Queue;
    let transport: { send: jest.Mock };
    let dispatch: MailDispatchService;

    const mail = (to: string) => ({ to, subject: 'Laporan', text: 'x' });
    const ready = async () => {
        while (queue.client.status !== 'ready') await pause(20);
    };
    const stored = () => store.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed', 'paused']);
    /** The result and how long it took; `undefined` when still hanging after `limit`. */
    const timed = async <T>(work: Promise<T>, limit = 15_000) => {
        const started = Date.now();
        const result = await Promise.race([work, pause(limit).then(() => undefined)]);
        return { result, ms: Date.now() - started };
    };

    beforeEach(async () => {
        proxy = new RedisProxy(new URL(process.env.TEST_REDIS_URL!));
        await proxy.restore();
        const name = `emails-outage-${randomUUID()}`;
        store = new Bull(name, process.env.TEST_REDIS_URL!);
        queue = new Bull(name, proxy.url);
        transport = { send: jest.fn(async () => ({ success: true })) };
        dispatch = new MailDispatchService(transport as any, queue);
        await ready();
    });

    afterEach(async () => {
        await proxy.restore();
        await ready();
        await queue.close();
        await store.obliterate({ force: true });
        await store.close();
        await proxy.cut();
    });

    it.each(['cut', 'freeze'] as const)('answers by the deadline when Redis is lost (%s) while waiting for the result', async (how) => {
        // No processor: the job stays waiting, so deliver keeps watching it.
        const delivering = timed(dispatch.deliver([mail('ani@example.test')], 3000));
        await pause(800);
        await proxy[how]();
        const { result, ms } = await delivering;
        expect(result).toEqual([{ delivered: false, pending: true }]);
        expect(ms).toBeLessThan(4500);
        expect(transport.send).not.toHaveBeenCalled();
    }, 30_000);

    it('sends directly, without waiting, when Redis is already down', async () => {
        await proxy.cut();
        await pause(200);
        const { result, ms } = await timed(dispatch.deliver([mail('ani@example.test'), mail('budi@example.test')], 3000));
        expect(result).toEqual([{ delivered: true }, { delivered: true }]);
        expect(ms).toBeLessThan(2000);
        const direct = await timed(dispatch.send(mail('cici@example.test')));
        expect(direct.result).toEqual({ success: true });
        expect(transport.send).toHaveBeenCalledTimes(3);
        await proxy.restore();
        await ready();
        await pause(500);
        expect(await stored()).toHaveLength(0);
    }, 30_000);

    it.each(['delivered', 'given up on'] as const)('sends again directly once a retried job was %s', async (ending) => {
        let attempt = 0;
        queue.process('send-email', async (job) => {
            if (++attempt === 1) throw new Error('451 try again later');
            if (ending === 'delivered') return { success: true };
            await job.discard();
            throw new Error('550 user unknown');
        });
        const report = [{ ...mail('ani@example.test'), jobId: 'report-ani' }];
        expect(await dispatch.deliver(report, 3000)).toEqual([expect.objectContaining({ delivered: false, pending: true })]);

        // The retry runs after `deliver` stopped watching.
        const ended = new Promise((resolve) => queue.once(ending === 'delivered' ? 'completed' : 'failed', resolve));
        await (await store.getJob('report-ani'))!.promote();
        await ended;
        await pause(200);
        await proxy.cut();
        await pause(200);

        expect(await dispatch.deliver(report, 3000)).toEqual([{ delivered: true }]);
        expect(transport.send).toHaveBeenCalledTimes(1);
    }, 30_000);

    it('does not send twice when Redis stops answering while the job is being added', async () => {
        proxy.freeze();
        const messages = [{ ...mail('ani@example.test'), jobId: 'report-ani' }, { ...mail('budi@example.test'), jobId: 'report-budi' }];
        const first = await timed(dispatch.deliver(messages, 20_000));
        expect(first.result).toEqual([{ delivered: false, pending: true }, { delivered: false, pending: true }]);
        // One timeout for the whole batch, not one per recipient.
        expect(first.ms).toBeLessThan(7000);
        // Asked again, first with the client still unaware, then while it knows Redis is gone.
        expect((await timed(dispatch.deliver(messages, 20_000))).result).toEqual(first.result);
        await proxy.cut();
        await pause(200);
        expect((await timed(dispatch.deliver(messages, 20_000))).result).toEqual(first.result);
        expect(transport.send).not.toHaveBeenCalled();

        await proxy.restore();
        await ready();
        await pause(1000);
        // The held commands ran once Redis was back: one job per recipient.
        expect((await stored()).map((job) => job.data.to).sort()).toEqual(['ani@example.test', 'budi@example.test']);
        expect(transport.send).not.toHaveBeenCalled();
    }, 60_000);
});
