import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MailDispatchService } from '../../../shared/mail/mail-dispatch.service';
import { NotificationType, NotificationCategory } from '../../notifications/entities/notification.entity';
import { NotificationService } from '../../notifications/notification.service';
import { ZoomGateway } from '../gateways/zoom.gateway';
import { ZoomBooking, ZoomParticipant } from '../entities';

/**
 * Format date to Indonesian locale (e.g., "Rabu, 18 Desember 2024")
 */
function formatDateIndonesian(dateInput: string | Date): string {
    const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
    return date.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });
}

/** One VEVENT (RFC 5545) for a booking. */
function icsEvent(booking: ZoomBooking, joinUrl?: string, passcode?: string): string[] {
    const rawDate = booking.bookingDate;
    const dateStr = rawDate instanceof Date
        ? rawDate.toISOString().split('T')[0]
        : String(rawDate || '').split('T')[0] || new Date().toISOString().split('T')[0];
    const [year, month, day] = dateStr.split('-').map(Number);
    const [startH, startM] = (booking.startTime || '09:00').split(':').map(Number);
    const [endH, endM] = (booking.endTime || '10:00').split(':').map(Number);

    const pad = (n: number) => n.toString().padStart(2, '0');
    const dtStart = `${year}${pad(month)}${pad(day)}T${pad(startH)}${pad(startM)}00`;
    const dtEnd = `${year}${pad(month)}${pad(day)}T${pad(endH)}${pad(endM)}00`;
    const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

    const cleanTitle = (booking.title || 'Zoom Meeting').replace(/\r?\n/g, ' ');
    const descParts = [
        booking.description ? `${booking.description}\n\n` : '',
        joinUrl ? `Link Zoom: ${joinUrl}\n` : '',
        booking.meeting?.zoomMeetingId ? `Meeting ID: ${booking.meeting.zoomMeetingId}\n` : '',
        passcode ? `Passcode: ${passcode}\n` : '',
    ].filter(Boolean).join('');
    const cleanDesc = descParts.replace(/\r?\n/g, '\\n');

    return [
        'BEGIN:VEVENT',
        `UID:zoom-booking-${booking.id}@idesk.internal`,
        `DTSTAMP:${now}`,
        `DTSTART;TZID=Asia/Jakarta:${dtStart}`,
        `DTEND;TZID=Asia/Jakarta:${dtEnd}`,
        `SUMMARY:${cleanTitle}`,
        `DESCRIPTION:${cleanDesc}`,
        `LOCATION:${joinUrl || 'Zoom Meeting'}`,
        'STATUS:CONFIRMED',
        'BEGIN:VALARM',
        'TRIGGER:-PT15M',
        'ACTION:DISPLAY',
        `DESCRIPTION:Pengingat Meeting: ${cleanTitle}`,
        'END:VALARM',
        'END:VEVENT',
    ];
}

/**
 * Generate iCalendar (RFC 5545) payload for Outlook / Apple / Google Calendar: one event per booking, so a
 * recurring series is a single attachment holding all its dates.
 */
export function generateIcsCalendar(bookings: ZoomBooking | ZoomBooking[], joinUrl?: string, passcode?: string): string {
    const list = Array.isArray(bookings) ? bookings : [bookings];
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//iDesk//Zoom Booking Calendar//ID',
        'CALSCALE:GREGORIAN',
        'METHOD:REQUEST',
        ...list.flatMap((booking) => icsEvent(booking, joinUrl ?? booking.meeting?.joinUrl, passcode ?? booking.meeting?.password)),
        'END:VCALENDAR',
    ].join('\r\n');
}

/**
 * Handles notifications for Zoom booking events
 * Integrates with existing notification system, ZoomGateway for real-time updates,
 * and MailerService for email notifications.
 */
/** Portal-agnostic booking link; the frontend opens it in the reader's own Zoom calendar. */
export const zoomBookingLink = (bookingId: string): string => `/zoom-calendar?booking=${encodeURIComponent(bookingId)}`;

