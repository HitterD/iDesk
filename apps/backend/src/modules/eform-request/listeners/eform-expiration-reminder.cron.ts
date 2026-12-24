import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Raw, Repository } from 'typeorm';
import { EFormRequest, EFormStatus } from '../entities';
import { ACCESS_KEPT_KEY, GIVEN_END_KEY } from '../../request-flow/domain/access-issue';
import { NotificationCenterService } from '../../notifications/notification-center.service';
import { NotificationType } from '../../notifications/entities/notification.entity';
import { runOncePerPeriod } from '../../../shared/core/utils/run-exclusive';
import { businessMinutesBetween, type BusinessSchedule, DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';
import { BusinessHoursService } from '../../sla-config/business-hours.service';
import { DEFAULT_HOLIDAYS } from '../../sla-config/default-holidays';
import { MailDispatchService } from '../../../shared/mail/mail-dispatch.service';
import { buildAppUrl } from '../../../shared/mail/app-url.util';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';

const DEFAULT_WORK_SCHEDULE: BusinessSchedule = {
  workDays: [1, 2, 3, 4, 5],
  startTime: 480,
  endTime: 1020,
  timezone: DEFAULT_TIMEZONE,
  holidays: DEFAULT_HOLIDAYS,
};
const UPLOAD_REMINDER_BUSINESS_DAYS = 2;
const MS_PER_DAY = 86_400_000;

@Injectable()
export class EFormExpirationReminderCron {
  private readonly logger = new Logger(EFormExpirationReminderCron.name);

  constructor(
    @InjectRepository(EFormRequest)
    private readonly eformRepo: Repository<EFormRequest>,
    private readonly notificationCenter: NotificationCenterService,
    private readonly dataSource: DataSource,
    @Optional() private readonly businessHours?: BusinessHoursService,
    @Optional() private readonly mailDispatch?: MailDispatchService,
    @Optional() @InjectRepository(User) private readonly userRepo?: Repository<User>,
  ) {}

  @Cron('30 7 * * *', { timeZone: 'Asia/Jakarta', name: 'eform-expiration-reminder' })
  async runDaily() {
    this.logger.log('Starting daily E-Form expiration reminder scan...');
    try {
      // Once per WIB day across replicas and restarts.
      const scannedCount = await runOncePerPeriod(this.dataSource, 'eform-expiration-reminder', localDateKey(new Date(), DEFAULT_TIMEZONE), () => this.scanAndNotify());
      if (scannedCount === undefined) {
        this.logger.log('E-Form expiration reminders already sent today; skipped.');
        return;
      }
      this.logger.log(`E-Form expiration reminder scan completed. Sent ${scannedCount} reminders.`);
    } catch (error: any) {
      this.logger.error(`Error during E-Form expiration reminder scan: ${error.message}`, error.stack);
    }
  }

  /** Parses YYYY-MM-DD to UTC midnight ms so calendar-day subtraction in DEFAULT_TIMEZONE never depends on host TZ. */
  private parseCalendarDayUtc(dateStr: string): number | null {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return null;
    }
    return utcMs;
  }

  async scanAndNotify(referenceNow = new Date()): Promise<number> {
    const confirmedRequests = await this.eformRepo.find({
      where: [
        { status: EFormStatus.CONFIRMED },
        // The space before ->> matters: without it TypeORM does not translate the column name and the whole query fails.
        // Closed without a new signed form while the access given earlier still works: it ends like any other.
        { status: EFormStatus.CANCELLED, formData: Raw((column) => `${column} ->> '${ACCESS_KEPT_KEY}' = 'true'`) },
      ],
    });

    if (confirmedRequests.length === 0) {
      return 0;
    }

    const todayMs = this.parseCalendarDayUtc(localDateKey(referenceNow, DEFAULT_TIMEZONE));
    if (todayMs === null) return 0;

    const credExpiresByReq = await this.loadCredentialExpiries(confirmedRequests.map((r) => r.id));
    let reminderCount = 0;

    for (const req of confirmedRequests) {
      const credDate = credExpiresByReq.get(req.id);
      const sampaiTanggalStr = credDate
        ? localDateKey(credDate, DEFAULT_TIMEZONE)
        : req.formData?.[GIVEN_END_KEY] ?? req.formData?.sampaiTanggal;
      if (!sampaiTanggalStr) {
        // Permanent access (e.g. Website permanent), skip
        continue;
      }

      const endMs = this.parseCalendarDayUtc(sampaiTanggalStr);
      if (endMs === null) continue;

      const diffDays = Math.round((endMs - todayMs) / MS_PER_DAY);

      let reminderTitle = '';
      let reminderMessageForUser = '';
      let reminderMessageForIct = '';

      if (diffDays === 7) {
        reminderTitle = `Pengingat: Akses ${req.formType} Berakhir dalam 7 Hari`;
        reminderMessageForUser = `Akses ${req.formType} Anda (#${req.id.slice(0, 8).toUpperCase()}) akan berakhir pada ${sampaiTanggalStr} (7 hari lagi). Ajukan perpanjangan jika masih dibutuhkan.`;
        reminderMessageForIct = `Akses ${req.formType} untuk ${req.requesterName} (#${req.id.slice(0, 8).toUpperCase()}) akan berakhir dalam 7 hari (${sampaiTanggalStr}).`;
      } else if (diffDays === 3) {
        reminderTitle = `Peringatan: Akses ${req.formType} Berakhir dalam 3 Hari`;
        reminderMessageForUser = `Akses ${req.formType} Anda (#${req.id.slice(0, 8).toUpperCase()}) akan segera berakhir pada ${sampaiTanggalStr} (3 hari lagi). Segera ajukan perpanjangan agar akses tidak terputus.`;
        reminderMessageForIct = `Akses ${req.formType} untuk ${req.requesterName} (#${req.id.slice(0, 8).toUpperCase()}) akan segera berakhir dalam 3 hari (${sampaiTanggalStr}).`;
      } else if (diffDays === 0) {
        reminderTitle = `Pemberitahuan: Akses ${req.formType} Berakhir Hari Ini`;
        reminderMessageForUser = `Masa berlaku akses ${req.formType} Anda (#${req.id.slice(0, 8).toUpperCase()}) berakhir hari ini (${sampaiTanggalStr}).`;
        reminderMessageForIct = `Masa berlaku akses ${req.formType} untuk ${req.requesterName} (#${req.id.slice(0, 8).toUpperCase()}) berakhir hari ini (${sampaiTanggalStr}). Harap verifikasi penutupan/pencabutan akses.`;
      }

      if (reminderTitle) {
        reminderCount++;
        const link = req.sourceTicketId ? `/tickets/${req.sourceTicketId}` : `/eform-access/${req.id}`;

        // 1. Notify user pemohon
        if (req.requesterId) {
          try {
            await this.notificationCenter.send({
              userId: req.requesterId,
              type: NotificationType.EFORM_EXPIRY_REMINDER,
              title: reminderTitle,
              message: reminderMessageForUser,
              ticketId: req.sourceTicketId ?? undefined,
              referenceId: req.id,
              link,
            });
          } catch (err: any) {
            this.logger.warn(`Failed to send reminder to user ${req.requesterId}: ${err.message}`);
          }
        }

        // 2. ICT only on the last day, to verify the access is closed: operational support at the request's
        //    site plus cross-site staff (fail-closed when the request has no site). H-7/H-3 are the requester's.
        if (diffDays === 0) {
          try {
            const ictUsers = await this.notificationCenter.findStaffAtSite(
              [UserRole.AGENT_OPERATIONAL_SUPPORT], req.siteId, req.requesterId ? [req.requesterId] : [],
            );
            await this.notificationCenter.sendBulk(ictUsers.map(u => u.id), {
              type: NotificationType.EFORM_EXPIRY_REMINDER,
              title: reminderTitle,
              message: reminderMessageForIct,
              ticketId: req.sourceTicketId ?? undefined,
              referenceId: req.id,
              link,
            });
          } catch (err: any) {
            this.logger.warn(`Failed to send expiry reminder to ICT for ${req.id}: ${err.message}`);
          }
        }
      }
    }

    return reminderCount;
  }

  /** Daily check at 08:00 WIB: reminds users who have not uploaded their signed E-Form after 2 business days. Never auto-closes. */
  @Cron('0 8 * * *', { timeZone: 'Asia/Jakarta', name: 'eform-signed-upload-reminder' })
  async runSignedUploadReminders(): Promise<void> {
    try {
      const sent = await runOncePerPeriod(
        this.dataSource,
        'eform-signed-upload-reminder',
        localDateKey(new Date(), DEFAULT_TIMEZONE),
        () => this.scanPendingSignedUploads(),
      );
      if (sent !== undefined && sent > 0) {
        this.logger.log(`Sent ${sent} signed-form upload reminder(s).`);
      }
    } catch (error: any) {
      this.logger.error(`Error during signed-form upload reminder scan: ${error.message}`, error.stack);
    }
  }

  async scanPendingSignedUploads(now = new Date()): Promise<number> {
    const waiting = await this.eformRepo.find({
      where: {
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        approvalMode: 'PAPER_UPLOAD',
        signedUploadReminderSentAt: IsNull(),
      },
    });
    if (waiting.length === 0) return 0;

    const schedule = this.businessHours ? await this.businessHours.getSchedule() : DEFAULT_WORK_SCHEDULE;
    const dayMinutes = Math.max(1, schedule.endTime - schedule.startTime);
    const thresholdMinutes = UPLOAD_REMINDER_BUSINESS_DAYS * dayMinutes;
    const revSince = await this.loadLatestRevisionDates(waiting.map((r) => r.id));

    let sentCount = 0;
    for (const req of waiting) {
      const refTime = revSince.get(req.id) ?? req.submittedAt ?? req.createdAt;
      if (!refTime) continue;
      if (businessMinutesBetween(new Date(refTime), now, schedule) < thresholdMinutes) continue;

      const docLabel = req.documentNumber || req.formType;
      const link = req.sourceTicketId ? `/tickets/${req.sourceTicketId}` : `/eform-access/${req.id}`;
      const title = `Pengingat: Upload Form ber-TTD (${docLabel})`;
      const message = `Pengajuan E-Form ${req.formType} (${docLabel}) masih menunggu form yang sudah ditandatangani atasan. Silakan unggah agar tim ICT dapat memproses akses Anda.`;

      try {
        await this.notificationCenter.send({
          userId: req.requesterId,
          type: NotificationType.EFORM_SUBMITTED,
          title,
          message,
          ticketId: req.sourceTicketId ?? undefined,
          referenceId: `${req.id}_upload_reminder`,
          link,
        });
        const email = req.requesterEmail || (this.userRepo
          ? (await this.userRepo.findOne({ where: { id: req.requesterId }, select: ['id', 'email'] }))?.email
          : null);
        if (email && this.mailDispatch) {
          await this.mailDispatch.send({
            to: email,
            subject: title,
            template: 'eform-request',
            context: {
              request: req,
              recipientName: req.requesterName,
              message,
              link: buildAppUrl(link),
              year: new Date().getFullYear(),
            },
          });
        }
        await this.eformRepo.update({ id: req.id }, { signedUploadReminderSentAt: now });
        sentCount++;
      } catch (err: any) {
        this.logger.warn(`Failed sending upload reminder for ${req.id}: ${err?.message ?? err}`);
      }
    }
    return sentCount;
  }

  private async loadCredentialExpiries(eformIds: string[]): Promise<Map<string, Date>> {
    const map = new Map<string, Date>();
    if (eformIds.length === 0 || typeof this.dataSource?.query !== 'function') return map;
    try {
      const rows = await this.dataSource.query(
        `SELECT "eformRequestId", "accessExpiresAt" FROM eform_credentials WHERE "eformRequestId" = ANY($1::uuid[]) AND "accessExpiresAt" IS NOT NULL`,
        [eformIds],
      );
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r?.eformRequestId && r?.accessExpiresAt) map.set(r.eformRequestId, new Date(r.accessExpiresAt));
        }
      }
    } catch {
      // Tolerate unit-test mocks without eform_credentials rows.
    }
    return map;
  }

  private async loadLatestRevisionDates(eformIds: string[]): Promise<Map<string, Date>> {
    const map = new Map<string, Date>();
    if (eformIds.length === 0 || typeof this.dataSource?.query !== 'function') return map;
    try {
      const rows = await this.dataSource.query(
        `SELECT "eformRequestId", MAX("reviewedAt") AS "reviewedAt" FROM eform_signed_uploads WHERE "eformRequestId" = ANY($1::uuid[]) AND "status" IN ('REVISION_REQUESTED', 'STALE') GROUP BY "eformRequestId"`,
        [eformIds],
      );
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r?.eformRequestId && r?.reviewedAt) map.set(r.eformRequestId, new Date(r.reviewedAt));
        }
      }
    } catch {
      // Tolerate unit-test mocks.
    }
    return map;
  }
}
