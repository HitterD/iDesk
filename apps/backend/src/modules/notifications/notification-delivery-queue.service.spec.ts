import { NotificationDeliveryQueueService } from './notification-delivery-queue.service';
import { NotificationType } from './entities/notification.entity';
import { DeliveryChannel, DeliveryStatus } from './entities/notification-log.entity';
import { CANCELLED_PREFIX } from './utils/delivery-retry.util';

const wibHour = (offset: number) => `${String((new Date().getUTCHours() + 7 + offset + 24) % 24).padStart(2, '0')}:00`;

describe('NotificationDeliveryQueueService.processOne', () => {
    const build = (opts: { prefs?: Record<string, unknown>; user?: unknown; visible?: boolean; emailResult?: Record<string, unknown>; retryCount?: number } = {}) => {
        const log: any = {
            id: 'log-1', channel: DeliveryChannel.EMAIL, status: DeliveryStatus.FAILED, recipient: 'old@kapalapi.co.id',
            retryCount: opts.retryCount ?? 0,
            notification: { id: 'n-1', userId: 'u-1', type: NotificationType.TICKET_NOTE, referenceId: 'note-1', title: 'Diundang', message: 'Catatan', link: '/t/1' },
        };
        const logRepo = { findOne: jest.fn(async () => log), update: jest.fn(async () => undefined), query: jest.fn() };
        const userRepo = { findOne: jest.fn(async () => (opts.user === undefined ? { id: 'u-1', isActive: true } : opts.user)) };
        const center = {
            getOrCreatePreferences: jest.fn(async () => ({
                emailEnabled: true, emailAddress: 'ani@kapalapi.co.id', quietHoursEnabled: false, typeSettings: {}, ...opts.prefs,
            })),
        };
        const email = { send: jest.fn(async () => ({ channel: DeliveryChannel.EMAIL, timestamp: new Date(), success: true, messageId: 'm-1', ...opts.emailResult })) };
        const visibility = { filter: jest.fn(async (_u: string, list: unknown[]) => (opts.visible === false ? [] : list)) };
        const service = new NotificationDeliveryQueueService(
            logRepo as any, userRepo as any, center as any, email as any, { send: jest.fn() } as any, { send: jest.fn() } as any, visibility as any,
        );
        return { service, logRepo, email };
    };

    it('sends to the recipient\'s current address and marks it sent', async () => {
        const { service, logRepo, email } = build();
        await service.processOne('log-1');
        expect(email.send).toHaveBeenCalledWith(expect.objectContaining({ recipient: 'ani@kapalapi.co.id' }));
        expect(logRepo.update).toHaveBeenCalledWith('log-1', expect.objectContaining({
            status: DeliveryStatus.SENT, recipient: 'ani@kapalapi.co.id', retryCount: 1, nextAttemptAt: null,
        }));
    });

    it('cancels without sending when the person lost access to the note', async () => {
        const { service, logRepo, email } = build({ visible: false });
        await service.processOne('log-1');
        expect(email.send).not.toHaveBeenCalled();
        const patch = (logRepo.update.mock.calls[0] as any[])[1];
        expect(patch.status).toBe(DeliveryStatus.PERMANENTLY_FAILED);
        expect(patch.errorMessage.startsWith(CANCELLED_PREFIX)).toBe(true);
    });

    it('cancels when the person turned this email off', async () => {
        const { service, logRepo, email } = build({ prefs: { typeSettings: { TICKET_NOTE: { email: false } } } });
        await service.processOne('log-1');
        expect(email.send).not.toHaveBeenCalled();
        expect((logRepo.update.mock.calls[0] as any[])[1].status).toBe(DeliveryStatus.PERMANENTLY_FAILED);
    });

    it('cancels when the account is no longer active', async () => {
        const { service, email, logRepo } = build({ user: { id: 'u-1', isActive: false } });
        await service.processOne('log-1');
        expect(email.send).not.toHaveBeenCalled();
        expect((logRepo.update.mock.calls[0] as any[])[1].errorMessage).toContain('tidak aktif');
    });

    it('waits for the end of quiet hours without using up a retry', async () => {
        const { service, logRepo, email } = build({ prefs: { quietHoursEnabled: true, quietHoursStart: wibHour(-1), quietHoursEnd: wibHour(2), timezone: 'Asia/Jakarta' } });
        await service.processOne('log-1');
        expect(email.send).not.toHaveBeenCalled();
        const patch = (logRepo.update.mock.calls[0] as any[])[1];
        expect(Object.keys(patch)).toEqual(['nextAttemptAt']);
        expect(patch.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('schedules the next retry after another failure', async () => {
        const { service, logRepo } = build({ retryCount: 2, emailResult: { success: false, error: 'ETIMEDOUT' } });
        const before = Date.now();
        await service.processOne('log-1');
        const patch = (logRepo.update.mock.calls[0] as any[])[1];
        expect(patch).toMatchObject({ status: DeliveryStatus.FAILED, retryCount: 3 });
        expect(Math.round((patch.nextAttemptAt.getTime() - before) / 60_000)).toBe(30);
    });

    it('gives up after the eighth retry', async () => {
        const { service, logRepo } = build({ retryCount: 7, emailResult: { success: false, error: 'ETIMEDOUT' } });
        await service.processOne('log-1');
        expect((logRepo.update.mock.calls[0] as any[])[1]).toMatchObject({ status: DeliveryStatus.PERMANENTLY_FAILED, retryCount: 8 });
    });
});
