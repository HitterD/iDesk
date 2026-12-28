import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { wibStartOfMonth, wibStartOfToday } from '../../../shared/core/utils/wib-date.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import * as ExcelJS from 'exceljs';
import { createHash } from 'crypto';

import { within } from '../../../shared/core/utils/within.util';
import { MailDelivery, MailDispatchService } from '../../../shared/mail/mail-dispatch.service';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';

import {
  ScheduledReportConfig,
  ReportType,
  ScheduleType,
  TargetAgentCategory,
} from '../entities/scheduled-report-config.entity';
import {
  ScheduledReportExecution,
  ExecutionStatus,
} from '../entities/scheduled-report-execution.entity';

import { DateRange } from './agent-performance.report';
import { fmtDec, fmtPeriod, fmtPct, REPORT_COHORT, DAILY_CREATED_LABEL, DAILY_DONE_LONG_LABEL } from './report-pdf-canvas';
import { ReportWorkbookService } from '../excel/report-workbook.service';
import { localDateKey } from '../../sla-config/business-hours.calc';
import { TicketVolumeReport } from './ticket-volume.report';
import { ReportsService } from '../reports.service';
import { ReportTeam, rolesForTeam, teamLabel, ALL_TEAM_AGENT_ROLES } from '../utils/report-team-scope.util';
import { TICKET_CROSS_SITE_ROLES } from '../../../shared/core/utils/site-scope.util';
import { HandlingTeam } from '../../ticketing/entities/ticket.entity';
import {
  createStyledWorkbook,
  drawCorporateExcelHeader,
  drawExecutiveKpiCards,
  applyHeaderStyle,
  applyRowStyle,
  setupFreezePanes,
  applyAutoFilter,
  autoFitColumns,
  applyFullBorders,
  EXCEL_STYLES,
} from '../utils/excel-styles.util';

export const AGENT_ROLES_REGULAR: UserRole[] = [
  UserRole.AGENT,
  UserRole.AGENT_ADMIN,
  UserRole.AGENT_OPERATIONAL_SUPPORT,
];

export const AGENT_ROLES_ORACLE: UserRole[] = [UserRole.AGENT_ORACLE];

export const ALL_AGENT_ROLES: UserRole[] = [...ALL_TEAM_AGENT_ROLES];

/**
 * Team a config covers. `targetTeam` wins; older configs only carry the
 * legacy agent category (REGULAR → IT Support, ORACLE → Oracle/K2).
 */
export function effectiveTeam(config: Pick<ScheduledReportConfig, 'targetTeam' | 'targetAgentCategory'>): ReportTeam | undefined {
  if (config.targetTeam) return config.targetTeam;
  if (config.targetAgentCategory === TargetAgentCategory.REGULAR) return HandlingTeam.OPS_SUPPORT;
  if (config.targetAgentCategory === TargetAgentCategory.ORACLE) return HandlingTeam.ORACLE_DEV;
  return undefined;
}

/**
 * How long a run waits for the queue before writing its history, and how long "Kirim sekarang" waits
 * for the run: both under the 30 s request timeout of the page.
 */
export const DELIVERY_WAIT_MS = 20_000;

/** History text for a recipient whose mail has not gone out. */
function notDeliveredReason({ pending, error }: MailDelivery): string {
  if (!pending) return `send_failed: ${error}`;
  return `queued: masih dalam proses, belum terkirim${error ? ` (percobaan pertama gagal: ${error})` : ''}`;
}

/**
 * Queue job id of one scheduled mail: the same schedule, period (in the subject) and address. A second
 * run while the first mail is still queued finds it there instead of adding another.
 */
export function reportJobId(configId: string, email: string, subject: string): string {
  return `report-${createHash('sha1').update(`${configId}\n${email}\n${subject}`).digest('hex')}`;
}

/** The word the Ringkasan subject carries for each schedule. */
const SUMMARY_CADENCE: Readonly<Record<ScheduleType, string>> = {
  [ScheduleType.DAILY]: 'Harian',
  [ScheduleType.WEEKLY]: 'Mingguan',
  [ScheduleType.MONTHLY]: 'Bulanan',
};

/** Dev agents handle tickets from every site, so they may receive any site's report. */
export function isCrossSiteRecipientRole(role: UserRole | string): boolean {
  return TICKET_CROSS_SITE_ROLES.includes(role as UserRole);
}

