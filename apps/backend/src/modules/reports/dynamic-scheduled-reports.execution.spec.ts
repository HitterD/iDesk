// apps/backend/src/modules/reports/dynamic-scheduled-reports.execution.spec.ts
import { SchedulerRegistry } from '@nestjs/schedule';
import { Repository } from 'typeorm';
import { DynamicScheduledReportsService, computeReportDateRange, DELIVERY_WAIT_MS } from './generators/dynamic-scheduled-reports.service';
import { MailDispatchService } from '../../shared/mail/mail-dispatch.service';
import {
  ScheduledReportConfig,
  ReportType,
  ScheduleType,
  TargetAgentCategory,
} from './entities/scheduled-report-config.entity';
import { ScheduledReportExecution, ExecutionStatus } from './entities/scheduled-report-execution.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { HandlingTeam } from '../ticketing/entities/ticket.entity';
import { ReportWorkbookService } from './excel/report-workbook.service';
import { TicketVolumeReport } from './generators/ticket-volume.report';
import { ReportsService } from './reports.service';

const SITE_SPJ = 'site-spj';

function makeConfig(overrides: Partial<ScheduledReportConfig> = {}): ScheduledReportConfig {
  return {
    id: 'cfg-1',
    name: 'Daily Volume SPJ',
    reportType: ReportType.TICKET_VOLUME,
    schedule: ScheduleType.DAILY,
    sendTime: '08:00',
    siteId: SITE_SPJ,
    recipientUserIds: ['u1', 'u2'],
    targetAgentCategory: null,
    targetTeam: null,
    isActive: true,
    createdById: 'admin-1',
    lastRunAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  } as ScheduledReportConfig;
}

function makeUser(id: string, overrides: Partial<User> = {}): User {
  return {
    id,
    email: `${id}@example.com`,
    fullName: `User ${id}`,
    role: UserRole.AGENT,
    siteId: SITE_SPJ,
    isActive: true,
    ...overrides,
  } as User;
}

