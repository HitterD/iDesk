import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ZoomBookingService, addDaysToDateStr, wibNow } from '../zoom-booking.service';
import { BookingStatus } from '../../enums/booking-status.enum';
import { UserRole } from '../../../users/enums/user-role.enum';
import { OTHER_BOOKER_LABEL, OTHER_BOOKING_TITLE, mayDoubleBook, seesOthersBookings } from '../calendar-privacy';

/**
 * Requesters (role USER) see their own Zoom bookings in full and only busy times for
 * everyone else's; ICT staff and managers keep the full calendar. Emergency double
 * booking is refused for requesters on the server, not only hidden in the form.
 */
describe('Zoom booking privacy for requesters', () => {
    const settings = {
        id: 's1',
        advanceBookingDays: 30,
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        blockedDates: [] as string[],
        allowedDurations: [30, 60, 120],
        slotStartTime: '08:00',
        slotEndTime: '12:00',
        slotIntervalMinutes: 60,
        maxBookingPerUserPerDay: 5,
    };
    const day = '2026-09-25';
    const bookingRow = (over: Record<string, unknown>) => ({
        bookingDate: day,
        durationMinutes: 120,
        isExternal: false,
        isDoubleBooking: false,
        zoomAccountId: 'acc-1',
        status: BookingStatus.CONFIRMED,
        zoomAccount: { id: 'acc-1', name: 'Zoom 1', colorHex: '#1E40AF' },
        ...over,
    });
    const rows = [
        bookingRow({
            id: 'mine-1', title: 'Rapat saya', startTime: '08:00:00', endTime: '09:00:00', durationMinutes: 60,
            bookedByUserId: 'me', bookedByUser: { id: 'me', fullName: 'Saya Sendiri', email: 'me@example.com' },
            meeting: { id: 'm-1', joinUrl: 'https://zoom.us/j/mine' },
        }),
        bookingRow({
            id: 'other-1', title: 'Rapat direksi', startTime: '09:00:00', endTime: '11:00:00',
            bookedByUserId: 'boss', bookedByUser: { id: 'boss', fullName: 'Pak Direktur', email: 'boss@example.com', department: 'BOD' },
            meeting: { id: 'm-2', joinUrl: 'https://zoom.us/j/other' },
        }),
    ];

    const calendarService = () => {
        const qb: any = {};
        for (const fn of ['select', 'innerJoin', 'leftJoin', 'addSelect', 'where', 'andWhere', 'orderBy']) qb[fn] = jest.fn().mockReturnValue(qb);
        qb.getMany = jest.fn().mockResolvedValue(rows);
        return new ZoomBookingService(
            { logAsync: jest.fn() } as any,
            { createQueryBuilder: jest.fn(() => qb) } as any,
            { findOne: jest.fn().mockResolvedValue({ id: 'acc-1', name: 'Zoom 1' }) } as any,
            {} as any,
            {} as any,
            { findOne: jest.fn().mockResolvedValue(settings) } as any,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
        );
    };

    const start = new Date(`${day}T00:00:00`);
    const end = new Date(`${day}T23:59:59`);
    const mergedAt = async (role: string | undefined, time: string) => {
        const result = await calendarService().getMergedCalendar(start, end, 'me', role);
        return result[0].slots.find((s) => s.time === time)!;
    };

    describe('roles', () => {
        it('gives the full calendar and double booking to ICT staff and managers only', () => {
            for (const role of [UserRole.ADMIN, UserRole.AGENT_OPERATIONAL_SUPPORT, UserRole.AGENT_ADMIN, UserRole.MANAGER]) {
                expect(seesOthersBookings(role)).toBe(true);
                expect(mayDoubleBook(role)).toBe(true);
            }
            for (const role of [UserRole.USER, UserRole.HC_ADMIN, undefined, 'SOMETHING_NEW']) {
                expect(seesOthersBookings(role)).toBe(false);
                expect(mayDoubleBook(role)).toBe(false);
            }
        });
    });

    describe('merged calendar', () => {
        it('sends a requester only the account and time of someone else\'s booking', async () => {
            const [other] = (await mergedAt(UserRole.USER, '09:00')).bookings;
            expect(other).toEqual({
                id: 'busy-1',
                title: OTHER_BOOKING_TITLE,
                bookedBy: OTHER_BOOKER_LABEL,
                durationMinutes: 120,
                startTime: '09:00',
                endTime: '11:00',
                isExternal: false,
                isDoubleBooking: false,
                zoomAccountId: 'acc-1',
                accountColorHex: '#1E40AF',
            });
            expect(JSON.stringify(await calendarService().getMergedCalendar(start, end, 'me', UserRole.USER)))
                .not.toMatch(/Rapat direksi|Pak Direktur|boss|other-1|zoom\.us\/j\/other|BOD/);
        });

        it('keeps the stand-in id the same across the slots one booking covers', async () => {
            const nine = (await mergedAt(UserRole.USER, '09:00')).bookings[0];
            const ten = (await mergedAt(UserRole.USER, '10:00')).bookings[0];
            expect(nine.id).toBe(ten.id);
        });

        it('still sends a requester their own booking in full', async () => {
            const slot = await mergedAt(UserRole.USER, '08:00');
            expect(slot.isMyBooking).toBe(true);
            expect(slot.bookings[0]).toMatchObject({
                id: 'mine-1', title: 'Rapat saya', bookedBy: 'Saya', joinUrl: 'https://zoom.us/j/mine',
            });
        });

        it('hides others\' details when the role is missing', async () => {
            expect((await mergedAt(undefined, '09:00')).bookings[0].title).toBe(OTHER_BOOKING_TITLE);
        });

        it('keeps the full data for an admin, without anyone else\'s join link', async () => {
            const [other] = (await mergedAt(UserRole.ADMIN, '09:00')).bookings;
            expect(other).toMatchObject({
                id: 'other-1', title: 'Rapat direksi', bookedBy: 'Pak Direktur', bookedByUserId: 'boss', email: 'boss@example.com',
            });
            expect(other.joinUrl).toBeUndefined();
        });
    });

    describe('single account calendar', () => {
        const slotAt = async (role: string, time: string) => {
            const result = await calendarService().getCalendar('acc-1', start, end, 'me', role);
            return result[0].slots.find((s) => s.time === time)!;
        };

        it('sends a requester no title, name or join link for someone else\'s booking', async () => {
            const slot = await slotAt(UserRole.USER, '09:00');
            expect(slot.status).toBe('booked');
            expect(slot.booking).toMatchObject({ title: OTHER_BOOKING_TITLE, bookedBy: OTHER_BOOKER_LABEL, startTime: '09:00', endTime: '11:00' });
            expect(slot.booking?.joinUrl).toBeUndefined();
            expect(slot.booking?.id).not.toBe('other-1');
        });

        it('keeps a requester\'s own booking, id included, so rescheduling can skip it', async () => {
            const slot = await slotAt(UserRole.USER, '08:00');
            expect(slot.status).toBe('my_booking');
            expect(slot.booking).toMatchObject({ id: 'mine-1', title: 'Rapat saya', joinUrl: 'https://zoom.us/j/mine' });
        });

        it('keeps the full data for an admin', async () => {
            const slot = await slotAt(UserRole.ADMIN, '09:00');
            expect(slot.booking).toMatchObject({ id: 'other-1', title: 'Rapat direksi', bookedBy: 'Pak Direktur', joinUrl: 'https://zoom.us/j/other' });
        });
    });

    describe('booking details', () => {
        const detailService = () => {
            const booking = {
                id: 'other-1', title: 'Rapat direksi', bookedByUserId: 'boss',
                participants: [{ email: 'guest@example.com' }],
            };
            return new ZoomBookingService(
                { logAsync: jest.fn() } as any,
                { findOne: jest.fn().mockResolvedValue(booking) } as any,
                {} as any,
                { findOne: jest.fn().mockResolvedValue({ joinUrl: 'https://zoom.us/j/other' }) } as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
            );
        };

        it('refuses a requester who neither booked nor was invited', async () => {
            await expect(detailService().getBooking('other-1', { userId: 'me', role: UserRole.USER, email: 'me@example.com' }))
                .rejects.toBeInstanceOf(ForbiddenException);
        });

        it('lets an invited requester open it', async () => {
            const result = await detailService().getBooking('other-1', { userId: 'me', role: UserRole.USER, email: 'Guest@example.com' });
            expect(result.meeting).toMatchObject({ joinUrl: 'https://zoom.us/j/other' });
        });

        it('lets an admin open it', async () => {
            const result = await detailService().getBooking('other-1', { userId: 'me', role: UserRole.ADMIN });
            expect(result.title).toBe('Rapat direksi');
        });
    });

    describe('emergency double booking', () => {
        // Every account already has exactly one meeting at the requested time.
        const fullService = () => {
            const makeQb = () => {
                const qb: any = {};
                for (const fn of ['select', 'where', 'andWhere']) qb[fn] = jest.fn().mockReturnValue(qb);
                qb.getOne = jest.fn().mockResolvedValue({ id: 'taken' });
                qb.getCount = jest.fn().mockResolvedValue(1);
                return qb;
            };
            const service = new ZoomBookingService(
                { logAsync: jest.fn() } as any,
                { createQueryBuilder: jest.fn(makeQb) } as any,
                { find: jest.fn().mockResolvedValue([{ id: 'acc-1', isActive: true }, { id: 'acc-2', isActive: true }]) } as any,
                {} as any,
                {} as any,
                { findOne: jest.fn().mockResolvedValue(settings) } as any,
                {} as any,
                {} as any,
                {} as any,
                {} as any,
            );
            const create = jest.spyOn(service, '_createSingleBooking').mockResolvedValue({ id: 'new' } as any);
            return { service, create };
        };
        const dto = {
            title: 'Darurat', bookingDate: addDaysToDateStr(wibNow().dateStr, 1), startTime: '10:00', durationMinutes: 60,
            allowDoubleBooking: true,
        };

        it('refuses it for a requester even when the request asks for it', async () => {
            const { service, create } = fullService();
            await expect(service.createBooking(dto as any, { userId: 'me', role: UserRole.USER }))
                .rejects.toBeInstanceOf(ConflictException);
            expect(create).not.toHaveBeenCalled();
        });

        it('allows it for ICT staff', async () => {
            const { service, create } = fullService();
            await service.createBooking(dto as any, { userId: 'agent', role: UserRole.AGENT_OPERATIONAL_SUPPORT });
            expect(create).toHaveBeenCalledTimes(1);
            expect(create.mock.calls[0][8]).toBe(true);
        });
    });
});