@Injectable()
export class ZoomNotificationService {
    private readonly logger = new Logger(ZoomNotificationService.name);

    constructor(
        @InjectRepository(ZoomBooking)
        private readonly bookingRepo: Repository<ZoomBooking>,
        @InjectRepository(ZoomParticipant)
        private readonly participantRepo: Repository<ZoomParticipant>,
        private readonly zoomGateway: ZoomGateway,
        private readonly mailDispatch: MailDispatchService,
        private readonly notificationService: NotificationService,
    ) { }

    /** In-app notification about a booking, through the core service so it also reaches the bell, toast and push. */
    private async notifyBooking(userId: string, booking: ZoomBooking, type: NotificationType, title: string, message: string): Promise<void> {
        await this.notificationService.create({
            userId,
            type,
            category: NotificationCategory.CATEGORY_ZOOM,
            title,
            message,
            referenceId: booking.id,
            // The booking detail in the reader's own portal (the frontend maps it per role).
            link: zoomBookingLink(booking.id),
        });
    }

    /**
     * Notify user that their booking was confirmed
     */
    async notifyBookingConfirmed(
        userId: string,
        booking: ZoomBooking,
        _meetingLink?: string, // The join URL is on the booking page; a notification link stays inside iDesk.
    ): Promise<void> {
        await this.notifyBooking(userId, booking, NotificationType.ZOOM_BOOKING_CONFIRMED,
            'Booking Zoom dikonfirmasi',
            `Booking "${booking.title}" pada ${booking.bookingDate} pukul ${booking.startTime} sudah dikonfirmasi.`);

        // Emit via ZoomGateway for real-time calendar update
        // The Zoom socket is not tied to a signed-in user, so the event carries no title.
        this.zoomGateway.emitBookingCreated(booking.zoomAccountId, {
            id: booking.id,
            date: booking.bookingDate,
            startTime: booking.startTime,
            endTime: booking.endTime,
        });

        this.logger.log(`Notified user ${userId} of booking confirmation ${booking.id}`);
    }

    /**
     * Notify user that their booking was cancelled
     */
    async notifyBookingCancelled(
        userId: string,
        booking: ZoomBooking,
        reason: string,
        cancelledByName: string,
    ): Promise<void> {
        await this.notifyBooking(userId, booking, NotificationType.ZOOM_BOOKING_CANCELLED,
            'Booking Zoom dibatalkan',
            `Booking "${booking.title}" pada ${booking.bookingDate} dibatalkan oleh ${cancelledByName}. Alasan: ${reason}`);

        // Emit via ZoomGateway for real-time calendar update
        this.zoomGateway.emitBookingCancelled(booking.zoomAccountId, booking.id, reason);

        this.logger.log(`Notified user ${userId} of booking cancellation ${booking.id}`);
    }

    /**
     * Notify user of upcoming booking (reminder)
     */
    async notifyBookingReminder(
        userId: string,
        booking: ZoomBooking,
        minutesBefore: number,
    ): Promise<void> {
        await this.notifyBooking(userId, booking, NotificationType.ZOOM_BOOKING_REMINDER,
            `Meeting dimulai ${minutesBefore} menit lagi`,
            `Meeting Zoom "${booking.title}" dimulai pukul ${booking.startTime}.`);

        this.logger.log(`Sent ${minutesBefore}min reminder to user ${userId} for booking ${booking.id}`);
    }

    /**
     * Broadcast calendar update to all connected clients
     * Used for real-time calendar sync
     */
    broadcastCalendarUpdate(zoomAccountId: string, action: 'created' | 'cancelled' | 'updated'): void {
        if (action === 'created') {
            this.zoomGateway.emitBookingCreated(zoomAccountId, { action });
        } else if (action === 'cancelled') {
            this.zoomGateway.emitBookingCancelled(zoomAccountId, '');
        } else {
            this.zoomGateway.emitBookingUpdated(zoomAccountId, { action });
        }
        this.logger.debug(`Broadcasted calendar update for account ${zoomAccountId}: ${action}`);
    }

