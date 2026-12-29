import { EmailProcessor } from './email.processor';
import { EMAIL_JOB_OPTIONS, MailDispatchService, QUEUE_COMMAND_TIMEOUT_MS } from './mail-dispatch.service';

describe('EmailProcessor retries', () => {
    const job = (data: Record<string, unknown> = {}) => ({ id: 'j1', data: { to: 'ani@kapalapi.co.id', subject: 'Hi', template: 'x', context: {}, ...data }, discard: jest.fn() });

    it('stops retrying an address the mail server rejected', async () => {
        const processor = new EmailProcessor({ send: jest.fn(async () => ({ success: false, error: '550 5.1.1 User unknown' })) } as any);
        const j = job();
        await expect(processor.handleSendEmail(j as any)).rejects.toThrow('550');
        expect(j.discard).toHaveBeenCalled();
    });

    it('keeps retrying when the server is only unreachable', async () => {
        const processor = new EmailProcessor({ send: jest.fn(async () => ({ success: false, error: 'connect ETIMEDOUT' })) } as any);
        const j = job();
        await expect(processor.handleSendEmail(j as any)).rejects.toThrow('ETIMEDOUT');
        expect(j.discard).not.toHaveBeenCalled();
    });
});

describe('MailDispatchService queue schedule', () => {
    it('retries for about 17 hours before giving up', async () => {
        const add = jest.fn(async () => ({ id: '1' }));
        const dispatch = new MailDispatchService({} as any, { add, on: jest.fn() } as any);
        await dispatch.send({ to: 'ani@kapalapi.co.id', subject: 'Hi' });
        expect(add).toHaveBeenCalledWith('send-email', expect.anything(), EMAIL_JOB_OPTIONS);
        const { attempts, backoff } = EMAIL_JOB_OPTIONS;
        const totalMinutes = Array.from({ length: attempts - 1 }, (_, i) => (backoff.delay * 2 ** i) / 60_000).reduce((a, b) => a + b, 0);
        expect(totalMinutes).toBeGreaterThan(16 * 60);
        expect(totalMinutes).toBeLessThan(18 * 60);
    });

    it('puts failed jobs back for one more try', async () => {
        const retry = jest.fn(async () => undefined);
        const dispatch = new MailDispatchService({} as any, { getFailed: jest.fn(async () => [{ id: 1, retry }, { id: 2, retry }]), on: jest.fn() } as any);
        expect(await dispatch.retryFailedJobs()).toBe(2);
    });
});

describe('MailDispatchService when Redis never takes the job', () => {
    afterEach(() => jest.useRealTimers());

    it('answers after the command timeout, then sends directly once the client gives up', async () => {
        jest.useFakeTimers();
        let giveUp!: (error: Error) => void;
        const add = jest.fn(() => new Promise((_, reject) => (giveUp = reject)));
        const send = jest.fn(async () => ({ success: true }));
        const dispatch = new MailDispatchService({ send } as any, { add, on: jest.fn() } as any);

        const answer = dispatch.send({ to: 'ani@kapalapi.co.id', subject: 'Hi' });
        await jest.advanceTimersByTimeAsync(QUEUE_COMMAND_TIMEOUT_MS);
        await expect(answer).resolves.toEqual({ success: true, queued: true });
        expect(send).not.toHaveBeenCalled();

        giveUp(new Error('Reached the max retries per request limit'));
        await jest.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledTimes(1);
    });
});

describe('EmailProcessor and finished jobs', () => {
    const sent = jest.fn(async () => ({ success: true }));
    const job = (update: jest.Mock) => ({ id: 'j2', data: { to: 'ani@kapalapi.co.id', subject: 'Hi', text: 'x', attachments: [{ filename: 'a', content: 'eA==', encoding: 'base64' }] }, discard: jest.fn(), update });

    it('drops the file bytes of a delivered job', async () => {
        const j = job(jest.fn(async () => undefined));
        await new EmailProcessor({ send: sent } as any).handleSendEmail(j as any);
        expect(j.update).toHaveBeenCalledWith({ to: 'ani@kapalapi.co.id', subject: 'Hi', text: 'x', attachments: undefined });
    });

    it('does not fail (and so re-send) a delivered mail when dropping the bytes fails', async () => {
        const j = job(jest.fn(async () => { throw new Error('redis gone'); }));
        await expect(new EmailProcessor({ send: sent } as any).handleSendEmail(j as any)).resolves.toMatchObject({ success: true });
    });
});
