import { EFormExpirationReminderCron } from './eform-expiration-reminder.cron';
import { EFormRequest, EFormStatus, EFormType } from '../entities';
import { UserRole } from '../../users/enums/user-role.enum';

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

  const formatDate = (date: Date): string => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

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
});
