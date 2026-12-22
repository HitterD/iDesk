import { ZoomBookingService, addDaysToDateStr, wibNow } from '../zoom-booking.service';

/**
 * Zoom ends a meeting when the next booking on the same account starts. When several
 * accounts are free, the booking goes to one with room after its end time.
 */
describe('ZoomBookingService account choice', () => {
    const settings = {
        id: 's1', advanceBookingDays: 30, workingDays: [0, 1, 2, 3, 4, 5, 6], blockedDates: [] as string[],
        allowedDurations: [30, 60], maxBookingPerUserPerDay: 5,
    };
    const accounts = [
        { id: 'acc-1', email: 'zoom1@example.com', name: 'Zoom 1', isActive: true },
        { id: 'acc-2', email: 'zoom2@example.com', name: 'Zoom 2', isActive: true },
    ];

    const build = (nextStartByAccount: Record<string, string | null>) => {
        const makeQb = () => {
            let accountId = '';
            const qb: any = {
                select: jest.fn().mockReturnThis(),
                where: jest.fn((_sql: string, params?: { accountId?: string }) => { accountId = params?.accountId ?? accountId; return qb; }),
                andWhere: jest.fn().mockReturnThis(),
                getOne: jest.fn().mockResolvedValue(null),
                getCount: jest.fn().mockResolvedValue(0),
                getRawOne: jest.fn(async () => ({ nextStart: nextStartByAccount[accountId] ?? null })),
            };
            return qb;
        };
        const txQb = { where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getCount: jest.fn().mockResolvedValue(0) };
        const queryRunner = {
            connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(),
            query: jest.fn().mockResolvedValue([]),
            manager: {
                createQueryBuilder: jest.fn(() => txQb),
                create: jest.fn((_e, data) => ({ ...data, id: 'b-1' })),
                save: jest.fn(async (e) => e),
                count: jest.fn().mockResolvedValue(0),
            },
        };
        const bookingRepo = { createQueryBuilder: jest.fn(makeQb), count: jest.fn().mockResolvedValue(0), find: jest.fn().mockResolvedValue([]), findOne: jest.fn() };
        const zoomApi = {
            isConfigured: () => true,
            createMeeting: jest.fn().mockResolvedValue({ id: 555, join_url: 'j', start_url: 's', password: 'p', host_email: 'zoom@example.com', settings: {} }),
            deleteMeeting: jest.fn().mockResolvedValue(undefined),
        };
        const service = new ZoomBookingService(
            { logAsync: jest.fn() } as any,
            bookingRepo as any,
            { find: jest.fn().mockResolvedValue(accounts), findOne: jest.fn(async ({ where }: any) => accounts.find((a) => a.id === where?.id) ?? accounts[0]) } as any,
            { findOne: jest.fn() } as any,
            {} as any,
            { findOne: jest.fn().mockResolvedValue(settings) } as any,
            {} as any,
            { createQueryRunner: () => queryRunner, getRepository: () => bookingRepo } as any,
            zoomApi as any,
            { emit: jest.fn() } as any,
        );
        return { service, queryRunner };
    };

    const dto = () => ({ title: 'Sync', bookingDate: addDaysToDateStr(wibNow().dateStr, 1), startTime: '10:00', durationMinutes: 60 });
    const lockedAccount = (queryRunner: { query: jest.Mock }) => String(queryRunner.query.mock.calls[0][1][0]).split(':')[1];

    it('skips the account booked again right at the end time', async () => {
        const { service, queryRunner } = build({ 'acc-1': '11:00:00', 'acc-2': null });
        await service.createBooking(dto() as any, { userId: 'u-1' });
        expect(lockedAccount(queryRunner)).toBe('acc-2');
    });

    it('keeps the first account when it has room after the end', async () => {
        const { service, queryRunner } = build({ 'acc-1': '12:00:00', 'acc-2': null });
        await service.createBooking(dto() as any, { userId: 'u-1' });
        expect(lockedAccount(queryRunner)).toBe('acc-1');
    });
});
