import { EmailProcessor } from './email.processor';
import { EMAIL_JOB_OPTIONS, MailDispatchService } from './mail-dispatch.service';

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
        const add = jest.fn(async () => undefined);
        const dispatch = new MailDispatchService({} as any, { add } as any);
        await dispatch.send({ to: 'ani@kapalapi.co.id', subject: 'Hi' });
        expect(add).toHaveBeenCalledWith('send-email', expect.anything(), EMAIL_JOB_OPTIONS);
        const { attempts, backoff } = EMAIL_JOB_OPTIONS;
        const totalMinutes = Array.from({ length: attempts - 1 }, (_, i) => (backoff.delay * 2 ** i) / 60_000).reduce((a, b) => a + b, 0);
        expect(totalMinutes).toBeGreaterThan(16 * 60);
        expect(totalMinutes).toBeLessThan(18 * 60);
    });

    it('puts failed jobs back for one more try', async () => {
        const retry = jest.fn(async () => undefined);
        const dispatch = new MailDispatchService({} as any, { getFailed: jest.fn(async () => [{ id: 1, retry }, { id: 2, retry }]) } as any);
        expect(await dispatch.retryFailedJobs()).toBe(2);
    });
});