    /**
     * Broadcast settings changed event
     */
    broadcastSettingsChanged(): void {
        this.zoomGateway.emitSettingsChanged();
    }

    /**
     * Broadcast sync completed event
     */
    broadcastSyncCompleted(updatedCount: number): void {
        this.zoomGateway.emitSyncCompleted(updatedCount);
    }

    // ==================== EMAIL NOTIFICATIONS ====================

    /**
     * Send booking confirmation email with attached iCalendar (.ics) invite
     */
    async sendBookingConfirmationEmail(
        recipientEmail: string,
        recipientName: string,
        booking: ZoomBooking,
        joinUrl?: string,
        meetingId?: string,
        passcode?: string,
        customNote?: string,
        /** Every booking of a recurring series: one email listing all dates, one .ics holding them all. */
        series: ZoomBooking[] = [booking],
    ): Promise<void> {
        const formattedDate = series.length > 1
            ? series.map(b => formatDateIndonesian(b.bookingDate)).join('; ')
            : formatDateIndonesian(booking.bookingDate);
        const icsContent = generateIcsCalendar(series, joinUrl, passcode);

        try {
            await this.mailDispatch.send({
                to: recipientEmail,
                subject: `✅ Undangan Zoom Meeting: ${booking.title}`,
                template: 'zoom-booking',
                context: {
                    headerTitle: 'Zoom Meeting Confirmed',
                    actionBadge: 'CONFIRMED',
                    actionClass: 'action-created',
                    greeting: `Halo ${recipientName}, Anda dijadwalkan untuk mengikuti meeting Zoom berikut.`,
                    meetingTitle: booking.title,
                    meetingDate: formattedDate,
                    meetingTime: `${booking.startTime.substring(0, 5)} - ${booking.endTime.substring(0, 5)} WIB`,
                    duration: booking.durationMinutes,
                    hostName: booking.zoomAccount?.name || 'Zoom Host',
                    joinUrl,
                    meetingId: meetingId || 'N/A',
                    passcode,
                    note: customNote || 'File undangan kalender (.ics) terlampir. Buka file tersebut untuk otomatis menambahkan jadwal ke Outlook / Google Calendar Anda.',
                    year: new Date().getFullYear(),
                },
                attachments: [
                    {
                        filename: `zoom-meeting-${(booking.startTime || '0900').replace(':', '')}.ics`,
                        content: icsContent,
                        contentType: 'text/calendar; charset=UTF-8; method=REQUEST',
                    },
                ],
            });
            this.logger.log(`Booking confirmation email sent to ${recipientEmail} with calendar invite`);
        } catch (error) {
            this.logger.error(`Failed to send booking confirmation email to ${recipientEmail}:`, error);
        }
    }