describe('DynamicScheduledReportsService execution', () => {
  let service: DynamicScheduledReportsService;

  let configRepo: jest.Mocked<Repository<ScheduledReportConfig>>;
  let executionRepo: jest.Mocked<Repository<ScheduledReportExecution>>;
  let schedulerRegistry: jest.Mocked<SchedulerRegistry>;
  let ticketVolumeReport: jest.Mocked<TicketVolumeReport>;
  let workbookService: jest.Mocked<ReportWorkbookService>;
  let reportsService: jest.Mocked<ReportsService>;
  let mailDispatch: jest.Mocked<MailDispatchService>;
  let userRepo: jest.Mocked<Repository<User>>;

  beforeEach(() => {
    configRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(async (x: any) => x),
      create: jest.fn((x: any) => x),
    } as any;

    executionRepo = {
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => x),
      find: jest.fn(),
    } as any;

    schedulerRegistry = {
      addCronJob: jest.fn(),
      deleteCronJob: jest.fn(),
      doesExist: jest.fn().mockReturnValue(false),
      getCronJob: jest.fn(),
      getCronJobs: jest.fn().mockReturnValue(new Map()),
    } as any;

    ticketVolumeReport = {
      generate: jest.fn().mockResolvedValue({
        data: {
          daily: [],
          summary: { totalCreated: 0, totalResolved: 0, totalPending: 0, totalCancelled: 0, totalEligible: 0, resolutionRate: null, avgPerDay: 0, peakDay: '', peakCount: 0 },
        },
      }),
    } as any;

    const workbook = (filename: string) => ({ workbook: { xlsx: { writeBuffer: async () => Buffer.from(filename) } }, filename, periodLabel: 'x', scopeLabel: 'y' });
    workbookService = {
      buildSummary: jest.fn().mockResolvedValue(workbook('period-report-x.xlsx')),
      buildAgents: jest.fn().mockResolvedValue(workbook('kinerja-teknisi_x.xlsx')),
    } as any;

    reportsService = { scopeLabel: jest.fn().mockResolvedValue('Sepanjang (SPJ) — Semua tim') } as any;

    mailDispatch = {
      deliver: jest.fn(async (messages: unknown[]) => messages.map(() => ({ delivered: true }))),
    } as any;

    userRepo = {
      findByIds: jest.fn(),
      find: jest.fn(),
    } as any;

    service = new DynamicScheduledReportsService(
      configRepo as any,
      executionRepo as any,
      schedulerRegistry as any,
      ticketVolumeReport as any,
      workbookService as any,
      reportsService as any,
      mailDispatch as any,
      userRepo as any,
      { catchUp: jest.fn() } as any,
    );
  });

  /** Every message handed to dispatch, in recipient order. */
  const mailed = () => mailDispatch.deliver.mock.calls.flatMap(([messages]) => messages);
  const mailedTo = () => mailed().map((m) => m.to);

  it('calls generators with siteId and sends to valid same-site agent recipients', async () => {
    const cfg = makeConfig({
      reportType: ReportType.TICKET_VOLUME,
      recipientUserIds: ['u1', 'u2'],
    });

    configRepo.findOne.mockResolvedValue(cfg);

    const u1 = makeUser('u1', { role: UserRole.AGENT, siteId: SITE_SPJ, email: 'u1@ex.com' });
    const u2 = makeUser('u2', { role: UserRole.AGENT, siteId: SITE_SPJ, email: 'u2@ex.com' });
    userRepo.findByIds.mockResolvedValue([u1, u2]);

    await service.runReport('cfg-1');

    // Generator called with site filter
    expect(ticketVolumeReport.generate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ siteId: SITE_SPJ }),
    );

    // Mail sent to both
    expect(mailedTo()).toEqual(['u1@ex.com', 'u2@ex.com']);

    // Execution logged as SUCCESS
    expect(executionRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.SUCCESS,
        recipientsCount: 2,
        emailsSent: 2,
      }),
    );
  });

  it('filters out cross-site recipients (only same site allowed)', async () => {
    const cfg = makeConfig({ recipientUserIds: ['u1', 'u3'] });
    configRepo.findOne.mockResolvedValue(cfg);

    const u1 = makeUser('u1', { role: UserRole.AGENT, siteId: SITE_SPJ, email: 'u1@ex.com' });
    const u3 = makeUser('u3', { role: UserRole.AGENT, siteId: 'site-smg', email: 'u3@ex.com' }); // different site
    userRepo.findByIds.mockResolvedValue([u1, u3]);

    await service.runReport('cfg-1');

    // Only u1 should receive
    expect(mailedTo()).toEqual(['u1@ex.com']);

    // recipientsCount reflects the raw list size; emailsSent reflects actual sends
    expect(executionRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientsCount: 2,
        emailsSent: 1,
      }),
    );
  });

  it('separates REGULAR vs ORACLE for AGENT_PERFORMANCE configs', async () => {
    const cfg = makeConfig({
      reportType: ReportType.AGENT_PERFORMANCE,
      targetAgentCategory: TargetAgentCategory.REGULAR,
      recipientUserIds: ['u-reg', 'u-oracle'],
    });
    configRepo.findOne.mockResolvedValue(cfg);

    const reg = makeUser('u-reg', { role: UserRole.AGENT, siteId: SITE_SPJ, email: 'reg@ex.com' });
    const oracle = makeUser('u-oracle', { role: UserRole.AGENT_ORACLE, siteId: SITE_SPJ, email: 'oracle@ex.com' });
    userRepo.findByIds.mockResolvedValue([reg, oracle]);

    await service.runReport('cfg-1');

    // Workbook built with the REGULAR category's team
    expect(workbookService.buildAgents).toHaveBeenCalledWith(
      expect.any(String), expect.any(String),
      expect.objectContaining({ siteId: SITE_SPJ, team: 'OPS_SUPPORT' }),
    );

    // Only regular should receive
    expect(mailedTo()).toEqual(['reg@ex.com']);
  });

  it('scopes every report to targetTeam and sends to that team only (dev agents from any site)', async () => {
    const cfg = makeConfig({
      reportType: ReportType.TICKET_VOLUME,
      targetTeam: HandlingTeam.WEB_DEV,
      recipientUserIds: ['u-reg', 'u-web', 'u-mobile'],
    });
    configRepo.findOne.mockResolvedValue(cfg);

    const reg = makeUser('u-reg', { role: UserRole.AGENT, siteId: SITE_SPJ, email: 'reg@ex.com' });
    const web = makeUser('u-web', { role: UserRole.AGENT_WEB_DEV, siteId: 'other-site', email: 'web@ex.com' });
    const mobile = makeUser('u-mobile', { role: UserRole.AGENT_MOBILE_DEV, siteId: SITE_SPJ, email: 'mobile@ex.com' });
    userRepo.findByIds.mockResolvedValue([reg, web, mobile]);

    await service.runReport('cfg-1');

    expect(ticketVolumeReport.generate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ siteId: SITE_SPJ, team: 'WEB_DEV' }),
    );
    expect(mailedTo()).toEqual(['web@ex.com']);
  });

  it.each([
    [ReportType.AGENT_PERFORMANCE, 'buildAgents', 'kinerja-teknisi_x.xlsx'],
    [ReportType.MONTHLY_SUMMARY, 'buildSummary', 'period-report-x.xlsx'],
  ] as const)('attaches the download workbook of yesterday (WIB) for %s', async (reportType, method, filename) => {
    // 06:00 WIB on Thu 8 Oct 2026 is still 7 Oct in UTC.
    jest.useFakeTimers().setSystemTime(new Date('2026-10-07T23:00:00.000Z'));
    configRepo.findOne.mockResolvedValue(makeConfig({ reportType, recipientUserIds: ['u1'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('u1')]);

    await service.runReport('cfg-1');
    jest.useRealTimers();

    expect(workbookService[method]).toHaveBeenCalledWith('2026-10-07', '2026-10-07', { siteId: SITE_SPJ, team: undefined });
    expect(mailed()).toEqual([expect.objectContaining({
      attachments: [{ filename, content: Buffer.from(filename) }],
    })]);
  });

  it('builds one file for all recipients, whatever their team', async () => {
    configRepo.findOne.mockResolvedValue(makeConfig({ reportType: ReportType.MONTHLY_SUMMARY, recipientUserIds: ['a', 'b'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('a'), makeUser('b', { role: UserRole.AGENT_ORACLE })]);

    await service.runReport('cfg-1');

    expect(workbookService.buildSummary).toHaveBeenCalledTimes(1);
    expect(mailed()).toHaveLength(2);
  });

  it.each([
    [ScheduleType.DAILY, 'Harian'],
    [ScheduleType.WEEKLY, 'Mingguan'],
    [ScheduleType.MONTHLY, 'Bulanan'],
  ])('names the %s Ringkasan mail %s in its subject', async (schedule, cadence) => {
    configRepo.findOne.mockResolvedValue(makeConfig({ reportType: ReportType.MONTHLY_SUMMARY, schedule, recipientUserIds: ['u1'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('u1')]);

    await service.runReport('cfg-1');

    expect(mailed()).toEqual([expect.objectContaining({
      subject: expect.stringMatching(new RegExp(`^Laporan Ringkasan ${cadence} Semua Tim - `)),
    })]);
  });

  it('counts only delivered mail, and says why the others are not', async () => {
    configRepo.findOne.mockResolvedValue(makeConfig({ recipientUserIds: ['a', 'b', 'c'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('a'), makeUser('b'), makeUser('c')]);
    mailDispatch.deliver.mockResolvedValueOnce([
      { delivered: true },
      { delivered: false, pending: true, error: 'connect ECONNREFUSED' },
      { delivered: false, error: '550 User unknown' },
    ]);

    await service.runReport('cfg-1');

    const [[execution]] = executionRepo.save.mock.calls as any;
    expect(execution).toMatchObject({ status: ExecutionStatus.PARTIAL, recipientsCount: 3, emailsSent: 1, metadata: { pendingCount: 1 } });
    expect(JSON.parse(execution.errorMessage).skipped).toEqual([
      { userId: 'b', reason: 'queued: masih dalam proses, belum terkirim (percobaan pertama gagal: connect ECONNREFUSED)' },
      { userId: 'c', reason: 'send_failed: 550 User unknown' },
    ]);
  });

  it.each([
    ['is FAILED when every mail failed', { delivered: false, error: '550' }, ExecutionStatus.FAILED, 0],
    ['is not FAILED while the mail is still on its way', { delivered: false, pending: true }, ExecutionStatus.PARTIAL, 1],
  ])('a run with nothing sent %s', async (_, delivery, status, pendingCount) => {
    configRepo.findOne.mockResolvedValue(makeConfig({ recipientUserIds: ['a'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('a')]);
    mailDispatch.deliver.mockResolvedValueOnce([delivery]);

    await service.runReport('cfg-1');

    expect(executionRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ status, emailsSent: 0, metadata: expect.objectContaining({ pendingCount }) }),
    );
  });

  it('always logs an execution even on failure', async () => {
    const cfg = makeConfig();
    configRepo.findOne.mockResolvedValue(cfg);

    // Force generator failure
    (ticketVolumeReport.generate as jest.Mock).mockRejectedValueOnce(new Error('boom'));

    userRepo.findByIds.mockResolvedValue([]);

    await service.runReport('cfg-1');

    expect(executionRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.FAILED,
        errorMessage: 'boom',
      }),
    );
  });

  it('answers "Kirim sekarang" within its wait while the report is still being built, and runs it once', async () => {
    jest.useFakeTimers();
    let finish!: () => void;
    configRepo.findOne.mockResolvedValue(makeConfig({ reportType: ReportType.MONTHLY_SUMMARY, recipientUserIds: ['u1'] }));
    userRepo.findByIds.mockResolvedValue([makeUser('u1')]);
    workbookService.buildSummary.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ workbook: { xlsx: { writeBuffer: async () => Buffer.from('x') } }, filename: 'x.xlsx' } as any);
    }));

    const first = service.triggerNow('cfg-1');
    await jest.advanceTimersByTimeAsync(DELIVERY_WAIT_MS);
    await first;
    const again = service.triggerNow('cfg-1');
    finish();
    await jest.advanceTimersByTimeAsync(0);
    await again;
    jest.useRealTimers();

    expect(workbookService.buildSummary).toHaveBeenCalledTimes(1);
    expect(mailed()).toHaveLength(1);
    expect(executionRepo.save).toHaveBeenCalledTimes(1);
  });

  it('unregisters job and skips when config is inactive', async () => {
    const cfg = makeConfig({ isActive: false });
    configRepo.findOne.mockResolvedValue(cfg);

    const unregisterSpy = jest.spyOn(service as any, 'unregisterJob');

    await service.runReport('cfg-1');

    expect(unregisterSpy).toHaveBeenCalledWith('cfg-1');
    expect(ticketVolumeReport.generate).not.toHaveBeenCalled();
    expect(executionRepo.save).not.toHaveBeenCalled();
  });
});

