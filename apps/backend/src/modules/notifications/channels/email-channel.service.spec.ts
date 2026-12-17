import { EmailChannelService } from './email-channel.service';

describe('EmailChannelService result flags', () => {
    const send = (result: Record<string, unknown>) =>
        new EmailChannelService({ send: jest.fn(async () => result) } as any)
            .send({ notificationId: 'n1', recipient: 'ani@kapalapi.co.id', title: 'T', body: 'B' } as any);

    it('marks a rejected address as permanent', async () => {
        expect(await send({ success: false, error: '550 5.1.1 User unknown' })).toMatchObject({ success: false, permanent: true });
    });

    it('leaves a connection error retryable', async () => {
        expect(await send({ success: false, error: 'connect ETIMEDOUT' })).toMatchObject({ success: false, permanent: false });
    });

    it('passes on that email was switched off', async () => {
        expect(await send({ success: false, skipped: true, error: 'Email notification is disabled' })).toMatchObject({ success: false, skipped: true });
    });
});