    /**
     * Notify booker and all registered participants via email with calendar (.ics) invite. A recurring series is
     * announced once (all dates in one email and one .ics), and the booker is emailed once per booking/series even
     * when meeting creation is retried.
     */
    async notifyBookingCreatedWithInvites(
        bookingId: string,
        joinUrl?: string,
        meetingId?: string,
        passcode?: string,
    ): Promise<void> {
        const booking = await this.bookingRepo.findOne({
            where: { id: bookingId },
            relations: ['bookedByUser', 'zoomAccount', 'participants', 'meeting'],
        });

        if (!booking) {
            this.logger.warn(`Cannot send invites: booking ${bookingId} not found`);
            return;
        }

        const series = booking.seriesId
            ? await this.bookingRepo.find({
                where: { seriesId: booking.seriesId },
                relations: ['participants', 'meeting'],
                order: { bookingDate: 'ASC', startTime: 'ASC' },
            })
            : [booking];
        // Claim the series' confirmation: whichever occurrence's event comes first sends it; the rest find it taken.
        const unsent = series.filter(b => !b.confirmationSentAt);
        if (unsent.length === 0) return;
        const claim = await this.bookingRepo.createQueryBuilder()
            .update(ZoomBooking)
            .set({ confirmationSentAt: () => 'now()' })
            .where('id IN (:...ids)', { ids: unsent.map(b => b.id) })
            .andWhere('"confirmationSentAt" IS NULL')
            .execute();
        if (!claim.affected) return;

        const effectiveJoinUrl = joinUrl || booking.meeting?.joinUrl;
        const effectiveMeetingId = meetingId || (booking.meeting?.zoomMeetingId ? String(booking.meeting.zoomMeetingId) : undefined);
        const effectivePasscode = passcode || booking.meeting?.password;
        const seriesNote = series.length > 1 ? ` Jadwal berulang: ${series.length} pertemuan, semua tanggal ada di file kalender.` : '';

        // 1. Send confirmation email + .ics to the booker
        if (booking.bookedByUser?.email) {
            await this.sendBookingConfirmationEmail(
                booking.bookedByUser.email,
                booking.bookedByUser.fullName || 'Pemesan',
                booking,
                effectiveJoinUrl,
                effectiveMeetingId,
                effectivePasscode,
                'Jadwal Zoom Meeting Anda telah berhasil dibuat. File undangan kalender (.ics) terlampir untuk ditambahkan ke kalender Anda.' + seriesNote,
                series,
            );
        }

        // 2. One invitation (+ .ics for the whole series) per participant email, then mark every row of it.
        const rows = series.flatMap(b => b.participants ?? []).filter(p => p.email);
        const byEmail = new Map<string, ZoomParticipant[]>();
        for (const p of rows) byEmail.set(p.email.toLowerCase(), [...(byEmail.get(p.email.toLowerCase()) ?? []), p]);
        for (const participants of byEmail.values()) {
            if (participants.every(p => p.emailSent)) continue;
            const participant = participants[0];
            await this.sendBookingConfirmationEmail(
                participant.email,
                participant.name || participant.email.split('@')[0],
                booking,
                effectiveJoinUrl,
                effectiveMeetingId,
                effectivePasscode,
                `Anda diundang ke meeting Zoom oleh ${booking.bookedByUser?.fullName || 'rekan kerja'}. File undangan kalender (.ics) terlampir untuk ditambahkan ke kalender Anda.` + seriesNote,
                series,
            );
            const sentAt = new Date();
            await this.participantRepo.save(participants.map(p => ({ ...p, emailSent: true, emailSentAt: sentAt })));
        }
    }

    /**
     * Send booking rescheduled email
     */
    async sendBookingRescheduledEmail(
        recipientEmail: string,
        recipientName: string,
        booking: ZoomBooking,
        oldDate: string,
        oldTime: string,
        joinUrl?: string,
        meetingId?: string,
        passcode?: string,
    ): Promise<void> {
        const formattedDate = formatDateIndonesian(booking.bookingDate);

        try {
            await this.mailDispatch.send({
                to: recipientEmail,
                subject: `📅 Zoom Meeting Rescheduled: ${booking.title}`,
                template: 'zoom-booking',
                context: {
                    headerTitle: 'Meeting Rescheduled',
                    actionBadge: 'RESCHEDULED',
                    actionClass: 'action-rescheduled',
                    greeting: `Hi ${recipientName}, your Zoom meeting has been rescheduled.`,
                    meetingTitle: booking.title,
                    meetingDate: formattedDate,
                    meetingTime: `${booking.startTime.substring(0, 5)} - ${booking.endTime.substring(0, 5)} WIB`,
                    duration: booking.durationMinutes,
                    hostName: booking.zoomAccount?.name || 'Zoom Host',
                    oldDate,
                    oldTime,
                    joinUrl,
                    meetingId: meetingId || 'N/A',
                    passcode,
                    note: 'Jadwal meeting telah diubah. Pastikan untuk menyesuaikan agenda Anda.',
                    year: new Date().getFullYear(),
                },
            });
            this.logger.log(`Booking rescheduled email sent to ${recipientEmail}`);
        } catch (error) {
            this.logger.error(`Failed to send rescheduled email to ${recipientEmail}:`, error);
        }
    }