/**
 * DynamicScheduledReportsService
 *
 * Manages per-config cron jobs for scheduled reports.
 * - Registers jobs on startup (active configs)
 * - Registers/unregisters on create/update/toggle/remove
 * - Executes: generate (with site + category filters) → validate recipients → email per agent → log execution
 */
const MS_PER_DAY = 86_400_000;

/**
 * Period a scheduled report covers, on WIB calendar days (jobs fire in Asia/Jakarta,
 * but the process clock is UTC, so local Date math would shift every window by 7h):
 * DAILY = yesterday, WEEKLY = the 7 days before today, MONTHLY = previous month.
 */
export function computeReportDateRange(schedule: ScheduleType, now: Date): DateRange {
  const today = wibStartOfToday(now);
  if (schedule === ScheduleType.DAILY) {
    return { startDate: new Date(today.getTime() - MS_PER_DAY), endDate: new Date(today.getTime() - 1) };
  }
  if (schedule === ScheduleType.WEEKLY) {
    return { startDate: new Date(today.getTime() - 7 * MS_PER_DAY), endDate: new Date(today.getTime() - 1) };
  }
  if (schedule === ScheduleType.MONTHLY) {
    const thisMonth = wibStartOfMonth(now);
    return { startDate: wibStartOfMonth(new Date(thisMonth.getTime() - 1)), endDate: new Date(thisMonth.getTime() - 1) };
  }
  throw new Error(`Unsupported schedule: ${schedule}`);
}

