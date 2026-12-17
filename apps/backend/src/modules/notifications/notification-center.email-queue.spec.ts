import { NotificationCenterService } from './notification-center.service';
import { NotificationType } from './entities/notification.entity';
import { DeliveryChannel, DeliveryStatus } from './entities/notification-log.entity';

/** "HH:00" in Jakarta, `offset` hours from now: quiet hours around the current time. */
const wibHour = (offset: number) => `${String((new Date().getUTCHours() + 7 + offset + 24) % 24).padStart(2, '0')}:00`;

/** How the center hands email to the delivery queue: a failed first try, and quiet hours. */
describe('NotificationCenterService email queueing', () => {
    const build = (prefs: Record<string, unknown>, emailResult: Record<string, unknown>) => {
        const logs: any[] = [];
        const logRepo = {
            save: jest.fn(async (l: any) => { const row = { id: `log-${logs.length + 1}`, ...l }; logs.push(row); return row; }),
            update: jest.fn(async (id: string, patch: any) => { Object.assign(logs.find(l => l.id === id), patch); }),
        };
        const notificationRepo = {
            findOne: jest.fn(async () => null),
            create: jest.fn((d: any) => ({ id: 'n-1', ...d })),
            save: jest.fn(async (n: any) => n),
        };
        const preferenceRepo = {
            findOne: jest.fn(async () => ({
                userId: 'u-1', inAppEnabled: true, emailEnabled: true, pushEnabled: false, digestEnabled: false,
                emailAddress: 'ani@kapalapi.co.id', quietHoursEnabled: false, timezone: 'Asia/Jakarta', ...prefs,
            })),
        };
        const userRepo = { findOne: jest.fn(async () => ({ id: 'u-1', email: 'ani@kapalapi.co.id' })) };
        const inApp = { isAvailable: () => true, send: jest.fn(async () => ({ success: true, channel: DeliveryChannel.IN_APP, timestamp: new Date() })) };
        const email = { isAvailable: () => true, send: jest.fn(async () => ({ channel: DeliveryChannel.EMAIL, timestamp: new Date(), ...emailResult })) };
        const push = { isAvailable: () => false, send: jest.fn() };
        const service = new NotificationCenterService(
            {} as any, { server: { to: () => ({ emit: jest.fn() }) } } as any, notificationRepo as any, preferenceRepo as any,
            logRepo as any, userRepo as any, email as any, inApp as any, push as any, {} as any, {} as any,
        );
        service.onModuleInit();
        return { service, logs, email };
    };
    const invite = {
        userId: 'u-1', type: NotificationType.TICKET_UPDATED, title: 'Diundang', message: 'Anda diundang',
        channels: [DeliveryChannel.IN_APP, DeliveryChannel.EMAIL],
    };

    it('queues a failed email for its first retry a minute later', async () => {
        const { service, logs } = build({}, { success: false, error: 'connect ETIMEDOUT' });
        const before = Date.now();
        await service.send(invite);
        const emailLog = logs.find(l => l.channel === DeliveryChannel.EMAIL);
        expect(emailLog.status).toBe(DeliveryStatus.FAILED);
        const waitMs = emailLog.nextAttemptAt.getTime() - before;
        expect(waitMs).toBeGreaterThanOrEqual(59_000);
        expect(waitMs).toBeLessThan(70_000);
    });

    it('does not retry an address the mail server rejected', async () => {
        const { service, logs } = build({}, { success: false, permanent: true, error: '550 5.1.1 User unknown' });
        await service.send(invite);
        const emailLog = logs.find(l => l.channel === DeliveryChannel.EMAIL);
        expect(emailLog).toMatchObject({ status: DeliveryStatus.PERMANENTLY_FAILED, nextAttemptAt: null });
    });

    it('holds the email until quiet hours end instead of dropping it', async () => {
        const { service, logs, email } = build(
            { quietHoursEnabled: true, quietHoursStart: wibHour(-1), quietHoursEnd: wibHour(2) }, { success: true },
        );
        await service.send(invite);
        expect(email.send).not.toHaveBeenCalled();
        const emailLog = logs.find(l => l.channel === DeliveryChannel.EMAIL);
        expect(emailLog).toMatchObject({ status: DeliveryStatus.PENDING, recipient: 'ani@kapalapi.co.id' });
        expect(emailLog.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });
});
