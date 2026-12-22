import {
    Injectable,
    Logger,
    NotFoundException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { Repository, Between, In, LessThanOrEqual, MoreThanOrEqual, DataSource, Not, IsNull } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { ZoomBooking, ZoomAccount, ZoomMeeting, ZoomParticipant, ZoomSettings, ZoomAuditLog } from '../entities';
import { pickAccountWithRoom, toMinutes as toMinutesOf, type FreeAccountCandidate } from './account-pick';
import { withOpenBookingWindow } from './booking-window';
import {
    OTHER_BOOKER_LABEL,
    OTHER_BOOKING_TITLE,
    createBookingIdMasker,
    mayDoubleBook,
    seesOthersBookings,
} from './calendar-privacy';
import { BookingStatus } from '../enums/booking-status.enum';
import { CreateBookingDto, CancelBookingDto, SendReminderDto } from '../dto';
import { ZoomApiAdapter } from '../adapters/zoom-api.adapter';
import { ZoomNotificationService } from './zoom-notification.service';
import { ZoomQueueService } from './zoom-queue.service';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import { AuditService } from '../../audit/audit.service';
import { AuditAction } from '../../audit/entities/audit-log.entity';
import { RRuleUtil } from '../utils/rrule.util';
import { randomUUID } from 'crypto';

export interface CalendarSlot {
    date: string;
    time: string;
    endTime: string;
    status: 'available' | 'booked' | 'my_booking' | 'blocked' | 'external';
    booking?: {
        id: string;
        title: string;
        bookedBy: string;
        bookedByUserId?: string;
        durationMinutes: number;
        startTime: string;  // Actual booking start time (HH:mm)
        endTime: string;    // Actual booking end time (HH:mm)
        isExternal?: boolean;
        joinUrl?: string;
        department?: string;
        email?: string;
        isDoubleBooking?: boolean;
    };
}

export interface CalendarDay {
    date: string;
    dayOfWeek: number;
    isWorkingDay: boolean;
    isBlocked: boolean;
    slots: CalendarSlot[];
}

export interface MergedCalendarBooking extends NonNullable<CalendarSlot['booking']> {
    zoomAccountId: string;
    accountColorHex: string;
}

export interface MergedCalendarSlot {
    date: string;
    time: string;
    endTime: string;
    status: CalendarSlot['status'];
    bookings: MergedCalendarBooking[];
    bookingsOverflow: number;
    isMyBooking: boolean;
}

interface CalendarViewer {
    userId: string;
    /** May see other people's titles and names (ICT staff, managers). */
    full: boolean;
    /** Stand-in id for someone else's booking. */
    maskId: (realId: string) => string;
}

export interface MergedCalendarDay {
    date: string;
    dayOfWeek: number;
    isWorkingDay: boolean;
    isBlocked: boolean;
    slots: MergedCalendarSlot[];
}

// Force reload trigger - Dec 18, 2025 18:55
/** WIB wall-clock now: booking dates/times are stored as WIB, the process clock is UTC. */
export function wibNow(at: Date = new Date()): { dateStr: string; timeStr: string; minutes: number } {
    const dateStr = at.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const timeStr = at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const [h, m] = timeStr.split(':').map(Number);
    return { dateStr, timeStr, minutes: h * 60 + m };
}

/** 'YYYY-MM-DD' + n calendar days, as 'YYYY-MM-DD'. */
export function addDaysToDateStr(dateStr: string, days: number): string {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/** Today's WIB calendar date at 00:00 UTC, the same form `new Date('YYYY-MM-DD')` gives for a booking date. */
function wibTodayAsUtcDate(): Date {
    return new Date(`${localDateKey(new Date(), DEFAULT_TIMEZONE)}T00:00:00Z`);
}

@Injectable()
export class ZoomBookingService {
    private readonly logger = new Logger(ZoomBookingService.name);

    constructor(
        private readonly auditService: AuditService,
        @InjectRepository(ZoomBooking)
        private readonly bookingRepo: Repository<ZoomBooking>,
        @InjectRepository(ZoomAccount)
        private readonly accountRepo: Repository<ZoomAccount>,
        @InjectRepository(ZoomMeeting)
        private readonly meetingRepo: Repository<ZoomMeeting>,
        @InjectRepository(ZoomParticipant)
        private readonly participantRepo: Repository<ZoomParticipant>,
        @InjectRepository(ZoomSettings)
        private readonly settingsRepo: Repository<ZoomSettings>,
        @InjectRepository(ZoomAuditLog)
        private readonly auditLogRepo: Repository<ZoomAuditLog>,
        private readonly dataSource: DataSource,
        private readonly zoomApi: ZoomApiAdapter,
        private readonly eventEmitter: EventEmitter2,
        @Optional() private readonly notificationService?: ZoomNotificationService,
        @Optional() private readonly queueService?: ZoomQueueService,
    ) { }

    /** Convert "HH:mm" or "HH:mm:ss" time string to seconds since midnight for safe comparison. */
    private timeToSeconds(time: string): number {
        const [hours = 0, minutes = 0, seconds = 0] = time.split(':').map(Number);
        return hours * 3600 + minutes * 60 + seconds;
    }

    /** Format Date ke YYYY-MM-DD string (local, bukan UTC) */
    private formatLocalDate(date: Date): string {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    /**
     * Get or create default settings
     */
    async getSettings(): Promise<ZoomSettings> {
        const settings = await this.settingsRepo.findOne({ where: {} });
        if (!settings) {
            const newSettings = this.settingsRepo.create({} as Partial<ZoomSettings>);
            return withOpenBookingWindow(await this.settingsRepo.save(newSettings));
        }
        return withOpenBookingWindow(settings);
    }

    /**
     * Get all active Zoom accounts
     */
    async getZoomAccounts(): Promise<ZoomAccount[]> {
        return this.accountRepo.find({
            where: { isActive: true },
            order: { displayOrder: 'ASC' },
        });
    }

    /**
     * Get distinct upcoming bookings for current user (Performance Optimized)
     */
    async getMyUpcomingBookings(userId: string, limit: number = 5): Promise<ZoomBooking[]> {
        try {
            const { dateStr: todayStr, timeStr: nowTimeStr } = wibNow(); // booking times are WIB wall clock

            const bookings = await this.bookingRepo.createQueryBuilder('booking')
                .leftJoinAndSelect('booking.zoomAccount', 'zoomAccount')
                .leftJoinAndSelect('booking.meeting', 'meeting')
                .where('booking.bookedByUserId = :userId', { userId })
                .andWhere('booking.status = :status', { status: BookingStatus.CONFIRMED })
                .andWhere('(booking.bookingDate > :todayStr OR (booking.bookingDate = :todayStr AND booking.startTime > :nowTimeStr))', {
                    todayStr,
                    nowTimeStr
                })
                .orderBy('booking.bookingDate', 'ASC')
                .addOrderBy('booking.startTime', 'ASC')
                .take(limit)
                .getMany();

            // SANITIZATION: Map to plain objects to prevent Circular JSON serialization errors
            return bookings.map(b => ({
                id: b.id,
                title: b.title,
                description: b.description,
                bookingDate: b.bookingDate,
                startTime: b.startTime,
                endTime: b.endTime,
                durationMinutes: b.durationMinutes,
                status: b.status,
                zoomAccountId: b.zoomAccountId,
                bookedByUserId: b.bookedByUserId,
                zoomAccount: b.zoomAccount ? {
                    id: b.zoomAccount.id,
                    name: b.zoomAccount.name,
                    email: b.zoomAccount.email,
                    colorHex: b.zoomAccount.colorHex,
                } : null,
                meeting: b.meeting ? {
                    joinUrl: b.meeting.joinUrl,
                    password: b.meeting.password,
                } : null,
            })) as any;

        } catch (error: any) {
            this.logger.error(`CRITICAL ERROR in getMyUpcomingBookings: ${error.message}`, error.stack);
            throw error;
        }
    }

    /**
     * Get current user's own bookings (either created by user or invited as participant)
     */
    async getMyBookings(userId: string, userEmail?: string): Promise<ZoomBooking[]> {
        const qb = this.bookingRepo.createQueryBuilder('booking')
            .leftJoinAndSelect('booking.zoomAccount', 'zoomAccount')
            .leftJoinAndSelect('booking.meeting', 'meeting')
            .leftJoinAndSelect('booking.bookedByUser', 'bookedByUser')
            .leftJoinAndSelect('booking.participants', 'participants')
            .where('booking.bookedByUserId = :userId', { userId });

        if (userEmail) {
            qb.orWhere('participants.email = :userEmail', { userEmail });
        }

        return qb
            .orderBy('booking.bookingDate', 'DESC')
            .addOrderBy('booking.startTime', 'DESC')
            .take(500)
            .getMany();
    }
    async getCalendar(
        zoomAccountId: string,
        startDate: Date,
        endDate: Date,
        currentUserId: string,
        viewerRole?: string,
    ): Promise<CalendarDay[]> {
        const settings = await this.getSettings();
        const account = await this.accountRepo.findOne({ where: { id: zoomAccountId } });

        if (!account) {
            throw new NotFoundException('Zoom account not found');
        }

        // Get all bookings for this account in date range (PENDING and CONFIRMED)
        // Use QueryBuilder for better date handling with date-only columns
        const startDateStr = startDate.toLocaleDateString('en-CA'); // YYYY-MM-DD
        const endDateStr = endDate.toLocaleDateString('en-CA'); // YYYY-MM-DD

        this.logger.log(`getCalendar QUERY: zoomAccountId=${zoomAccountId}, startDate=${startDateStr}, endDate=${endDateStr}`);

        const bookings = await this.bookingRepo
            .createQueryBuilder('booking')
            .select([
                'booking.id',
                'booking.title',
                'booking.bookingDate',
                'booking.startTime',
                'booking.endTime',
                'booking.durationMinutes',
                'booking.bookedByUserId',
                'booking.isExternal',
                'booking.zoomAccountId',
                'booking.status',
            ])
            .leftJoin('booking.bookedByUser', 'user')
            .addSelect(['user.id', 'user.fullName'])
            .leftJoin('booking.meeting', 'meeting')
            .addSelect(['meeting.id', 'meeting.joinUrl'])
            .where('booking.zoomAccountId = :zoomAccountId', { zoomAccountId })
            .andWhere('booking.bookingDate >= :startDate', { startDate: startDateStr })
            .andWhere('booking.bookingDate <= :endDate', { endDate: endDateStr })
            .andWhere('booking.status IN (:...statuses)', {
                statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED],
            })
            .orderBy('booking.startTime', 'ASC')
            .getMany();

        // Debug: Log bookings found
        this.logger.log(`getCalendar: Account ${zoomAccountId}, Range ${startDate.toISOString()} to ${endDate.toISOString()}, Found ${bookings.length} bookings`);
        bookings.forEach(b => {
            const bd = new Date(b.bookingDate);
            this.logger.log(`  Booking: ${b.id}, title="${b.title}", date=${bd.toLocaleDateString('en-CA')}, time=${b.startTime}-${b.endTime}`);
        });

        const calendar: CalendarDay[] = [];
        const current = new Date(startDate);
        const viewer = this.calendarViewer(currentUserId, viewerRole);

        while (current <= endDate) {
            // Use local date format (YYYY-MM-DD) to avoid timezone issues
            const dateStr = current.toLocaleDateString('en-CA'); // Returns YYYY-MM-DD format
            const dayOfWeek = current.getDay();
            const isWorkingDay = settings.workingDays.includes(dayOfWeek);
            const isBlocked = settings.blockedDates.includes(dateStr);

            // Filter bookings for this day using local date comparison
            const dayBookings = bookings.filter(b => {
                const bookingDateLocal = new Date(b.bookingDate).toLocaleDateString('en-CA');
                return bookingDateLocal === dateStr;
            });

            const slots = this.generateTimeSlots(
                settings.slotStartTime,
                settings.slotEndTime,
                settings.slotIntervalMinutes,
                dateStr,
                dayBookings,
                viewer,
                isWorkingDay && !isBlocked,
            );

            calendar.push({
                date: dateStr,
                dayOfWeek,
                isWorkingDay,
                isBlocked,
                slots,
            });

            current.setDate(current.getDate() + 1);
        }

        return calendar;
    }

    async getMergedCalendar(
        startDate: Date,
        endDate: Date,
        currentUserId: string,
        viewerRole?: string,
    ): Promise<MergedCalendarDay[]> {
        const settings = await this.getSettings();
        const startDateStr = startDate.toLocaleDateString('en-CA');
        const endDateStr = endDate.toLocaleDateString('en-CA');
        const bookings = await this.bookingRepo
            .createQueryBuilder('booking')
            .select([
                'booking.id',
                'booking.title',
                'booking.bookingDate',
                'booking.startTime',
                'booking.endTime',
                'booking.durationMinutes',
                'booking.bookedByUserId',
                'booking.isExternal',
                'booking.isDoubleBooking',
                'booking.zoomAccountId',
                'booking.status',
            ])
            .innerJoin('booking.zoomAccount', 'zoomAccount', 'zoomAccount.isActive = :isActive', { isActive: true })
            .addSelect(['zoomAccount.id', 'zoomAccount.name', 'zoomAccount.colorHex'])
            .leftJoin('booking.bookedByUser', 'user')
            .addSelect(['user.id', 'user.fullName', 'user.email'])
            .leftJoin('booking.meeting', 'meeting')
            .addSelect(['meeting.id', 'meeting.joinUrl'])
            .where('booking.bookingDate >= :startDate', { startDate: startDateStr })
            .andWhere('booking.bookingDate <= :endDate', { endDate: endDateStr })
            .andWhere('booking.status IN (:...statuses)', {
                statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED],
            })
            .orderBy('booking.startTime', 'ASC')
            .getMany();

        const calendar: MergedCalendarDay[] = [];
        const current = new Date(startDate);
        const viewer = this.calendarViewer(currentUserId, viewerRole);
        while (current <= endDate) {
            const date = current.toLocaleDateString('en-CA');
            const dayOfWeek = current.getDay();
            const isWorkingDay = settings.workingDays.includes(dayOfWeek);
            const isBlocked = settings.blockedDates.includes(date);
            const dayBookings = bookings.filter((booking) =>
                new Date(booking.bookingDate).toLocaleDateString('en-CA') === date,
            );
            calendar.push({
                date,
                dayOfWeek,
                isWorkingDay,
                isBlocked,
                slots: this.generateMergedTimeSlots(
                    settings.slotStartTime,
                    settings.slotEndTime,
                    settings.slotIntervalMinutes,
                    date,
                    dayBookings,
                    viewer,
                    isWorkingDay && !isBlocked,
                ),
            });
            current.setDate(current.getDate() + 1);
        }
        return calendar;
    }

    /** Who is reading a calendar, and whether they may see other people's bookings. */
    private calendarViewer(userId: string, role?: string): CalendarViewer {
        return { userId, full: seesOthersBookings(role), maskId: createBookingIdMasker() };
    }

    /**
     * Someone else's booking as a requester sees it: the account is busy from start to end.
     * No title, name, email, user id, join link or real booking id.
     */
    private busyOnlyBooking(booking: ZoomBooking, viewer: CalendarViewer): NonNullable<CalendarSlot['booking']> {
        return {
            id: viewer.maskId(booking.id),
            title: OTHER_BOOKING_TITLE,
            bookedBy: booking.isExternal ? 'External Meeting' : OTHER_BOOKER_LABEL,
            durationMinutes: booking.durationMinutes,
            startTime: booking.startTime.substring(0, 5),
            endTime: booking.endTime.substring(0, 5),
            isExternal: booking.isExternal,
            isDoubleBooking: booking.isDoubleBooking,
        };
    }

    private generateMergedTimeSlots(
        startTime: string,
        endTime: string,
        intervalMinutes: number,
        date: string,
        bookings: ZoomBooking[],
        viewer: CalendarViewer,
        isAvailable: boolean,
    ): MergedCalendarSlot[] {
        const { userId: currentUserId } = viewer;
        const slots: MergedCalendarSlot[] = [];
        const [startHour, startMin] = startTime.split(':').map(Number);
        const [endHour, endMin] = endTime.split(':').map(Number);
        let currentHour = startHour;
        let currentMin = startMin;

        while (currentHour < endHour || (currentHour === endHour && currentMin < endMin)) {
            const time = `${currentHour.toString().padStart(2, '0')}:${currentMin.toString().padStart(2, '0')}`;
            const nextMin = currentMin + intervalMinutes;
            const nextHour = currentHour + Math.floor(nextMin / 60);
            const slotBookings = bookings
                .filter((booking) => time >= booking.startTime.substring(0, 5) && time < booking.endTime.substring(0, 5))
                .sort((a, b) => Number(b.bookedByUserId === currentUserId) - Number(a.bookedByUserId === currentUserId))
                .map((booking): MergedCalendarBooking => {
                    const isMy = booking.bookedByUserId === currentUserId;
                    if (!isMy && !viewer.full) {
                        return {
                            ...this.busyOnlyBooking(booking, viewer),
                            zoomAccountId: booking.zoomAccountId,
                            accountColorHex: booking.zoomAccount?.colorHex || '#3b82f6',
                        };
                    }
                    return {
                        id: booking.id,
                        title: booking.title,
                        bookedBy: isMy
                            ? 'Saya'
                            : booking.isExternal ? 'External Meeting' : booking.bookedByUser?.fullName || 'Unknown',
                        bookedByUserId: booking.bookedByUserId,
                        department: (booking.bookedByUser as any)?.department,
                        email: (booking.bookedByUser as any)?.email,
                        durationMinutes: booking.durationMinutes,
                        startTime: booking.startTime.substring(0, 5),
                        endTime: booking.endTime.substring(0, 5),
                        isExternal: booking.isExternal,
                        isDoubleBooking: booking.isDoubleBooking,
                        // PRIVACY: Only the creator of the booking gets the joinUrl in calendar matrix
                        joinUrl: isMy ? booking.meeting?.joinUrl : undefined,
                        zoomAccountId: booking.zoomAccountId,
                        accountColorHex: booking.zoomAccount?.colorHex || '#3b82f6',
                    };
                });
            const isMyBooking = slotBookings.some((booking) => booking.bookedBy === 'Saya');
            slots.push({
                date,
                time,
                endTime: `${nextHour.toString().padStart(2, '0')}:${(nextMin % 60).toString().padStart(2, '0')}`,
                status: !isAvailable ? 'blocked' : slotBookings.length ? 'booked' : 'available',
                bookings: slotBookings,
                bookingsOverflow: 0,
                isMyBooking,
            });
            currentMin = nextMin % 60;
            currentHour = nextHour;
        }
        return slots;
    }

    /**
     * Generate time slots for a day
     */
    private generateTimeSlots(
        startTime: string,
        endTime: string,
        intervalMinutes: number,
        date: string,
        bookings: ZoomBooking[],
        viewer: CalendarViewer,
        isAvailable: boolean,
    ): CalendarSlot[] {
        const { userId: currentUserId } = viewer;
        const slots: CalendarSlot[] = [];
        const [startHour, startMin] = startTime.split(':').map(Number);
        const [endHour, endMin] = endTime.split(':').map(Number);

        let currentHour = startHour;
        let currentMin = startMin;

        while (currentHour < endHour || (currentHour === endHour && currentMin < endMin)) {
            const timeStr = `${currentHour.toString().padStart(2, '0')}:${currentMin.toString().padStart(2, '0')}`;
            const nextMin = currentMin + intervalMinutes;
            const nextHour = currentHour + Math.floor(nextMin / 60);
            const endTimeStr = `${nextHour.toString().padStart(2, '0')}:${(nextMin % 60).toString().padStart(2, '0')}`;

            // Find booking that overlaps with this slot
            // IMPORTANT: Normalize time to HH:mm format (PostgreSQL TIME returns HH:mm:ss)
            const normalizeTime = (t: string) => t.substring(0, 5);
            const overlappingBooking = bookings.find(b => {
                const bookingStart = normalizeTime(b.startTime);
                const bookingEnd = normalizeTime(b.endTime);
                return timeStr >= bookingStart && timeStr < bookingEnd;
            });

            let status: CalendarSlot['status'];
            let booking: CalendarSlot['booking'] | undefined;

            if (!isAvailable) {
                status = 'blocked';
            } else if (overlappingBooking) {
                if (overlappingBooking.isExternal) {
                    status = 'external';
                } else {
                    status = overlappingBooking.bookedByUserId === currentUserId ? 'my_booking' : 'booked';
                }
                const isMine = overlappingBooking.bookedByUserId === currentUserId;
                booking = !isMine && !viewer.full
                    ? this.busyOnlyBooking(overlappingBooking, viewer)
                    : {
                        id: overlappingBooking.id,
                        title: overlappingBooking.title,
                        bookedBy: overlappingBooking.isExternal ? 'External Meeting' : (overlappingBooking.bookedByUser?.fullName || 'Unknown'),
                        durationMinutes: overlappingBooking.durationMinutes,
                        startTime: normalizeTime(overlappingBooking.startTime),
                        endTime: normalizeTime(overlappingBooking.endTime),
                        isExternal: overlappingBooking.isExternal,
                        joinUrl: overlappingBooking.meeting?.joinUrl,
                    };
            } else {
                status = 'available';
            }

            slots.push({
                date,
                time: timeStr,
                endTime: endTimeStr,
                status,
                booking,
            });

            currentMin = nextMin % 60;
            currentHour = nextHour;
        }

        return slots;
    }

    /**
     * Create a new booking
     */
    async createBooking(
        dto: CreateBookingDto,
        user: { userId: string; username?: string; role?: string },
        ipAddress?: string,
    ): Promise<ZoomBooking | ZoomBooking[]> {
        const settings = await this.getSettings();

        if (dto.recurrencePattern) {
            return this._createRecurringBookingSeries(dto, user, settings, ipAddress);
        }

        return this._createSingleBookingFlow(dto, user, settings, ipAddress);
    }

    /**
     * Creates a single booking flow (non-recurring).
     */
    private async _createSingleBookingFlow(
        dto: CreateBookingDto,
        user: { userId: string; username?: string; role?: string },
        settings: ZoomSettings,
        ipAddress?: string,
    ): Promise<ZoomBooking> {
        const dateStr = dto.bookingDate;
        const bookingDate = new Date(dateStr);
        const todayStr = wibNow().dateStr;

        if (dateStr < todayStr) {
            throw new BadRequestException(`Tanggal ${dateStr} sudah lewat.`);
        }

        if (dateStr > addDaysToDateStr(todayStr, settings.advanceBookingDays)) {
            throw new BadRequestException(`Tanggal ${dateStr} melebihi batas maksimal ${settings.advanceBookingDays} hari.`);
        }

        const dayOfWeek = bookingDate.getDay();
        if (!settings.workingDays.includes(dayOfWeek)) {
            throw new BadRequestException(`Tanggal ${dateStr} bukan hari kerja.`);
        }

        if (settings.blockedDates.includes(dateStr)) {
            throw new BadRequestException(`Tanggal ${dateStr} diblokir.`);
        }

        const [startHour, startMin] = dto.startTime.split(':').map(Number);
        const totalMinutes = startHour * 60 + startMin + dto.durationMinutes;
        if (totalMinutes > 24 * 60) {
            throw new BadRequestException('Meeting must end on the same day (before 24:00). Please select an earlier start time.');
        }
        const endTime = `${Math.floor(totalMinutes / 60).toString().padStart(2, '0')}:${(totalMinutes % 60).toString().padStart(2, '0')}`;

        const allAccounts = await this.accountRepo.find({ where: { isActive: true } });
        if (!allAccounts.length) {
            throw new NotFoundException('Tidak ada akun Zoom yang aktif.');
        }

        const accountsToTry = dto.zoomAccountId
            ? [
                allAccounts.find(a => a.id === dto.zoomAccountId),
                ...allAccounts.filter(a => a.id !== dto.zoomAccountId)
            ].filter(Boolean) as ZoomAccount[]
            : allAccounts;

        let selectedAccountId: string | null = null;
        let isDoubleBookingMeeting = false;

        const freeAccounts: ZoomAccount[] = [];
        for (const account of accountsToTry) {
            const conflict = await this.bookingRepo
                .createQueryBuilder('booking')
                .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                .andWhere('booking.bookingDate = :date', { date: dateStr })
                .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                .andWhere(
                    '(booking.startTime < :endTime AND booking.endTime > :startTime)',
                    { startTime: dto.startTime, endTime }
                )
                .getOne();

            if (!conflict) {
                // An account the caller named keeps priority when it is free.
                if (dto.zoomAccountId && account.id === dto.zoomAccountId) {
                    selectedAccountId = account.id;
                    break;
                }
                freeAccounts.push(account);
            }
        }

        // Zoom ends a meeting when the same account's next booking starts: prefer an account with room after the end.
        if (!selectedAccountId && freeAccounts.length > 0) {
            selectedAccountId = await this._pickFreeAccountWithRoom(freeAccounts, dateStr, endTime);
        }

        if (!selectedAccountId && dto.allowDoubleBooking && mayDoubleBook(user.role)) {
            for (const account of accountsToTry) {
                const count = await this.bookingRepo
                    .createQueryBuilder('booking')
                    .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                    .andWhere('booking.bookingDate = :date', { date: dateStr })
                    .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                    .andWhere(
                        '(booking.startTime < :endTime AND booking.endTime > :startTime)',
                        { startTime: dto.startTime, endTime }
                    )
                    .getCount();

                if (count === 1) {
                    selectedAccountId = account.id;
                    isDoubleBookingMeeting = true;
                    break;
                }
            }
        }

        if (!selectedAccountId) {
            throw new ConflictException(
                `Zoom yang Anda pilih pada tanggal ${dateStr} jam ${dto.startTime} tidak tersedia dan sudah penuh di ${allAccounts.length} akun. Hubungi ICT di 1607 (Alfith) untuk dibantu buat Zoom.`
            );
        }

        return this._createSingleBooking(
            dto,
            dateStr,
            selectedAccountId,
            user,
            ipAddress,
            undefined,
            undefined,
            null,
            isDoubleBookingMeeting,
        );
    }

    /**
     * Among accounts free for the requested time, the first with room after `endTime`
     * (see pickAccountWithRoom), so the meeting is not cut off by the next booking.
     */
    private async _pickFreeAccountWithRoom(freeAccounts: ZoomAccount[], dateStr: string, endTime: string): Promise<string | null> {
        if (freeAccounts.length === 1) return freeAccounts[0].id;
        const candidates: FreeAccountCandidate<ZoomAccount>[] = [];
        for (const account of freeAccounts) {
            const next = await this.bookingRepo
                .createQueryBuilder('booking')
                .select('MIN(booking.startTime)', 'nextStart')
                .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                .andWhere('booking.bookingDate = :date', { date: dateStr })
                .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                .andWhere('booking.startTime >= :endTime', { endTime })
                .getRawOne<{ nextStart: string | null }>();
            candidates.push({ account, nextStart: next?.nextStart ? toMinutesOf(String(next.nextStart)) : null });
        }
        return pickAccountWithRoom(candidates, toMinutesOf(endTime))?.id ?? freeAccounts[0].id;
    }

    /**
     * Creates a recurring booking series using Native Zoom Recurring Meeting (Type 8).
     * Enforces All-or-Nothing validation across all dates and associates all occurrences.
     */
    private async _createRecurringBookingSeries(
        dto: CreateBookingDto,
        user: { userId: string; username?: string; role?: string },
        settings: ZoomSettings,
        ipAddress?: string,
    ): Promise<ZoomBooking[]> {
        const datesToBook = RRuleUtil.generateDates(dto.recurrencePattern!, dto.bookingDate);
        if (datesToBook.length === 0) {
            throw new BadRequestException('Pola berulang tidak menghasilkan tanggal yang valid.');
        }
        if (datesToBook.length > 50) {
            throw new BadRequestException('Maksimal 50 jadwal berulang dalam satu pembuatan.');
        }

        // Booking dates are calendar dates parsed as UTC midnight; "today" must be the WIB date in the same form.
        const today = wibTodayAsUtcDate();
        const maxDate = new Date(today);
        maxDate.setUTCDate(maxDate.getUTCDate() + settings.advanceBookingDays);

        // Pre-validate all dates against calendar boundaries
        for (const dateStr of datesToBook) {
            const bookingDate = new Date(dateStr);
            if (bookingDate < today) {
                throw new BadRequestException(`Tanggal ${dateStr} sudah lewat.`);
            }
            if (bookingDate > maxDate) {
                throw new BadRequestException(`Tanggal ${dateStr} melebihi batas maksimal ${settings.advanceBookingDays} hari.`);
            }
            const dayOfWeek = bookingDate.getDay();
            if (!settings.workingDays.includes(dayOfWeek)) {
                throw new BadRequestException(`Tanggal ${dateStr} bukan hari kerja.`);
            }
            if (settings.blockedDates.includes(dateStr)) {
                throw new BadRequestException(`Tanggal ${dateStr} diblokir.`);
            }
        }

        // Validate duration and end time
        const durationNum = Number(dto.durationMinutes);
        const allowedDurationsNum = settings.allowedDurations.map(d => Number(d));
        if (!allowedDurationsNum.includes(durationNum)) {
            throw new BadRequestException(`Duration must be one of: ${settings.allowedDurations.join(', ')} minutes`);
        }

        const [startHour, startMin] = dto.startTime.split(':').map(Number);
        const totalMinutes = startHour * 60 + startMin + dto.durationMinutes;
        if (totalMinutes > 24 * 60) {
            throw new BadRequestException('Meeting must end on the same day (before 24:00). Please select an earlier start time.');
        }
        const endTime = `${Math.floor(totalMinutes / 60).toString().padStart(2, '0')}:${(totalMinutes % 60).toString().padStart(2, '0')}`;

        // Validate Zoom API is configured
        if (!this.zoomApi.isConfigured()) {
            throw new BadRequestException('Zoom API tidak dikonfigurasi. Silakan hubungi administrator.');
        }

        // Check user daily limits on each date (ADMIN role is exempt)
        if (user.role !== UserRole.ADMIN) {
            for (const dateStr of datesToBook) {
                const userDailyBookings = await this.bookingRepo.count({
                    where: {
                        bookedByUserId: user.userId,
                        bookingDate: new Date(dateStr),
                        status: BookingStatus.CONFIRMED,
                    },
                });
                if (userDailyBookings >= settings.maxBookingPerUserPerDay) {
                    throw new BadRequestException(`Batas maksimal booking (${settings.maxBookingPerUserPerDay}/hari) terlampaui pada tanggal ${dateStr}.`);
                }
            }
        }

        // Find an active Zoom account available across ALL dates in the series (All-or-Nothing)
        const allAccounts = await this.accountRepo.find({ where: { isActive: true } });
        if (!allAccounts.length) {
            throw new NotFoundException('Tidak ada akun Zoom yang aktif.');
        }

        const accountsToTry = dto.zoomAccountId
            ? [
                allAccounts.find(a => a.id === dto.zoomAccountId),
                ...allAccounts.filter(a => a.id !== dto.zoomAccountId)
            ].filter(Boolean) as ZoomAccount[]
            : allAccounts;

        let selectedAccount: ZoomAccount | null = null;
        let isDoubleBookingSeries = false;

        for (const account of accountsToTry) {
            const conflictCount = await this.bookingRepo
                .createQueryBuilder('booking')
                .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                .andWhere('booking.bookingDate IN (:...dates)', { dates: datesToBook })
                .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                .andWhere(
                    '(booking.startTime < :endTime AND booking.endTime > :startTime)',
                    { startTime: dto.startTime, endTime }
                )
                .getCount();

            if (conflictCount === 0) {
                selectedAccount = account;
                break;
            }
        }

        if (!selectedAccount && dto.allowDoubleBooking && mayDoubleBook(user.role)) {
            for (const account of accountsToTry) {
                let canDoubleBookAll = true;
                for (const dateStr of datesToBook) {
                    const count = await this.bookingRepo
                        .createQueryBuilder('booking')
                        .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                        .andWhere('booking.bookingDate = :date', { date: dateStr })
                        .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                        .andWhere(
                            '(booking.startTime < :endTime AND booking.endTime > :startTime)',
                            { startTime: dto.startTime, endTime }
                        )
                        .getCount();
                    if (count !== 1) {
                        canDoubleBookAll = false;
                        break;
                    }
                }
                if (canDoubleBookAll) {
                    selectedAccount = account;
                    isDoubleBookingSeries = true;
                    break;
                }
            }
        }

        if (!selectedAccount) {
            throw new ConflictException(
                `Zoom pada jam ${dto.startTime} tidak tersedia di seluruh jadwal berulang (${datesToBook.length} pertemuan). Silakan pilih jam lain atau hubungi ICT di 1607 (Alfith) untuk dibantu buat Zoom.`
            );
        }

        // Create Zoom Native Recurring Meeting (Type 8) via Zoom API
        const zoomRecurrence = RRuleUtil.toZoomRecurrence(dto.recurrencePattern!, dto.bookingDate, datesToBook.length);
        const startDateTime = new Date(`${dto.bookingDate}T${dto.startTime}:00+07:00`);

        const zoomMeeting = await this.zoomApi.createMeeting(
            selectedAccount.email,
            dto.title,
            startDateTime,
            dto.durationMinutes,
            dto.description,
            zoomRecurrence,
        );

        // Map Zoom occurrences by Asia/Jakarta date
        const occurrenceMap = new Map<string, string>();
        if (zoomMeeting.occurrences && zoomMeeting.occurrences.length > 0) {
            for (const occ of zoomMeeting.occurrences) {
                const occDate = new Date(occ.start_time);
                const occDateStr = occDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
                occurrenceMap.set(occDateStr, occ.occurrence_id.toString());
            }
        }

        const seriesId = randomUUID();
        const results: ZoomBooking[] = [];

        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            for (let i = 0; i < datesToBook.length; i++) {
                const dateStr = datesToBook[i];
                const occurrenceId = occurrenceMap.get(dateStr)
                    || (zoomMeeting.occurrences?.[i]?.occurrence_id ? zoomMeeting.occurrences[i].occurrence_id.toString() : null);

                const booking = queryRunner.manager.create(ZoomBooking, {
                    zoomAccountId: selectedAccount.id,
                    bookedByUserId: user.userId,
                    title: dto.title,
                    description: dto.description,
                    bookingDate: new Date(dateStr),
                    startTime: dto.startTime,
                    endTime,
                    durationMinutes: dto.durationMinutes,
                    status: BookingStatus.CONFIRMED,
                    seriesId,
                    recurrencePattern: dto.recurrencePattern,
                    isDoubleBooking: isDoubleBookingSeries,
                });

                const savedBooking = await queryRunner.manager.save(booking);

                if (dto.participantEmails?.length) {
                    const participants = dto.participantEmails.map(email =>
                        queryRunner.manager.create(ZoomParticipant, {
                            zoomBookingId: savedBooking.id,
                            email,
                            isExternal: true,
                        })
                    );
                    await queryRunner.manager.save(participants);
                }

                const meeting = queryRunner.manager.create(ZoomMeeting, {
                    zoomBookingId: savedBooking.id,
                    zoomMeetingId: zoomMeeting.id.toString(),
                    occurrenceId,
                    joinUrl: zoomMeeting.join_url,
                    startUrl: isDoubleBookingSeries ? zoomMeeting.join_url : zoomMeeting.start_url,
                    password: zoomMeeting.password,
                    hostEmail: zoomMeeting.host_email,
                    meetingSettings: {
                        ...zoomMeeting.settings,
                        occurrence_id: occurrenceId,
                    },
                });
                await queryRunner.manager.save(meeting);

                const auditLog = queryRunner.manager.create(ZoomAuditLog, {
                    zoomBookingId: savedBooking.id,
                    userId: user.userId,
                    action: isDoubleBookingSeries ? 'CREATED_DOUBLE_BOOKING' : 'CREATED',
                    newValues: {
                        title: dto.title,
                        date: dateStr,
                        startTime: dto.startTime,
                        endTime,
                        zoomMeetingId: zoomMeeting.id.toString(),
                        occurrenceId,
                        seriesId,
                        isDoubleBooking: isDoubleBookingSeries,
                    },
                    ipAddress,
                });
                await queryRunner.manager.save(auditLog);

                savedBooking.meeting = meeting;
                savedBooking.zoomAccount = selectedAccount;
                results.push(savedBooking);
            }

            await queryRunner.commitTransaction();
        } catch (dbError: any) {
            await queryRunner.rollbackTransaction();
            this.logger.error(`Database error saving recurring series: ${dbError.message}`);
            try {
                await this.zoomApi.deleteMeeting(zoomMeeting.id);
            } catch (cleanupErr: any) {
                this.logger.warn(`Failed to clean up Zoom meeting ${zoomMeeting.id}: ${cleanupErr.message}`);
            }
            throw new BadRequestException(`Gagal menyimpan jadwal recurring: ${dbError.message}`);
        } finally {
            await queryRunner.release();
        }

        // Post-commit events & audit logging
        for (const booking of results) {
            this.eventEmitter.emit('zoom.booking.created', { booking, user });
            this.eventEmitter.emit('zoom.meeting.created', { booking, meeting: booking.meeting });

            this.auditService.logAsync({
                userId: user.userId,
                action: AuditAction.ZOOM_BOOKING_CREATE,
                entityType: 'ZoomBooking',
                entityId: booking.id,
                description: `Created Zoom Booking: ${booking.title}`,
                newValue: {
                    title: dto.title,
                    date: this.formatLocalDate(booking.bookingDate),
                    startTime: dto.startTime,
                    endTime,
                    zoomAccountId: selectedAccount.id,
                    seriesId,
                    occurrenceId: booking.meeting?.occurrenceId,
                    isDoubleBooking: isDoubleBookingSeries,
                },
            });
        }

        return results;
    }

    /**
     * Checks whether any active account can accept a booking without reserving it.
     */
    async checkAvailability(
        bookingDateStr: string,
        startTime: string,
        durationMinutes: number,
    ): Promise<{ available: boolean; canDoubleBook?: boolean; reason?: string }> {
        const settings = await this.getSettings();

        if (!settings.allowedDurations.includes(durationMinutes)) {
            return {
                available: false,
                reason: `Durasi harus salah satu dari: ${settings.allowedDurations.join(', ')} menit.`,
            };
        }

        const bookingDate = new Date(bookingDateStr);
        const todayStr = wibNow().dateStr;

        if (bookingDateStr < todayStr) {
            return { available: false, reason: `Tanggal ${bookingDateStr} sudah lewat.` };
        }

        if (bookingDateStr > addDaysToDateStr(todayStr, settings.advanceBookingDays)) {
            return {
                available: false,
                reason: `Tanggal ${bookingDateStr} melebihi batas maksimal ${settings.advanceBookingDays} hari.`,
            };
        }

        if (!settings.workingDays.includes(bookingDate.getDay())) {
            return { available: false, reason: `Tanggal ${bookingDateStr} bukan hari kerja.` };
        }

        if (settings.blockedDates.includes(bookingDateStr)) {
            return { available: false, reason: `Tanggal ${bookingDateStr} diblokir.` };
        }

        const [startHour, startMinute] = startTime.split(':').map(Number);
        const totalMinutes = startHour * 60 + startMinute + durationMinutes;
        const endTime = `${Math.floor(totalMinutes / 60).toString().padStart(2, '0')}:${(totalMinutes % 60).toString().padStart(2, '0')}`;
        const allAccounts = await this.accountRepo.find({ where: { isActive: true } });

        if (!allAccounts.length) {
            return { available: false, reason: 'Tidak ada akun Zoom yang aktif.' };
        }

        let canDoubleBook = false;

        for (const account of allAccounts) {
            const qb = this.bookingRepo
                .createQueryBuilder('booking')
                .where('booking.zoomAccountId = :accountId', { accountId: account.id })
                .andWhere('booking.bookingDate = :date', { date: bookingDateStr })
                .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                .andWhere(
                    '(booking.startTime < :endTime AND booking.endTime > :startTime)',
                    { startTime, endTime },
                );

            const count = typeof qb.getCount === 'function'
                ? await qb.getCount()
                : ((await qb.getMany?.())?.length ?? (await qb.getOne?.() ? 1 : 0));

            if (count === 0) {
                return { available: true };
            }
            if (count === 1) {
                canDoubleBook = true;
            }
        }

        return {
            available: false,
            canDoubleBook,
            reason: `Semua akun penuh pada ${bookingDateStr}. Zoom yang Anda pilih pada jam tersebut tidak tersedia dan sudah penuh di ${allAccounts.length} akun. Mohon menghubungi admin di 1607.`
        };
    }

    /**
     * Checks availability across all operating slots for a given date and duration.
     * Evaluates in-memory against all active Zoom accounts and confirmed bookings.
     */
    async getDaySlotsAvailability(
        bookingDateStr: string,
        durationMinutes: number = 60,
    ): Promise<{
        date: string;
        durationMinutes: number;
        isWorkingDay: boolean;
        isBlocked: boolean;
        isPast: boolean;
        isFutureExceeded: boolean;
        totalAccounts: number;
        availableSlotsCount: number;
        totalSlotsCount: number;
        isFullyBooked: boolean;
        reason?: string;
        slots: Array<{
            time: string;
            endTime: string;
            available: boolean;
            availableAccountsCount: number;
            totalAccountsCount: number;
            reason?: string;
            exceedsOperatingHours?: boolean;
            isOngoing?: boolean;
        }>;
    }> {
        const settings = await this.getSettings();
        const durationNum = Number(durationMinutes) || 60;

        // Booking dates/times are WIB wall clock; the process clock is UTC.
        const { dateStr: todayStr, minutes: currentMinutesNow } = wibNow();
        const isPast = bookingDateStr < todayStr;
        const isToday = bookingDateStr === todayStr;
        const isFutureExceeded = bookingDateStr > addDaysToDateStr(todayStr, settings.advanceBookingDays);
        const isWorkingDay = settings.workingDays.includes(new Date(`${bookingDateStr}T00:00:00Z`).getUTCDay());
        const isBlocked = settings.blockedDates.includes(bookingDateStr);

        const allAccounts = await this.accountRepo.find({ where: { isActive: true } });
        const totalAccounts = allAccounts.length;

        const baseResult = {
            date: bookingDateStr,
            durationMinutes: durationNum,
            isWorkingDay,
            isBlocked,
            isPast,
            isFutureExceeded,
            totalAccounts,
            availableSlotsCount: 0,
            totalSlotsCount: 0,
            isFullyBooked: false,
            slots: [],
        };

        if (isPast) {
            return { ...baseResult, isFullyBooked: true, reason: `Tanggal ${bookingDateStr} sudah lewat.` };
        }
        if (isFutureExceeded) {
            return { ...baseResult, isFullyBooked: true, reason: `Tanggal ${bookingDateStr} melebihi batas maksimal ${settings.advanceBookingDays} hari.` };
        }
        if (!isWorkingDay) {
            return { ...baseResult, isFullyBooked: true, reason: `Tanggal ${bookingDateStr} bukan hari kerja (akhir pekan).` };
        }
        if (isBlocked) {
            return { ...baseResult, isFullyBooked: true, reason: `Tanggal ${bookingDateStr} diblokir / hari libur.` };
        }
        if (totalAccounts === 0) {
            return { ...baseResult, isFullyBooked: true, reason: 'Tidak ada akun Zoom yang aktif.' };
        }

        // Fetch all bookings for this date across all active accounts in ONE single query
        const bookings = await this.bookingRepo
            .createQueryBuilder('booking')
            .where('booking.bookingDate = :date', { date: bookingDateStr })
            .andWhere('booking.status IN (:...statuses)', {
                statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED],
            })
            .getMany();

        // Pre-group bookings by zoomAccountId for O(1) account lookup
        const bookingsByAccount = new Map<string, Array<{ start: string; end: string }>>();
        for (const b of bookings) {
            if (!b.zoomAccountId) continue;
            const entry = {
                start: b.startTime.substring(0, 5),
                end: b.endTime.substring(0, 5),
            };
            const existing = bookingsByAccount.get(b.zoomAccountId);
            if (existing) {
                existing.push(entry);
            } else {
                bookingsByAccount.set(b.zoomAccountId, [entry]);
            }
        }

        const [startHour, startMin] = (settings.slotStartTime || '08:00').split(':').map(Number);
        const [endHour, endMin] = (settings.slotEndTime || '18:00').split(':').map(Number);
        const interval = settings.slotIntervalMinutes || 30;
        const closingTotalMins = endHour * 60 + endMin;

        let curHour = startHour;
        let curMin = startMin;
        const slots: Array<{
            time: string;
            endTime: string;
            available: boolean;
            availableAccountsCount: number;
            totalAccountsCount: number;
            reason?: string;
            exceedsOperatingHours?: boolean;
            isOngoing?: boolean;
        }> = [];

        let availableSlotsCount = 0;

        while (curHour < endHour || (curHour === endHour && curMin < endMin)) {
            const time = `${curHour.toString().padStart(2, '0')}:${curMin.toString().padStart(2, '0')}`;
            const slotStartMins = curHour * 60 + curMin;
            const slotEndMins = slotStartMins + durationNum;

            const endH = Math.floor(slotEndMins / 60);
            const endM = slotEndMins % 60;
            const endTimeStr = `${endH.toString().padStart(2, '0')}:${endM.toString().padStart(2, '0')}`;

            // Check if meeting would exceed closing time (or exceed 24:00)
            if (slotEndMins > closingTotalMins || slotEndMins > 24 * 60) {
                slots.push({
                    time,
                    endTime: endTimeStr,
                    available: false,
                    availableAccountsCount: 0,
                    totalAccountsCount: totalAccounts,
                    reason: 'Melebihi jam operasional',
                    exceedsOperatingHours: true,
                });
            } else if (isToday && slotEndMins <= currentMinutesNow) {
                // Completely past slot on today (entire slot already ended)
                slots.push({
                    time,
                    endTime: endTimeStr,
                    available: false,
                    availableAccountsCount: 0,
                    totalAccountsCount: totalAccounts,
                    reason: 'Waktu sudah lewat',
                });
            } else {
                const isOngoing = isToday && slotStartMins <= currentMinutesNow && slotEndMins > currentMinutesNow;

                // Count how many accounts have NO conflict with [time, endTimeStr)
                let availableAccountsForSlot = 0;
                for (const account of allAccounts) {
                    const accBookings = bookingsByAccount.get(account.id);
                    if (!accBookings || accBookings.length === 0) {
                        availableAccountsForSlot++;
                        continue;
                    }
                    const hasConflict = accBookings.some(
                        (b) => b.start < endTimeStr && b.end > time
                    );
                    if (!hasConflict) {
                        availableAccountsForSlot++;
                    }
                }

                const isSlotAvailable = availableAccountsForSlot > 0;
                if (isSlotAvailable) {
                    availableSlotsCount++;
                }

                slots.push({
                    time,
                    endTime: endTimeStr,
                    available: isSlotAvailable,
                    availableAccountsCount: availableAccountsForSlot,
                    totalAccountsCount: totalAccounts,
                    reason: isSlotAvailable ? undefined : `Semua akun penuh (${totalAccounts} terpakai)`,
                    isOngoing: isOngoing || undefined,
                });
            }

            curMin += interval;
            curHour += Math.floor(curMin / 60);
            curMin = curMin % 60;
        }

        const isFullyBooked = availableSlotsCount === 0;

        return {
            ...baseResult,
            availableSlotsCount,
            totalSlotsCount: slots.length,
            isFullyBooked,
            reason: isFullyBooked ? 'Semua slot jam pada tanggal ini telah penuh terpakai.' : undefined,
            slots,
        };
    }

    /**
     * Internal single booking creator
     */
    async _createSingleBooking(
        dto: CreateBookingDto,
        dateStr: string,
        accountId: string,
        user: { userId: string; username?: string; role?: string },
        ipAddress?: string,
        seriesId?: string,
        recurrencePattern?: string,
        existingSeriesMeeting?: ZoomMeeting | null,
        isDoubleBooking: boolean = false,
    ): Promise<ZoomBooking> {
        const settings = await this.getSettings();
        const account = await this.accountRepo.findOne({ where: { id: accountId, isActive: true } });

        if (!account) {
            throw new NotFoundException('Zoom account not found or inactive');
        }

        // Validate duration - ensure type consistency for comparison
        const durationNum = Number(dto.durationMinutes);
        const allowedDurationsNum = settings.allowedDurations.map(d => Number(d));

        if (!allowedDurationsNum.includes(durationNum)) {
            throw new BadRequestException(`Duration must be one of: ${settings.allowedDurations.join(', ')} minutes`);
        }

        // Calculate end time
        const [startHour, startMin] = dto.startTime.split(':').map(Number);
        const totalMinutes = startHour * 60 + startMin + dto.durationMinutes;
        if (totalMinutes > 24 * 60) {
            throw new BadRequestException('Meeting must end on the same day (before 24:00). Please select an earlier start time.');
        }
        const endHour = Math.floor(totalMinutes / 60);
        const endMin = totalMinutes % 60;
        const endTime = `${endHour.toString().padStart(2, '0')}:${endMin.toString().padStart(2, '0')}`;

        // Pre-validate Zoom API readiness if new meeting is needed
        if (!existingSeriesMeeting && !this.zoomApi.isConfigured()) {
            throw new BadRequestException('Zoom API tidak dikonfigurasi. Silakan hubungi administrator.');
        }

        // Check user's daily booking limit before external API call (ADMIN role is exempt)
        if (user.role !== UserRole.ADMIN) {
            const userDailyBookings = await this.bookingRepo.count({
                where: {
                    bookedByUserId: user.userId,
                    bookingDate: new Date(dateStr),
                    status: BookingStatus.CONFIRMED,
                },
            });

            if (userDailyBookings >= settings.maxBookingPerUserPerDay) {
                throw new BadRequestException(`You can only have ${settings.maxBookingPerUserPerDay} bookings per day`);
            }
        }

        // 1. Prepare / Create Zoom Meeting outside DB transaction to prevent pool starvation
        let zoomMeetingData: {
            zoomMeetingId: string;
            joinUrl: string;
            startUrl: string;
            password?: string;
            hostEmail: string;
            meetingSettings: any;
        };
        let freshlyCreatedMeetingId: string | null = null;

        if (existingSeriesMeeting) {
            // Reuse existing Zoom meeting details for recurring series so invitation stays identical
            zoomMeetingData = {
                zoomMeetingId: existingSeriesMeeting.zoomMeetingId,
                joinUrl: existingSeriesMeeting.joinUrl,
                startUrl: isDoubleBooking ? existingSeriesMeeting.joinUrl : existingSeriesMeeting.startUrl,
                password: existingSeriesMeeting.password,
                hostEmail: existingSeriesMeeting.hostEmail,
                meetingSettings: existingSeriesMeeting.meetingSettings,
            };
        } else {
            const startDateTime = new Date(`${dateStr}T${dto.startTime}:00+07:00`);
            const zoomMeeting = await this.zoomApi.createMeeting(
                account.email,
                dto.title,
                startDateTime,
                dto.durationMinutes,
                dto.description,
            );
            freshlyCreatedMeetingId = zoomMeeting.id.toString();
            zoomMeetingData = {
                zoomMeetingId: zoomMeeting.id.toString(),
                joinUrl: zoomMeeting.join_url,
                // DOUBLE BOOKING: Strip startUrl so user cannot claim host
                startUrl: isDoubleBooking ? zoomMeeting.join_url : zoomMeeting.start_url,
                password: zoomMeeting.password,
                hostEmail: zoomMeeting.host_email,
                meetingSettings: zoomMeeting.settings,
            };
        }

        // 2. Fast atomic database operations
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        let savedBooking: ZoomBooking;
        let meeting: ZoomMeeting;

        try {
            // Serialize bookings per account+day, then re-check the slot: the account was picked
            // outside this transaction (and seconds earlier, before the Zoom API call), so two
            // concurrent requests could both claim it. The unique slot index no longer exists.
            await queryRunner.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`zoom-slot:${accountId}:${dateStr}`]);
            if (!isDoubleBooking) {
                const txConflict = await queryRunner.manager
                    .createQueryBuilder(ZoomBooking, 'booking')
                    .where('booking.zoomAccountId = :accountId', { accountId })
                    .andWhere('booking.bookingDate = :date', { date: dateStr })
                    .andWhere('booking.status IN (:...statuses)', { statuses: [BookingStatus.PENDING, BookingStatus.CONFIRMED] })
                    .andWhere('(booking.startTime < :endTime AND booking.endTime > :startTime)', { startTime: dto.startTime, endTime })
                    .getCount();
                if (txConflict > 0) {
                    throw new ConflictException(`Slot ${dateStr} ${dto.startTime} baru saja dipesan. Silakan pilih jadwal lain atau coba lagi.`);
                }
            }

            // Re-verify daily limit inside transaction to avoid race conditions (ADMIN role is exempt)
            if (user.role !== UserRole.ADMIN) {
                const txDailyCount = await queryRunner.manager.count(ZoomBooking, {
                    where: {
                        bookedByUserId: user.userId,
                        bookingDate: new Date(dateStr),
                        status: BookingStatus.CONFIRMED,
                    },
                });

                if (txDailyCount >= settings.maxBookingPerUserPerDay) {
                    throw new BadRequestException(`You can only have ${settings.maxBookingPerUserPerDay} bookings per day`);
                }
            }

            const booking = queryRunner.manager.create(ZoomBooking, {
                zoomAccountId: accountId,
                bookedByUserId: user.userId,
                title: dto.title,
                description: dto.description,
                bookingDate: new Date(dateStr),
                startTime: dto.startTime,
                endTime,
                durationMinutes: dto.durationMinutes,
                status: BookingStatus.CONFIRMED,
                seriesId,
                recurrencePattern,
                isDoubleBooking,
            });

            savedBooking = await queryRunner.manager.save(booking);

            // Add participants
            if (dto.participantEmails?.length) {
                const participants = dto.participantEmails.map(email =>
                    queryRunner.manager.create(ZoomParticipant, {
                        zoomBookingId: savedBooking.id,
                        email,
                        isExternal: true,
                    })
                );
                await queryRunner.manager.save(participants);
            }

            // Save meeting details
            meeting = queryRunner.manager.create(ZoomMeeting, {
                zoomBookingId: savedBooking.id,
                ...zoomMeetingData,
            });
            await queryRunner.manager.save(meeting);

            // Create audit log
            const auditLog = queryRunner.manager.create(ZoomAuditLog, {
                zoomBookingId: savedBooking.id,
                userId: user.userId,
                action: isDoubleBooking ? 'CREATED_DOUBLE_BOOKING' : 'CREATED',
                newValues: {
                    title: dto.title,
                    date: dateStr,
                    time: dto.startTime,
                    isDoubleBooking,
                },
                ipAddress,
            });
            await queryRunner.manager.save(auditLog);

            await queryRunner.commitTransaction();
        } catch (error: any) {
            await queryRunner.rollbackTransaction();

            // Compensation: if Zoom meeting was created on Zoom Cloud, delete it to prevent phantom meetings
            if (freshlyCreatedMeetingId) {
                try {
                    await this.zoomApi.deleteMeeting(freshlyCreatedMeetingId);
                } catch (cleanupErr: any) {
                    this.logger.warn(`Failed to cleanup orphaned Zoom meeting ${freshlyCreatedMeetingId}: ${cleanupErr?.message}`);
                }
            }
            
            if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ConflictException) {
                throw error;
            }

            throw new BadRequestException(
                `Gagal membuat Zoom booking: ${error.response?.data?.message || error.message}. Silakan coba lagi.`
            );
        } finally {
            await queryRunner.release();
        }

        // Emit events
        this.eventEmitter.emit('zoom.booking.created', { booking: savedBooking, user });
        this.eventEmitter.emit('zoom.meeting.created', { booking: savedBooking, meeting });

        this.auditService.logAsync({
            userId: user.userId,
            action: AuditAction.ZOOM_BOOKING_CREATE,
            entityType: 'ZoomBooking',
            entityId: savedBooking.id,
            description: `Created Zoom Booking: ${savedBooking.title}`,
            newValue: { date: dateStr, time: dto.startTime, duration: dto.durationMinutes },
        });

        // Re-fetch to get updated status with full relations
        const updatedBooking = await this.bookingRepo.findOne({
            where: { id: savedBooking.id },
            relations: ['bookedByUser', 'meeting'],
        });

        return updatedBooking || savedBooking;
    }

    /**
     * Create Zoom meeting - throws error on failure (booking will be deleted by caller)
     */
    private async createZoomMeetingForBooking(booking: ZoomBooking, account: ZoomAccount): Promise<void> {
        // Check if Zoom API is configured
        if (!this.zoomApi.isConfigured()) {
            throw new BadRequestException(
                'Zoom API tidak dikonfigurasi. Silakan hubungi administrator.'
            );
        }

        // Format date properly for Zoom API (preserve local date, not UTC)
        // booking.bookingDate is a Date, booking.startTime is "HH:mm" string
        const dateStr = this.formatLocalDate(new Date(booking.bookingDate));

        // Create ISO string with Asia/Jakarta timezone (+07:00)
        const startDateTime = new Date(`${dateStr}T${booking.startTime}:00+07:00`);

        this.logger.log(`Creating Zoom meeting: date=${dateStr}, time=${booking.startTime}, startDateTime=${startDateTime.toISOString()}`);

        const zoomMeeting = await this.zoomApi.createMeeting(
            account.email,
            booking.title,
            startDateTime,
            booking.durationMinutes,
            booking.description,
        );

        // Save meeting details
        const meeting = this.meetingRepo.create({
            zoomBookingId: booking.id,
            zoomMeetingId: zoomMeeting.id.toString(),
            joinUrl: zoomMeeting.join_url,
            startUrl: zoomMeeting.start_url,
            password: zoomMeeting.password,
            hostEmail: zoomMeeting.host_email,
            meetingSettings: zoomMeeting.settings,
        } as Partial<ZoomMeeting>);

        await this.meetingRepo.save(meeting);

        // Update booking status to confirmed
        await this.bookingRepo.update(booking.id, { status: BookingStatus.CONFIRMED });

        this.logger.log(`Zoom meeting created: ${zoomMeeting.id} for booking ${booking.id}`);

        // Emit event for sending meeting link notification
        this.eventEmitter.emit('zoom.meeting.created', {
            booking,
            meeting,
        });
    }

    /**
     * Get booking by ID with permission check
     */
    async getBooking(bookingId: string, user: { userId: string; role?: string; email?: string }): Promise<ZoomBooking & { meeting?: ZoomMeeting }> {
        const booking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'participants'],
        });

        if (!booking) {
            throw new NotFoundException('Booking not found');
        }

        const isOwner = booking.bookedByUserId === user.userId;
        const isStaff = this.isStaffOrOwner(user.role, booking.bookedByUserId, user.userId);
        const isParticipant = Boolean(
            user.email &&
            booking.participants?.some(
                p => p.email?.toLowerCase() === user.email?.toLowerCase(),
            ),
        );

        // Load meeting if user is owner, staff, or participant
        if (isOwner || isStaff || isParticipant) {
            const meeting = await this.meetingRepo.findOne({
                where: { zoomBookingId: bookingId },
            });
            return { ...booking, meeting } as ZoomBooking & { meeting?: ZoomMeeting };
        }

        // A requester only opens bookings they made or were invited to.
        if (!seesOthersBookings(user.role)) {
            throw new ForbiddenException('Anda tidak memiliki akses ke detail booking ini');
        }

        // EXPLICITLY ensure no meeting data is returned for others
        // (Even though it wasn't fetched, this is double safety)
        const sanitized = { ...booking };
        delete (sanitized as any).meeting;

        return sanitized;
    }

    /**
     * Sync recording for a booking directly from Zoom API (on-demand fallback)
     */
    async syncRecording(
        bookingId: string,
        user: { userId: string; role?: string; email?: string },
    ): Promise<ZoomBooking & { meeting?: ZoomMeeting }> {
        const booking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'participants'],
        });

        if (!booking) {
            throw new NotFoundException('Booking not found');
        }

        const isOwner = booking.bookedByUserId === user.userId;
        const isStaff = this.isStaffOrOwner(user.role, booking.bookedByUserId, user.userId);
        const isParticipant = Boolean(
            user.email &&
            booking.participants?.some(
                p => p.email?.toLowerCase() === user.email?.toLowerCase(),
            ),
        );

        if (!isOwner && !isStaff && !isParticipant) {
            throw new ForbiddenException('Anda tidak memiliki izin untuk menyinkronkan rekaman meeting ini');
        }

        const meeting = await this.meetingRepo.findOne({
            where: { zoomBookingId: bookingId },
        });

        if (!meeting || !meeting.zoomMeetingId) {
            throw new BadRequestException('Data meeting Zoom tidak ditemukan');
        }

        try {
            const recordingData = await this.zoomApi.getMeetingRecordings(meeting.zoomMeetingId);
            if (recordingData && recordingData.share_url) {
                meeting.recordingUrl = recordingData.share_url;
                meeting.recordingPasscode = recordingData.recording_play_passcode || null;
                meeting.recordingDuration = recordingData.duration || null;
                meeting.recordingFiles = recordingData.recording_files || null;
                meeting.recordedAt = recordingData.start_time ? new Date(recordingData.start_time) : new Date();
                await this.meetingRepo.save(meeting);
                this.logger.log(`Manual sync: Successfully updated recording for booking ${bookingId}`);
            }
        } catch (error: any) {
            this.logger.warn(`Failed to sync recording from Zoom API for meeting ${meeting.zoomMeetingId}: ${error.message}`);
        }

        return { ...booking, meeting } as ZoomBooking & { meeting?: ZoomMeeting };
    }

    /**
     * Cancel a booking (Admin only) - Hard deletes from DB after creating audit log
     * Uses transaction for data integrity
     */
    async cancelBooking(
        bookingId: string,
        dto: CancelBookingDto,
        user: { userId: string; role?: string },
        ipAddress?: string,
    ): Promise<{ success: boolean; message: string }> {
        return this.performCancellation(bookingId, dto, user, ipAddress, 'admin');
    }

    private isStaffOrOwner(userRole?: string, ownerId?: string, currentUserId?: string): boolean {
        const STAFF_ROLES: string[] = [
            UserRole.ADMIN,
            UserRole.AGENT_OPERATIONAL_SUPPORT,
            UserRole.AGENT_ADMIN,
            UserRole.AGENT_ORACLE,
            UserRole.AGENT,
            UserRole.MANAGER,
        ];
        if (userRole && STAFF_ROLES.includes(userRole)) {
            return true;
        }
        return ownerId !== undefined && ownerId === currentUserId;
    }

    private async performCancellation(
        bookingId: string,
        dto: CancelBookingDto,
        user: { userId: string; role?: string },
        ipAddress: string | undefined,
        mode: 'admin' | 'owner',
    ): Promise<{ success: boolean; message: string }> {
        const primaryBooking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'meeting', 'zoomAccount'],
        });

        if (!primaryBooking) {
            throw new NotFoundException('Booking not found');
        }

        if (mode === 'admin' && !this.isStaffOrOwner(user.role)) {
            throw new ForbiddenException('Only administrators can cancel bookings');
        }
        
        if (mode === 'owner' && !this.isStaffOrOwner(user.role, primaryBooking.bookedByUserId, user.userId)) {
            throw new ForbiddenException('You can only cancel your own bookings');
        }

        if (primaryBooking.status === BookingStatus.CANCELLED) {
            throw new BadRequestException('Booking is already cancelled');
        }

        let bookingsToCancel = [primaryBooking];

        if (primaryBooking.seriesId && dto.scope && dto.scope !== 'this') {
            const query = this.bookingRepo.createQueryBuilder('booking')
                .leftJoinAndSelect('booking.meeting', 'meeting')
                .leftJoinAndSelect('booking.zoomAccount', 'zoomAccount')
                .leftJoinAndSelect('booking.bookedByUser', 'bookedByUser')
                .where('booking.seriesId = :seriesId', { seriesId: primaryBooking.seriesId })
                .andWhere('booking.id != :id', { id: bookingId }) // primary already in array
                .andWhere('booking.status != :status', { status: BookingStatus.CANCELLED });
            
            if (dto.scope === 'following') {
                query.andWhere('booking.bookingDate >= :date', { date: primaryBooking.bookingDate });
            }

            const relatedBookings = await query.getMany();
            bookingsToCancel = [primaryBooking, ...relatedBookings];
        }

        // Use transaction for database operations
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        const auditAction = mode === 'admin' ? 'CANCELLED' : 'CANCELLED_BY_OWNER';

        interface CancellationTarget {
            bookingId: string;
            zoomMeetingId?: string;
            occurrenceId?: string;
            isSeries: boolean;
            seriesId?: string;
        }
        const cancellationTargets: CancellationTarget[] = bookingsToCancel.map(b => ({
            bookingId: b.id,
            zoomMeetingId: b.meeting?.zoomMeetingId,
            occurrenceId: b.meeting?.occurrenceId || b.meeting?.meetingSettings?.occurrence_id,
            isSeries: Boolean(b.seriesId),
            seriesId: b.seriesId,
        }));

        try {
            for (const booking of bookingsToCancel) {
                const bookingDetails = {
                    id: booking.id,
                    title: booking.title,
                    description: booking.description,
                    bookingDate: booking.bookingDate,
                    startTime: booking.startTime,
                    endTime: booking.endTime,
                    durationMinutes: booking.durationMinutes,
                    status: booking.status,
                    bookedByUserId: booking.bookedByUserId,
                    bookedByUserName: booking.bookedByUser?.fullName || 'Unknown',
                    zoomAccountId: booking.zoomAccountId,
                    zoomAccountName: booking.zoomAccount?.name || 'Unknown',
                    zoomMeetingId: booking.meeting?.zoomMeetingId,
                    joinUrl: booking.meeting?.joinUrl,
                };

                await queryRunner.manager.update(ZoomAuditLog,
                    { zoomBookingId: booking.id },
                    { zoomBookingId: null }
                );

                const auditLog = queryRunner.manager.create(ZoomAuditLog, {
                    zoomBookingId: null,
                    userId: user.userId,
                    action: auditAction,
                    oldValues: bookingDetails,
                    newValues: {
                        reason: dto.cancellationReason,
                        deletedAt: new Date().toISOString(),
                    },
                    ipAddress,
                });
                await queryRunner.manager.save(auditLog);

                if (booking.meeting) {
                    await queryRunner.manager.delete(ZoomMeeting, { id: booking.meeting.id });
                }

                await queryRunner.manager.delete(ZoomParticipant, { zoomBookingId: booking.id });
                await queryRunner.manager.delete(ZoomBooking, { id: booking.id });
            }

            await queryRunner.commitTransaction();
            this.logger.log(`Cancelled ${bookingsToCancel.length} bookings starting from ${bookingId} by ${user.userId}`);
        } catch (error: any) {
            await queryRunner.rollbackTransaction();
            this.logger.error(`Failed to cancel bookings: ${error.message}`);
            throw new BadRequestException(`Failed to cancel bookings: ${error.message}`);
        } finally {
            await queryRunner.release();
        }

        // Delete Zoom meetings or specific occurrences
        const processedMeetingIds = new Set<string>();

        for (const target of cancellationTargets) {
            if (!target.zoomMeetingId) continue;

            if (target.isSeries && dto.scope !== 'all') {
                const remainingInSeries = await this.bookingRepo.count({
                    where: { seriesId: target.seriesId },
                });

                if (remainingInSeries > 0 && target.occurrenceId) {
                    try {
                        await this.zoomApi.deleteMeeting(target.zoomMeetingId, target.occurrenceId);
                        this.logger.log(`Deleted Zoom meeting occurrence: meeting=${target.zoomMeetingId}, occ=${target.occurrenceId}`);
                    } catch (error: any) {
                        this.logger.warn(`Failed to delete Zoom occurrence ${target.occurrenceId}: ${error.message}`);
                    }
                    continue;
                }
            }

            // Either not a series, or scope is 'all', or no other bookings remain in the series: delete whole meeting
            if (!processedMeetingIds.has(target.zoomMeetingId)) {
                processedMeetingIds.add(target.zoomMeetingId);
                try {
                    await this.zoomApi.deleteMeeting(target.zoomMeetingId);
                    this.logger.log(`Deleted Zoom meeting: ${target.zoomMeetingId}`);
                } catch (error: any) {
                    this.logger.warn(`Failed to delete Zoom meeting ${target.zoomMeetingId}: ${error.message}`);
                }
            }
        }

        // Emit event for the primary booking
        this.eventEmitter.emit('zoom.booking.cancelled', {
            // Enough for the booker's notification and the calendar refresh of that account.
            bookingDetails: {
                id: primaryBooking.id,
                title: primaryBooking.title,
                bookingDate: primaryBooking.bookingDate,
                bookedByUserId: primaryBooking.bookedByUserId,
                zoomAccountId: primaryBooking.zoomAccountId,
            },
            bookingIds: bookingsToCancel.map((b) => b.id),
            seriesId: primaryBooking.seriesId ?? null,
            cancelledBy: user,
            reason: dto.cancellationReason,
            ...(mode === 'owner' ? { cancelledByOwner: true } : {})
        });

        return { success: true, message: `${bookingsToCancel.length} bookings cancelled and removed successfully` };
    }

    /**
     * Retry creating Zoom meeting for PENDING booking (Admin only)
     */
    async retryZoomMeeting(
        bookingId: string,
        user: { userId: string; role?: string },
        ipAddress?: string,
    ): Promise<ZoomBooking> {
        if (user.role !== UserRole.ADMIN) {
            throw new ForbiddenException('Only administrators can retry zoom meetings');
        }

        const booking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'meeting'],
        });

        if (!booking) {
            throw new NotFoundException('Booking not found');
        }

        if (booking.status !== BookingStatus.PENDING) {
            throw new BadRequestException('Only PENDING bookings can be retried');
        }

        if (booking.meeting) {
            throw new BadRequestException('Booking already has a Zoom meeting');
        }

        const account = booking.zoomAccount;
        if (!account) {
            throw new NotFoundException('Zoom account not found');
        }

        // Try to create Zoom meeting
        await this.createZoomMeetingForBooking(booking, account);

        // Create audit log
        await this.createAuditLog(bookingId, user.userId, 'ZOOM_RETRY',
            { status: BookingStatus.PENDING },
            { status: BookingStatus.CONFIRMED },
            ipAddress
        );

        // Re-fetch with meeting
        const updatedBooking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'meeting'],
        });

        return updatedBooking!;
    }

    /**
     * Reschedule a booking (update date/time) - syncs with Zoom
     */
    async rescheduleBooking(
        bookingId: string,
        dto: { bookingDate: string; startTime: string; durationMinutes?: number; scope?: 'this' | 'following' | 'all' },
        user: { userId: string; role?: string },
        ipAddress?: string,
    ): Promise<ZoomBooking> {
        const primaryBooking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'meeting'],
        });

        if (!primaryBooking) {
            throw new NotFoundException('Booking not found');
        }

        if (!this.isStaffOrOwner(user.role, primaryBooking.bookedByUserId, user.userId)) {
            throw new ForbiddenException('You can only reschedule your own bookings');
        }

        if (primaryBooking.status === BookingStatus.CANCELLED) {
            throw new BadRequestException('Cannot reschedule a cancelled booking');
        }

        let bookingsToUpdate = [primaryBooking];

        if (primaryBooking.seriesId && dto.scope && dto.scope !== 'this') {
            const query = this.bookingRepo.createQueryBuilder('booking')
                .leftJoinAndSelect('booking.meeting', 'meeting')
                .leftJoinAndSelect('booking.zoomAccount', 'zoomAccount')
                .where('booking.seriesId = :seriesId', { seriesId: primaryBooking.seriesId })
                .andWhere('booking.id != :id', { id: bookingId })
                .andWhere('booking.status != :status', { status: BookingStatus.CANCELLED });
            
            if (dto.scope === 'following') {
                query.andWhere('booking.bookingDate >= :date', { date: primaryBooking.bookingDate });
            }

            const relatedBookings = await query.getMany();
            bookingsToUpdate = [primaryBooking, ...relatedBookings];
        }

        const newDuration = dto.durationMinutes || primaryBooking.durationMinutes;
        const [hours, minutes] = dto.startTime.split(':').map(Number);
        const normalizedStartTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        const endMinutes = hours * 60 + minutes + newDuration;
        if (endMinutes > 24 * 60) {
            throw new BadRequestException('Meeting must end on the same day (before 24:00). Please select an earlier start time.');
        }
        const endHours = Math.floor(endMinutes / 60);
        const endMins = endMinutes % 60;
        const newEndTime = `${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}`;
        const newStartSec = this.timeToSeconds(normalizedStartTime);
        const newEndSec = this.timeToSeconds(newEndTime);

        // Check for conflicts for ALL affected bookings
        for (const booking of bookingsToUpdate) {
            const targetDate = booking.id === bookingId || dto.scope === 'this' ? dto.bookingDate : this.formatLocalDate(booking.bookingDate);
            
            const conflictingBookings = await this.bookingRepo.find({
                where: {
                    zoomAccountId: booking.zoomAccountId,
                    bookingDate: new Date(targetDate),
                    status: In([BookingStatus.PENDING, BookingStatus.CONFIRMED]),
                },
            });

            for (const existingBooking of conflictingBookings) {
                if (bookingsToUpdate.some(b => b.id === existingBooking.id)) continue;

                const existingStartSec = this.timeToSeconds(existingBooking.startTime);
                const existingEndSec = this.timeToSeconds(existingBooking.endTime);

                if (newStartSec < existingEndSec && existingStartSec < newEndSec) {
                    throw new ConflictException(
                        `Waktu bertabrakan dengan booking "${existingBooking.title}" pada ${targetDate} ` +
                        `(${existingBooking.startTime.substring(0, 5)} - ${existingBooking.endTime.substring(0, 5)}). Silakan pilih waktu lain.`
                    );
                }
            }
        }

        // 1. Update Zoom meetings on Zoom API first (outside DB transaction)
        for (const booking of bookingsToUpdate) {
            if (booking.meeting?.zoomMeetingId) {
                const targetDateStr = booking.id === bookingId || dto.scope === 'this' ? dto.bookingDate : this.formatLocalDate(booking.bookingDate);
                try {
                    const formattedStartTime = `${targetDateStr}T${normalizedStartTime}:00`;
                    const occurrenceId = booking.meeting.occurrenceId || booking.meeting.meetingSettings?.occurrence_id;
                    await this.zoomApi.updateMeeting(
                        booking.meeting.zoomMeetingId,
                        {
                            start_time: formattedStartTime,
                            duration: newDuration,
                            timezone: 'Asia/Jakarta',
                        },
                        booking.seriesId && occurrenceId ? occurrenceId : undefined,
                    );
                } catch (error: any) {
                    if (this.zoomApi.isScopeError(error)) {
                        throw new ConflictException('Gagal mengubah jadwal Zoom (Zoom Meeting API Scope Error). Silakan hubungi administrator.');
                    }
                    this.logger.error(`Failed to update Zoom meeting: ${error.message}`, error.stack);
                    throw new BadRequestException(`Gagal update Zoom meeting: ${error.response?.data?.message || error.message}`);
                }
            }
        }

        // 2. Fast atomic database updates
        const queryRunner = this.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            for (const booking of bookingsToUpdate) {
                const targetDateStr = booking.id === bookingId || dto.scope === 'this' ? dto.bookingDate : this.formatLocalDate(booking.bookingDate);
                const targetDate = new Date(targetDateStr);

                await queryRunner.manager.update(ZoomBooking, booking.id, {
                    bookingDate: targetDate,
                    startTime: normalizedStartTime,
                    endTime: newEndTime,
                    durationMinutes: newDuration,
                });

                // Audit log
                const auditLog = queryRunner.manager.create(ZoomAuditLog, {
                    zoomBookingId: booking.id,
                    userId: user.userId,
                    action: 'RESCHEDULED',
                    oldValues: {
                        bookingDate: booking.bookingDate,
                        startTime: booking.startTime,
                        endTime: booking.endTime,
                        durationMinutes: booking.durationMinutes,
                    },
                    newValues: {
                        bookingDate: targetDate,
                        startTime: normalizedStartTime,
                        endTime: newEndTime,
                        durationMinutes: newDuration,
                    },
                    ipAddress,
                });
                await queryRunner.manager.save(auditLog);
            }

            await queryRunner.commitTransaction();
        } catch (error) {
            await queryRunner.rollbackTransaction();
            throw error;
        } finally {
            await queryRunner.release();
        }

        this.eventEmitter.emit('zoom.booking.rescheduled', {
            bookingId,
            bookingIds: bookingsToUpdate.map((b) => b.id),
            user,
        });

        const updatedBooking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'meeting'],
        });

        return updatedBooking!;
    }

    /**
     * Get all bookings for admin
     */
    async getAllBookings(
        page: number = 1,
        limit: number = 20,
        filters?: {
            zoomAccountId?: string;
            status?: BookingStatus;
            startDate?: Date;
            endDate?: Date;
        },
    ): Promise<{ data: ZoomBooking[]; total: number }> {
        const query = this.bookingRepo.createQueryBuilder('booking')
            .leftJoinAndSelect('booking.bookedByUser', 'user')
            .leftJoinAndSelect('booking.zoomAccount', 'account')
            .leftJoinAndSelect('booking.meeting', 'meeting');

        if (filters?.zoomAccountId) {
            query.andWhere('booking.zoomAccountId = :accountId', { accountId: filters.zoomAccountId });
        }

        if (filters?.status) {
            query.andWhere('booking.status = :status', { status: filters.status });
        }

        if (filters?.startDate) {
            query.andWhere('booking.bookingDate >= :startDate', { startDate: filters.startDate });
        }

        if (filters?.endDate) {
            query.andWhere('booking.bookingDate <= :endDate', { endDate: filters.endDate });
        }

        query
            .orderBy('booking.bookingDate', 'DESC')
            .addOrderBy('booking.startTime', 'ASC')
            .skip((page - 1) * limit)
            .take(limit);

        const [data, total] = await query.getManyAndCount();

        return { data, total };
    }

    /**
     * Get user's own bookings
     */


    /**
     * Create audit log entry
     */
    private async createAuditLog(
        bookingId: string | null,
        userId: string,
        action: string,
        oldValues: Record<string, any> | null,
        newValues: Record<string, any>,
        ipAddress?: string,
    ): Promise<void> {
        const log = this.auditLogRepo.create({
            zoomBookingId: bookingId,
            userId,
            action,
            oldValues,
            newValues,
            ipAddress,
        } as any);
        await this.auditLogRepo.save(log);
    }

    /**
     * Cancel own booking (any user can cancel their own booking)
     * Unlike cancelBooking (admin only), this only allows owners to cancel
     */
    async cancelBookingByOwner(
        bookingId: string,
        dto: CancelBookingDto,
        user: { userId: string; role?: string },
        ipAddress?: string,
    ): Promise<{ success: boolean; message: string }> {
        return this.performCancellation(bookingId, dto, user, ipAddress, 'owner');
    }

    /**
     * Send email reminder & Outlook calendar (.ics) invitation for a booking
     */
    async sendReminder(
        bookingId: string,
        dto: SendReminderDto,
        currentUser: any,
    ): Promise<{ success: boolean; message: string; emailSent: boolean; scheduled: boolean }> {
        const booking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['zoomAccount', 'meeting', 'bookedByUser', 'participants'],
        });

        if (!booking) {
            throw new NotFoundException('Booking tidak ditemukan');
        }

        const currentUserId = currentUser.userId || currentUser.id;
        const isOwner = booking.bookedByUserId === currentUserId;
        const userRole = currentUser.role || '';
        const isAdminOrAgent = [
            'ADMIN', 'MANAGER', 'AGENT', 'AGENT_ADMIN', 'AGENT_OPERATIONAL_SUPPORT',
            'AGENT_ORACLE', 'AGENT_WEB_DEV', 'AGENT_MOBILE_DEV'
        ].includes(userRole);

        if (!isOwner && !isAdminOrAgent) {
            throw new ForbiddenException('Anda tidak memiliki izin untuk mengirim pengingat booking ini');
        }

        const recipientEmail = dto.recipientEmail?.trim()
            || booking.bookedByUser?.email
            || currentUser.email;

        if (!recipientEmail) {
            throw new BadRequestException('Email penerima tidak valid atau tidak ditemukan');
        }

        const recipientName = booking.bookedByUser?.fullName || currentUser.fullName || 'User';
        const joinUrl = booking.meeting?.joinUrl;
        const meetingId = booking.meeting?.zoomMeetingId;
        const passcode = booking.meeting?.password;

        let emailSent = false;
        let scheduled = false;

        const sendNow = dto.sendNow !== false;
        if (sendNow && this.notificationService) {
            await this.notificationService.sendBookingReminderEmail(
                recipientEmail,
                recipientName,
                booking,
                joinUrl,
                meetingId,
                passcode,
            );
            emailSent = true;
        }

        if (dto.minutesBefore && dto.minutesBefore > 0 && this.queueService) {
            const rawDate = booking.bookingDate;
            const dateStr = rawDate instanceof Date
                ? rawDate.toISOString().split('T')[0]
                : String(rawDate || '').split('T')[0] || new Date().toISOString().split('T')[0];
            const [year, month, day] = dateStr.split('-').map(Number);
            const [hour, minute] = (booking.startTime || '09:00').split(':').map(Number);
            // Jakarta WIB is UTC+7
            const meetingDateTime = new Date(Date.UTC(year, month - 1, day, hour - 7, minute, 0));
            const reminderTime = new Date(meetingDateTime.getTime() - dto.minutesBefore * 60 * 1000);

            if (reminderTime.getTime() > Date.now()) {
                await this.queueService.queueReminder(booking.id, dto.minutesBefore, reminderTime);
                scheduled = true;
            }
        }

        return {
            success: true,
            emailSent,
            scheduled,
            message: sendNow
                ? `Pengingat dan undangan kalender Outlook (.ics) berhasil dikirim ke ${recipientEmail}`
                : `Pengingat otomatis berhasil dijadwalkan untuk ${dto.minutesBefore} menit sebelum meeting`,
        };
    }

    /**
     * Reconciles and syncs existing active recurring booking series with Zoom Cloud.
     * Converts any older Type 2 recurring series into Native Zoom Recurring (Type 8)
     * so that all occurrences exist and appear on the host's Zoom calendar.
     */
    async syncActiveRecurringSeries(): Promise<{ syncedSeriesCount: number; errors: string[] }> {
        const errors: string[] = [];
        let syncedSeriesCount = 0;

        const today = wibTodayAsUtcDate();

        const activeRecurringBookings = await this.bookingRepo.find({
            where: {
                seriesId: Not(IsNull()),
                bookingDate: MoreThanOrEqual(today),
                status: In([BookingStatus.PENDING, BookingStatus.CONFIRMED]),
            },
            relations: ['meeting', 'zoomAccount'],
            order: { bookingDate: 'ASC' },
        });

        if (!activeRecurringBookings.length) {
            return { syncedSeriesCount: 0, errors: [] };
        }

        const seriesMap = new Map<string, ZoomBooking[]>();
        for (const b of activeRecurringBookings) {
            if (!seriesMap.has(b.seriesId)) {
                seriesMap.set(b.seriesId, []);
            }
            seriesMap.get(b.seriesId)!.push(b);
        }

        for (const [seriesId, bookings] of seriesMap.entries()) {
            try {
                const firstBooking = bookings[0];
                if (!firstBooking.meeting?.zoomMeetingId) continue;

                let zoomMeetingDetails: any;
                try {
                    zoomMeetingDetails = await this.zoomApi.getMeeting(firstBooking.meeting.zoomMeetingId);
                } catch (fetchErr: any) {
                    this.logger.warn(`Could not fetch Zoom meeting ${firstBooking.meeting.zoomMeetingId}: ${fetchErr.message}`);
                    continue;
                }

                // If already Type 8, ensure occurrenceIds are matched
                if (zoomMeetingDetails.type === 8 && zoomMeetingDetails.occurrences) {
                    const occMap = new Map<string, string>();
                    for (const occ of zoomMeetingDetails.occurrences) {
                        const occDateStr = new Date(occ.start_time).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
                        occMap.set(occDateStr, occ.occurrence_id.toString());
                    }
                    for (const b of bookings) {
                        const bDateStr = this.formatLocalDate(b.bookingDate);
                        const occId = occMap.get(bDateStr);
                        if (occId && b.meeting && b.meeting.occurrenceId !== occId) {
                            await this.meetingRepo.update(b.meeting.id, {
                                occurrenceId: occId,
                                meetingSettings: { ...b.meeting.meetingSettings, occurrence_id: occId } as any,
                            });
                        }
                    }
                    continue;
                }

                // If type 2 (old non-recurring single meeting on Zoom)
                if (zoomMeetingDetails.type === 2 && firstBooking.recurrencePattern && firstBooking.zoomAccount) {
                    const account = firstBooking.zoomAccount;
                    const zoomRecurrence = RRuleUtil.toZoomRecurrence(
                        firstBooking.recurrencePattern,
                        this.formatLocalDate(firstBooking.bookingDate),
                        bookings.length,
                    );
                    const startDateTime = new Date(`${this.formatLocalDate(firstBooking.bookingDate)}T${firstBooking.startTime}:00+07:00`);

                    const newZoomMeeting = await this.zoomApi.createMeeting(
                        account.email,
                        firstBooking.title,
                        startDateTime,
                        firstBooking.durationMinutes,
                        firstBooking.description,
                        zoomRecurrence,
                    );

                    const occMap = new Map<string, string>();
                    if (newZoomMeeting.occurrences) {
                        for (const occ of newZoomMeeting.occurrences) {
                            const occDateStr = new Date(occ.start_time).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
                            occMap.set(occDateStr, occ.occurrence_id.toString());
                        }
                    }

                    for (let i = 0; i < bookings.length; i++) {
                        const b = bookings[i];
                        const bDateStr = this.formatLocalDate(b.bookingDate);
                        const occurrenceId = occMap.get(bDateStr) || newZoomMeeting.occurrences?.[i]?.occurrence_id?.toString() || null;

                        if (b.meeting) {
                            await this.meetingRepo.update(b.meeting.id, {
                                zoomMeetingId: newZoomMeeting.id.toString(),
                                occurrenceId,
                                joinUrl: newZoomMeeting.join_url,
                                startUrl: b.isDoubleBooking ? newZoomMeeting.join_url : newZoomMeeting.start_url,
                                password: newZoomMeeting.password,
                                hostEmail: newZoomMeeting.host_email,
                                meetingSettings: { ...newZoomMeeting.settings, occurrence_id: occurrenceId } as any,
                            });
                        }
                    }

                    // Delete old type 2 meeting on Zoom Cloud
                    try {
                        await this.zoomApi.deleteMeeting(firstBooking.meeting.zoomMeetingId);
                    } catch (delErr: any) {
                        this.logger.warn(`Could not delete old Zoom meeting ${firstBooking.meeting.zoomMeetingId}: ${delErr.message}`);
                    }

                    syncedSeriesCount++;
                }
            } catch (seriesErr: any) {
                errors.push(`Gagal sinkronisasi series ${seriesId}: ${seriesErr.message}`);
                this.logger.error(`Error syncing series ${seriesId}: ${seriesErr.message}`);
            }
        }

        return { syncedSeriesCount, errors };
    }
}

