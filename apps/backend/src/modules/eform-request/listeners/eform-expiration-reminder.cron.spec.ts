import { EFormExpirationReminderCron } from './eform-expiration-reminder.cron';
import { EFormRequest, EFormStatus, EFormType } from '../entities';
import { UserRole } from '../../users/enums/user-role.enum';
import { DEFAULT_TIMEZONE, localDateKey } from '../../sla-config/business-hours.calc';

describe('EFormExpirationReminderCron', () => {
  let cron: EFormExpirationReminderCron;
  let mockEformRepo: any;
  let mockNotificationCenter: any;
  let mockDataSource: any;

  beforeEach(() => {
    mockEformRepo = {
      find: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
    };
    mockNotificationCenter = {
      send: jest.fn().mockResolvedValue({ id: 'notif-1' }),
      sendBulk: jest.fn().mockResolvedValue(undefined),
      findStaffAtSite: jest.fn().mockResolvedValue([{ id: 'ops-1' }]),
    };
    mockDataSource = { query: jest.fn().mockResolvedValue([{ job: 'eform-expiration-reminder' }]) };

    cron = new EFormExpirationReminderCron(
      mockEformRepo,
      mockNotificationCenter,
      mockDataSource,
    );
  });

  const formatDate = (date: Date): string => localDateKey(date, DEFAULT_TIMEZONE);

  it('returns 0 when no confirmed requests are found', async () => {
    mockEformRepo.find.mockResolvedValue([]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(0);
    expect(mockNotificationCenter.send).not.toHaveBeenCalled();
    expect(mockNotificationCenter.sendBulk).not.toHaveBeenCalled();
  });

  it('skips requests without sampaiTanggal (permanent access)', async () => {
    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-perm-1',
        formType: EFormType.WEBSITE,
        status: EFormStatus.CONFIRMED,
        requesterId: 'user-1',
        requesterName: 'Bagas Pratama',
        formData: {
          dariTanggal: '2026-01-01',
          sampaiTanggal: '',
        },
      },
    ]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(0);
    expect(mockNotificationCenter.send).not.toHaveBeenCalled();
  });

  it('also reminds about an access that stayed after its request was closed, on the date that was given', async () => {
    mockEformRepo.find.mockResolvedValue([{
      id: 'req-kept', formType: EFormType.WEBSITE, status: EFormStatus.CANCELLED, requesterId: 'user-1', requesterName: 'Bagas Pratama',
      formData: { accessKeptOnClosure: true, givenEndDate: '2027-06-08', sampaiTanggal: '2027-12-31' },
    }]);
    expect(await cron.scanAndNotify(new Date('2027-06-01T03:00:00Z'))).toBe(1);
    const { where } = mockEformRepo.find.mock.calls[0][0];
    expect(where[0]).toEqual({ status: EFormStatus.CONFIRMED });
    expect(where[1].status).toBe(EFormStatus.CANCELLED);
    expect(where[1].formData.getSql('e."formData"')).toBe(`e."formData" ->> 'accessKeptOnClosure' = 'true'`);
  });

  it('triggers H-7 reminder when expiration is exactly 7 days away', async () => {
    const now = new Date();
    const endH7 = new Date();
    endH7.setDate(now.getDate() + 7);

    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-vpn-7days',
        formType: EFormType.VPN,
        status: EFormStatus.CONFIRMED,
        requesterId: 'user-1',
        requesterName: 'Bagas Pratama',
        formData: {
          dariTanggal: '2026-01-01',
          sampaiTanggal: formatDate(endH7),
        },
      },
    ]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        title: expect.stringContaining('7 Hari'),
        referenceId: 'req-vpn-7days',
      }),
    );
    // H-7 is the requester's alone; ICT hears on the last day only.
    expect(mockNotificationCenter.sendBulk).not.toHaveBeenCalled();
  });

  it('triggers H-3 reminder when expiration is 3 days away', async () => {
    const now = new Date();
    const endH3 = new Date();
    endH3.setDate(now.getDate() + 3);

    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-fd-3days',
        formType: EFormType.FLASHDISK,
        status: EFormStatus.CONFIRMED,
        requesterId: 'user-2',
        requesterName: 'User Two',
        formData: {
          dariTanggal: '2026-01-01',
          sampaiTanggal: formatDate(endH3),
        },
      },
    ]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-2',
        title: expect.stringContaining('3 Hari'),
      }),
    );
  });

  it('triggers H-0 reminder when expiration is today', async () => {
    const now = new Date();

    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-net-today',
        formType: EFormType.NETWORK,
        status: EFormStatus.CONFIRMED,
        requesterId: 'user-3',
        requesterName: 'User Three',
        siteId: 'site-1',
        formData: {
          dariTanggal: '2026-01-01',
          sampaiTanggal: formatDate(now),
        },
      },
    ]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-3',
        title: expect.stringContaining('Hari Ini'),
      }),
    );
    // ICT at the request's site (plus cross-site), never every ICT user; the requester is not asked twice.
    expect(mockNotificationCenter.findStaffAtSite).toHaveBeenCalledWith([UserRole.AGENT_OPERATIONAL_SUPPORT], 'site-1', ['user-3']);
    expect(mockNotificationCenter.sendBulk).toHaveBeenCalledWith(['ops-1'], expect.objectContaining({ link: '/eform-access/req-net-today' }));
  });

  it('runs once per day across replicas', async () => {
    mockEformRepo.find.mockResolvedValue([]);
    mockDataSource.query.mockResolvedValueOnce([]); // another instance already claimed today

    await cron.runDaily();

    expect(mockEformRepo.find).not.toHaveBeenCalled();
  });

  it('uses eform_credentials.accessExpiresAt override when scanning confirmed expiries', async () => {
    const endH7 = new Date();
    endH7.setDate(endH7.getDate() + 7);
    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-cred-exp',
        formType: EFormType.VPN,
        status: EFormStatus.CONFIRMED,
        requesterId: 'user-9',
        requesterName: 'Siti',
        sourceTicketId: 'ticket-9',
        formData: { dariTanggal: '2026-01-01', sampaiTanggal: '' },
      },
    ]);
    mockDataSource.query.mockResolvedValueOnce([{ eformRequestId: 'req-cred-exp', accessExpiresAt: endH7 }]);

    const count = await cron.scanAndNotify();

    expect(count).toBe(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-9',
      link: '/tickets/ticket-9',
      ticketId: 'ticket-9',
    }));
  });

  it('sends 2-business-day reminder for awaiting signed upload without auto-closing', async () => {
    mockEformRepo.find.mockResolvedValue([
      {
        id: 'req-fresh',
        formType: EFormType.VPN,
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        approvalMode: 'PAPER_UPLOAD',
        requesterId: 'user-1',
        requesterName: 'Leony',
        sourceTicketId: 't-fresh',
        documentNumber: 'F/ICT/04/0199',
        createdAt: new Date('2026-12-03T02:00:00Z'), // 1 business day ago (< 2 days)
      },
      {
        id: 'req-stale',
        formType: EFormType.WEBSITE,
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        approvalMode: 'PAPER_UPLOAD',
        requesterId: 'user-2',
        requesterName: 'Andi',
        sourceTicketId: 't-stale',
        documentNumber: 'F/ICT/04/0150',
        createdAt: new Date('2026-12-01T01:00:00Z'), // >= 3 business days before Dec 4 afternoon
      },
    ]);
    mockDataSource.query.mockResolvedValueOnce([]); // no revision rows

    const sent = await cron.scanPendingSignedUploads(new Date('2026-12-04T08:00:00Z'));

    expect(sent).toBe(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledTimes(1);
    expect(mockNotificationCenter.send).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-2',
      ticketId: 't-stale',
      link: '/tickets/t-stale',
      title: expect.stringContaining('Upload Form ber-TTD'),
    }));
    expect(mockEformRepo.update).toHaveBeenCalledWith({ id: 'req-stale' }, { signedUploadReminderSentAt: expect.any(Date) });
  });

  it('does not send upload reminder once request leaves AWAITING_SIGNED_UPLOAD or has signedUploadReminderSentAt set', async () => {
    mockEformRepo.find.mockResolvedValue([]);
    const sent = await cron.scanPendingSignedUploads(new Date('2026-12-04T08:00:00Z'));
    expect(sent).toBe(0);
    expect(mockEformRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: EFormStatus.AWAITING_SIGNED_UPLOAD,
        approvalMode: 'PAPER_UPLOAD',
      }),
    }));
    expect(mockNotificationCenter.send).not.toHaveBeenCalled();
  });

  it('does not remind an administrative closure even if the submitted access date would expire today', async () => {
    const cancelled = {
      status: EFormStatus.CANCELLED, approvalMode: 'PAPER_UPLOAD', requesterId: 'user-1',
      formType: EFormType.VPN, formData: { sampaiTanggal: '2026-12-04', administrativeClosureReason: 'Bukti belum ada' },
    };
    mockEformRepo.find.mockImplementation(async ({ where }: { where: { status: EFormStatus } }) =>
      [cancelled].filter((row) => row.status === where.status));
    const now = new Date('2026-12-04T08:00:00Z');
    expect(await cron.scanAndNotify(now)).toBe(0);
    expect(await cron.scanPendingSignedUploads(now)).toBe(0);
    expect(mockNotificationCenter.send).not.toHaveBeenCalled();
  });

  describe('WIB (Asia/Jakarta) calendar-day comparison across 17:00 UTC boundary', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('matches H-7 for accessExpiresAt at 17:30Z (00:30 WIB next day) regardless of host TZ', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-05T17:30:00Z')); // 2026-12-06 00:30 WIB
      const endH7 = new Date('2026-12-12T17:30:00Z'); // 2026-12-13 00:30 WIB
      mockEformRepo.find.mockResolvedValue([
        {
          id: 'req-utc-wib-h7',
          formType: EFormType.VPN,
          status: EFormStatus.CONFIRMED,
          requesterId: 'user-wib',
          requesterName: 'Tari',
          sourceTicketId: 'tkt-wib',
          formData: { dariTanggal: '2026-12-01', sampaiTanggal: '' },
        },
      ]);
      mockDataSource.query.mockResolvedValueOnce([{ eformRequestId: 'req-utc-wib-h7', accessExpiresAt: endH7 }]);

      const count = await cron.scanAndNotify();

      expect(count).toBe(1);
      expect(mockNotificationCenter.send).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-wib',
        title: expect.stringContaining('7 Hari'),
      }));
    });

    it('treats 16:59:59Z as Dec 5 WIB and 17:00:00Z as Dec 6 WIB for H-0 and H-7 calendar dates', async () => {
      mockEformRepo.find.mockResolvedValue([
        {
          id: 'req-boundary-h0',
          formType: EFormType.NETWORK,
          status: EFormStatus.CONFIRMED,
          requesterId: 'user-b0',
          requesterName: 'Budi',
          siteId: 'site-1',
          formData: { dariTanggal: '2026-12-01', sampaiTanggal: '2026-12-06' },
        },
        {
          id: 'req-boundary-h7',
          formType: EFormType.VPN,
          status: EFormStatus.CONFIRMED,
          requesterId: 'user-b7',
          requesterName: 'Sari',
          formData: { dariTanggal: '2026-12-01', sampaiTanggal: '2026-12-13' },
        },
      ]);

      jest.useFakeTimers().setSystemTime(new Date('2026-12-05T16:59:59Z')); // 2026-12-05 23:59:59 WIB
      expect(await cron.scanAndNotify()).toBe(0);
      expect(mockNotificationCenter.send).not.toHaveBeenCalled();

      jest.setSystemTime(new Date('2026-12-05T17:00:00Z')); // 2026-12-06 00:00:00 WIB
      const rolledCount = await cron.scanAndNotify();
      expect(rolledCount).toBe(2);
      expect(mockNotificationCenter.send).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-b0',
        title: expect.stringContaining('Hari Ini'),
      }));
      expect(mockNotificationCenter.send).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-b7',
        title: expect.stringContaining('7 Hari'),
      }));
    });
  });
});