    /**
     * Send booking cancelled email
     */
    async sendBookingCancelledEmail(
        recipientEmail: string,
        recipientName: string,
        booking: ZoomBooking,
        cancellationReason: string,
        cancelledByName: string,
    ): Promise<void> {
        const formattedDate = formatDateIndonesian(booking.bookingDate);

        try {
            await this.mailDispatch.send({
                to: recipientEmail,
                subject: `❌ Zoom Meeting Cancelled: ${booking.title}`,
                template: 'zoom-booking',
                context: {
                    headerTitle: 'Meeting Cancelled',
                    actionBadge: 'CANCELLED',
                    actionClass: 'action-cancelled',
                    greeting: `Hi ${recipientName}, a Zoom meeting has been cancelled.`,
                    meetingTitle: booking.title,
                    meetingDate: formattedDate,
                    meetingTime: `${booking.startTime.substring(0, 5)} - ${booking.endTime.substring(0, 5)} WIB`,
                    duration: booking.durationMinutes,
                    hostName: booking.zoomAccount?.name || 'Zoom Host',
                    cancellationReason: `Dibatalkan oleh: ${cancelledByName}\n\n${cancellationReason}`,
                    year: new Date().getFullYear(),
                },
            });
            this.logger.log(`Booking cancelled email sent to ${recipientEmail}`);
        } catch (error) {
            this.logger.error(`Failed to send cancelled email to ${recipientEmail}:`, error);
        }
    }

    /**
     * Send booking reminder email with attached iCalendar (.ics) invite
     */
    async sendBookingReminderEmail(
        recipientEmail: string,
        recipientName: string,
        booking: ZoomBooking,
        joinUrl?: string,
        meetingId?: string,
        passcode?: string,
        customNote?: string,
    ): Promise<void> {
        const formattedDate = formatDateIndonesian(booking.bookingDate);
        const icsContent = generateIcsCalendar(booking, joinUrl, passcode);

        try {
            await this.mailDispatch.send({
                to: recipientEmail,
                subject: `⏰ Pengingat Zoom Meeting: ${booking.title}`,
                template: 'zoom-booking',
                context: {
                    headerTitle: 'Pengingat Zoom Meeting',
                    actionBadge: 'REMINDER',
                    actionClass: 'action-created',
                    greeting: `Halo ${recipientName}, ini adalah pengingat untuk jadwal meeting Zoom Anda.`,
                    meetingTitle: booking.title,
                    meetingDate: formattedDate,
                    meetingTime: `${booking.startTime.substring(0, 5)} - ${booking.endTime.substring(0, 5)} WIB`,
                    duration: booking.durationMinutes,
                    hostName: booking.zoomAccount?.name || 'Zoom Host',
                    joinUrl,
                    meetingId: meetingId || 'N/A',
                    passcode,
                    note: customNote || 'File undangan kalender (.ics) terlampir. Anda dapat membukanya untuk otomatis menambahkan jadwal ke Outlook Calendar.',
                    year: new Date().getFullYear(),
                },
                attachments: [
                    {
                        filename: `zoom-meeting-${(booking.startTime || '0900').replace(':', '')}.ics`,
                        content: icsContent,
                        contentType: 'text/calendar; charset=UTF-8; method=REQUEST',
                    },
                ],
            });
            this.logger.log(`Booking reminder email sent to ${recipientEmail} with ICS attachment`);
        } catch (error) {
            this.logger.error(`Failed to send reminder email to ${recipientEmail}:`, error);
        }
    }
}