describe('computeReportDateRange (WIB)', () => {
    // 06:00 WIB on Thu Oct 8 2026 = 23:00 UTC Oct 7: "yesterday" must still be Oct 7 WIB.
    const NOW = new Date('2026-10-07T23:00:00.000Z');

    it('DAILY covers the whole previous WIB day', () => {
        const { startDate, endDate } = computeReportDateRange(ScheduleType.DAILY, NOW);
        expect(startDate.toISOString()).toBe('2026-10-06T17:00:00.000Z');
        expect(endDate.toISOString()).toBe('2026-10-07T16:59:59.999Z');
    });

    it('WEEKLY covers the 7 WIB days before today', () => {
        const { startDate, endDate } = computeReportDateRange(ScheduleType.WEEKLY, NOW);
        expect(startDate.toISOString()).toBe('2026-09-30T17:00:00.000Z');
        expect(endDate.toISOString()).toBe('2026-10-07T16:59:59.999Z');
    });

    it('MONTHLY covers the previous WIB calendar month', () => {
        const { startDate, endDate } = computeReportDateRange(ScheduleType.MONTHLY, NOW);
        expect(startDate.toISOString()).toBe('2026-08-31T17:00:00.000Z');
        expect(endDate.toISOString()).toBe('2026-09-30T16:59:59.999Z');
    });
});