@Injectable()
export class DynamicScheduledReportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DynamicScheduledReportsService.name);
  private readonly jobNamePrefix = 'scheduled-report-';
  /** Runs in progress, by config id. */
  private readonly runs = new Map<string, Promise<void>>();

  constructor(
    @InjectRepository(ScheduledReportConfig)
    private readonly configRepo: Repository<ScheduledReportConfig>,

    @InjectRepository(ScheduledReportExecution)
    private readonly executionRepo: Repository<ScheduledReportExecution>,

    private readonly schedulerRegistry: SchedulerRegistry,

    private readonly ticketVolumeReport: TicketVolumeReport,
    private readonly workbookService: ReportWorkbookService,
    private readonly reportsService: ReportsService,

    private readonly mailDispatch: MailDispatchService,

    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async onModuleInit() {
    this.logger.log('Initializing dynamic scheduled reports...');
    const activeConfigs = await this.configRepo.find({
      where: { isActive: true, deletedAt: IsNull() },
    });

    for (const cfg of activeConfigs) {
      try {
        this.registerConfig(cfg);
      } catch (err) {
        this.logger.error(`Failed to register config ${cfg.id} on startup: ${err}`);
      }
    }
    this.logger.log(`Registered ${activeConfigs.length} active scheduled report configs`);
  }

  async onModuleDestroy() {
    this.logger.log('Shutting down dynamic scheduled reports...');
    const jobs = this.schedulerRegistry.getCronJobs();
    for (const [name] of jobs) {
      if (name.startsWith(this.jobNamePrefix)) {
        try {
          const job = this.schedulerRegistry.getCronJob(name);
          job.stop();
          this.schedulerRegistry.deleteCronJob(name);
        } catch (e) {
          // ignore
        }
      }
    }
  }

  /**
   * Build cron expression from schedule + sendTime (HH:mm)
   */
  private getCronExpression(schedule: ScheduleType, sendTime: string): string {
    const [hourStr, minuteStr] = sendTime.split(':');
    const hour = parseInt(hourStr, 10);
    const minute = parseInt(minuteStr, 10);

    if (schedule === ScheduleType.DAILY) {
      return `${minute} ${hour} * * *`;
    }
    if (schedule === ScheduleType.WEEKLY) {
      // Monday
      return `${minute} ${hour} * * 1`;
    }
    if (schedule === ScheduleType.MONTHLY) {
      // 1st of month
      return `${minute} ${hour} 1 * *`;
    }
    throw new Error(`Unsupported schedule: ${schedule}`);
  }

  private computeDateRange(schedule: ScheduleType): DateRange {
    return computeReportDateRange(schedule, new Date());
  }

  /**
   * Register (or replace) a cron job for a config.
   * Called after create or update (when active).
   */
  registerConfig(config: ScheduledReportConfig) {
    const name = `${this.jobNamePrefix}${config.id}`;

    // Remove existing if present (e.g., schedule changed)
    this.unregisterJob(config.id);

    const cronTime = this.getCronExpression(config.schedule, config.sendTime);

    const job = new CronJob(
      cronTime,
      async () => {
        this.logger.log(`Running scheduled report job for config ${config.id} (${config.name})`);
        try {
          await this.runReport(config.id);
        } catch (err) {
          this.logger.error(`Scheduled report ${config.id} failed: ${err}`);
        }
      },
      null, // onComplete
      true, // start
      'Asia/Jakarta', // timezone
    );

    this.schedulerRegistry.addCronJob(name, job as any);
    this.logger.log(`Registered cron job "${name}" with expression "${cronTime}"`);
  }

  /**
   * Unregister a job by config id.
   */
  unregisterJob(configId: string) {
    const name = `${this.jobNamePrefix}${configId}`;
    try {
      if (this.schedulerRegistry.doesExist('cron', name)) {
        const job = this.schedulerRegistry.getCronJob(name);
        job.stop();
        this.schedulerRegistry.deleteCronJob(name);
        this.logger.log(`Unregistered cron job "${name}"`);
      }
    } catch (e) {
      // ignore if not found
    }
  }

  /**
   * Manually trigger a report now (used by controller trigger endpoint). Returns within the page's
   * request timeout; a slow report goes on and shows in the history when done.
   */
  async triggerNow(configId: string): Promise<void> {
    await within(this.runReport(configId), DELIVERY_WAIT_MS);
  }

  /**
   * One run per config at a time: a second click, or the cron, joins the run in progress
   * instead of mailing the report twice.
   */
  runReport(configId: string): Promise<void> {
    let run = this.runs.get(configId);
    if (!run) {
      run = this.executeReport(configId).finally(() => this.runs.delete(configId));
      this.runs.set(configId, run);
    }
    return run;
  }

  /**
   * Core execution logic.
   * Always logs an execution record.
   */
  private async executeReport(configId: string): Promise<void> {
    const config = await this.configRepo.findOne({ where: { id: configId } });
    if (!config) {
      this.logger.warn(`Config ${configId} not found, skipping run`);
      return;
    }

    if (!config.isActive) {
      this.unregisterJob(configId);
      return;
    }

    const executedAt = new Date();
    let execution: ScheduledReportExecution | null = null;

    try {
      // Compute range
      const dateRange = this.computeDateRange(config.schedule);

      // Generate report buffer + metadata
      const { buffer, filename, subject, body } = await this.generateReportArtifacts(config, dateRange);

      // Load and validate recipients
      const recipientsRaw = config.recipientUserIds?.length
        ? await this.userRepo.findByIds(config.recipientUserIds)
        : [];

      const validRecipients = this.filterValidRecipients(recipientsRaw, config);

      const recipientsCount = recipientsRaw.length;
      let emailsSent = 0;
      let pendingCount = 0;
      const skipped: Array<{ userId: string; reason: string }> = [];

      if (validRecipients.length === 0) {
        this.logger.warn(`No valid recipients for config ${config.id}`);
      } else {
        const addressed: User[] = [];
        for (const user of validRecipients) {
          if (user.email) addressed.push(user);
          else skipped.push({ userId: user.id, reason: 'no_email' });
        }
        try {
          const deliveries = await this.mailDispatch.deliver(
            addressed.map((user) => ({
              to: user.email,
              subject,
              text: body,
              attachments: [{ filename, content: buffer }],
              jobId: reportJobId(config.id, user.email, subject),
            })),
            DELIVERY_WAIT_MS,
          );
          deliveries.forEach((delivery, i) => {
            if (delivery.delivered) {
              emailsSent++;
              return;
            }
            if (delivery.pending) pendingCount++;
            skipped.push({ userId: addressed[i].id, reason: notDeliveredReason(delivery) });
          });
        } catch (mailErr) {
          for (const user of addressed) skipped.push({ userId: user.id, reason: `send_failed: ${mailErr}` });
        }
      }

      // Determine status
      let status: ExecutionStatus = ExecutionStatus.SUCCESS;
      // A mail still on its way has not failed: the run is PARTIAL, and `pendingCount` makes the
      // page say "Dalam proses". Without one, PARTIAL reads "Sebagian terkirim" and needs a delivery.
      if (emailsSent === 0 && pendingCount === 0 && recipientsCount > 0) {
        status = ExecutionStatus.FAILED;
      } else if (emailsSent < recipientsCount) {
        status = ExecutionStatus.PARTIAL;
      }

      // Save execution
      execution = this.executionRepo.create({
        configId: config.id,
        executedAt,
        status,
        recipientsCount,
        emailsSent,
        errorMessage: skipped.length ? JSON.stringify({ skipped }) : null,
        metadata: {
          dateRange: {
            startDate: dateRange.startDate.toISOString(),
            endDate: dateRange.endDate.toISOString(),
          },
          reportType: config.reportType,
          targetAgentCategory: config.targetAgentCategory,
          targetTeam: effectiveTeam(config) ?? null,
          pendingCount,
        },
      });
      await this.executionRepo.save(execution);

      // Update lastRunAt
      config.lastRunAt = executedAt;
      await this.configRepo.save(config);

      this.logger.log(
        `Scheduled report ${config.id} completed: ${emailsSent}/${recipientsCount} emails sent (status=${status})`,
      );
    } catch (err) {
      // Log failure execution
      execution = this.executionRepo.create({
        configId: config.id,
        executedAt,
        status: ExecutionStatus.FAILED,
        recipientsCount: config.recipientUserIds?.length ?? 0,
        emailsSent: 0,
        errorMessage: err instanceof Error ? err.message : String(err),
        metadata: null,
      });
      await this.executionRepo.save(execution);

      this.logger.error(`Scheduled report ${config.id} failed: ${err}`);
      // Do not throw — we want the job to continue on next run
    }
  }

  /**
   * Filter users to only those who should receive this report.
   */
  private filterValidRecipients(users: User[], config: ScheduledReportConfig): User[] {
    const allowedRoles = rolesForTeam(effectiveTeam(config)) as string[];
    return users.filter((u) => {
      if (!u.isActive) return false;
      if (!allowedRoles.includes(u.role as string)) return false;
      return u.siteId === config.siteId || isCrossSiteRecipientRole(u.role);
    });
  }

  /**
   * Generate the Excel buffer and email metadata for a config + date range.
   */
  private async generateReportArtifacts(
    config: ScheduledReportConfig,
    dateRange: DateRange,
  ): Promise<{ buffer: Buffer; filename: string; subject: string; body: string }> {
    const periodLabel = `${fmtPeriod(dateRange)} · ${REPORT_COHORT}`;
    const team = effectiveTeam(config);
    const scope = { siteId: config.siteId, team };
    const teamText = teamLabel(team);
    const scopeText = await this.reportsService.scopeLabel(scope);

    if (config.reportType === ReportType.TICKET_VOLUME) {
      const volume = await this.ticketVolumeReport.generate(dateRange, scope);
      const buffer = await this.buildVolumeExcel(volume.data, dateRange, scopeText);
      const filename = `ticket-volume-${config.siteId}-${Date.now()}.xlsx`;
      return {
        buffer,
        filename,
        subject: `Laporan Volume Tiket ${teamText} - ${periodLabel}`,
        body: `Terlampir laporan volume tiket ${teamText} untuk periode ${periodLabel} (site: ${config.siteId}).`,
      };
    }

    // Ringkasan and Kinerja Teknisi are the very files the Reports page downloads for these days.
    const days = [localDateKey(dateRange.startDate), localDateKey(dateRange.endDate)] as const;
    const isAgents = config.reportType === ReportType.AGENT_PERFORMANCE;
    const report = isAgents
      ? await this.workbookService.buildAgents(...days, scope)
      : await this.workbookService.buildSummary(...days, scope);
    const buffer = (await report.workbook.xlsx.writeBuffer()) as unknown as Buffer;
    const { filename } = report;

    if (isAgents) {
      return {
        buffer,
        filename,
        subject: `Laporan Performa Agent ${teamText} - ${periodLabel}`,
        body: `Terlampir laporan performa agent ${teamText} untuk periode ${periodLabel} (site: ${config.siteId}).`,
      };
    }

    return {
      buffer,
      filename,
      subject: `Laporan Ringkasan ${SUMMARY_CADENCE[config.schedule]} ${teamText} - ${periodLabel}`,
      body: `Terlampir laporan ringkasan ${teamText} untuk periode ${periodLabel} (site: ${config.siteId}).`,
    };
  }

  // ---------- Excel builders (in-memory) ----------

  private async buildVolumeExcel(data: any, dateRange: DateRange, scopeText: string): Promise<Buffer> {
    const wb = createStyledWorkbook();
    const periodStr = `${fmtPeriod(dateRange)} · ${REPORT_COHORT}`;

    // Sheet 1: Summary
    const summary = wb.addWorksheet('Summary');
    let curRow = drawCorporateExcelHeader(summary, 'LAPORAN VOLUME TIKET TERJADWAL', periodStr, scopeText, 'D');

    curRow = drawExecutiveKpiCards(
      summary,
      curRow,
      [
        { label: 'Total Tiket Masuk', value: (data.summary.totalCreated ?? 0).toLocaleString('id-ID'), subtext: `Rata-rata ${fmtDec(data.summary.avgPerDay)} tiket/hari` },
        { label: 'Total Tiket Selesai', value: (data.summary.totalResolved ?? 0).toLocaleString('id-ID'), subtext: `Peak: ${data.summary.peakCount ?? 0} (${data.summary.peakDay ?? '-'})` },
        { label: 'Tiket Pending/Open', value: (data.summary.totalPending ?? 0).toLocaleString('id-ID'), subtext: 'Memerlukan tindak lanjut' },
      ],
      [['A', 'B'], ['C', 'D'], ['E', 'F']]
    );

    summary.mergeCells(`A${curRow}:D${curRow}`);
    const secHead = summary.getCell(`A${curRow}`);
    secHead.value = 'DETAIL METRIK VOLUME TIKET';
    Object.assign(secHead, { style: EXCEL_STYLES.sectionHeader });
    summary.getRow(curRow).height = 22;
    curRow++;

    const metricHeaderRow = curRow;
    summary.getRow(metricHeaderRow).values = ['Parameter Metrik', 'Nilai'];
    summary.mergeCells(`B${metricHeaderRow}:D${metricHeaderRow}`);
    applyHeaderStyle(summary.getRow(metricHeaderRow));
    curRow++;

    const metricRows = [
      ['Periode Laporan', periodStr],
      ['Total Tiket Masuk (Created)', data.summary.totalCreated ?? 0],
      ['Dibatalkan', data.summary.totalCancelled],
      ['Tiket tidak dibatalkan', data.summary.totalEligible],
      ['Tingkat penyelesaian', fmtPct(data.summary.resolutionRate)],
      ['Total Tiket Diselesaikan (Resolved)', data.summary.totalResolved ?? 0],
      ['Total Tiket Masih Tertunda (Pending)', data.summary.totalPending ?? 0],
      ['Rata-rata Tiket Per Hari', data.summary.avgPerDay ?? 0],
      ['Hari dengan Volume Puncak', data.summary.peakDay ?? '-'],
      ['Jumlah Tiket pada Volume Puncak', data.summary.peakCount ?? 0],
    ];

    metricRows.forEach((r, idx) => {
      const row = summary.getRow(curRow);
      row.values = [r[0], r[1]];
      summary.mergeCells(`B${curRow}:D${curRow}`);
      applyRowStyle(row, idx);
      curRow++;
    });

    applyFullBorders(summary, metricHeaderRow, curRow - 1, 4);
    summary.columns = [{ width: 32 }, { width: 18 }, { width: 18 }, { width: 18 }];

    // Sheet 2: Daily Volume
    const daily = wb.addWorksheet('Daily Volume');
    const dHead = daily.addRow(['Tanggal', DAILY_CREATED_LABEL, DAILY_DONE_LONG_LABEL, 'Tiket Pending']);
    applyHeaderStyle(dHead);
    setupFreezePanes(daily, 1);

    (data.daily || []).forEach((d: any, idx: number) => {
      const row = daily.addRow([d.date, d.created, d.resolved, d.pending]);
      applyRowStyle(row, idx);
    });

    if (data.daily && data.daily.length > 0) {
      applyAutoFilter(daily, 'A', 1, 'D', 1 + data.daily.length);
      applyFullBorders(daily, 1, 1 + data.daily.length, 4);
    }
    autoFitColumns(daily, 16, 28);

    return (await wb.xlsx.writeBuffer()) as unknown as Buffer;
  }
}
