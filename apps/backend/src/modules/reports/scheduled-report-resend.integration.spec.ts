import { join } from 'path';
import { randomUUID } from 'crypto';
import Bull = require('bull');
import { Queue } from 'bull';
import { MailerService } from '@nestjs-modules/mailer';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/adapters/handlebars.adapter';
import { MailDispatchService } from '../../shared/mail/mail-dispatch.service';
import { MailTransportService } from '../../shared/mail/mail-transport.service';
import { EmailProcessor } from '../../shared/mail/email.processor';
import { LocalSmtp } from '../../shared/mail/testing/local-smtp';
import { DynamicScheduledReportsService } from './generators/dynamic-scheduled-reports.service';
import { ReportType, ScheduleType } from './entities/scheduled-report-config.entity';
import { UserRole } from '../users/enums/user-role.enum';

const maybeDescribe = process.env.TEST_REDIS_URL ? describe : describe.skip;

/** "Kirim sekarang" pressed again, over a real Bull queue, Redis and a local SMTP server. */
maybeDescribe('scheduled report sent again (integration)', () => {
    const smtp = new LocalSmtp();
    let queue: Queue;
    let dispatch: MailDispatchService;
    let service: DynamicScheduledReportsService;
    let history: Array<{ status: string; emailsSent: number; errorMessage: string | null; metadata: { pendingCount: number } }>;

    beforeAll(async () => {
        const port = await smtp.start();
        const mailer = new MailerService(
            {
                transport: { host: '127.0.0.1', port },
                template: { dir: join(__dirname, '..', '..', 'assets', 'templates'), adapter: new HandlebarsAdapter(), options: { strict: true } },
            },
            undefined as any,
            undefined as any,
        );
        const config = { enabled: true, host: '127.0.0.1', port, secure: false, authRequired: false, username: '', password: '', fromAddress: 'idesk@example.test' };
        const transport = new MailTransportService(mailer, { getConfig: async () => config } as any);
        queue = new Bull(`emails-resend-${randomUUID()}`, process.env.TEST_REDIS_URL!);
        const processor = new EmailProcessor(transport);
        queue.process('send-email', (job) => processor.handleSendEmail(job));
        dispatch = new MailDispatchService(transport, queue);
    });

    afterAll(async () => {
        await queue.obliterate({ force: true });
        await queue.close();
        await smtp.stop();
    });

    beforeEach(async () => {
        await queue.obliterate({ force: true });
        smtp.mails.length = 0;
        smtp.busy = false;
        history = [];
        const schedule = {
            id: randomUUID(), name: 'Ringkasan', reportType: ReportType.MONTHLY_SUMMARY, schedule: ScheduleType.DAILY,
            siteId: 'site-spj', recipientUserIds: ['ani'], targetTeam: null, targetAgentCategory: null, isActive: true,
        };
        const ani = { id: 'ani', email: 'ani@example.test', role: UserRole.AGENT, siteId: 'site-spj', isActive: true };
        const workbook = { workbook: { xlsx: { writeBuffer: async () => Buffer.from('PK laporan') } }, filename: 'laporan.xlsx' };
        service = new DynamicScheduledReportsService(
            { findOne: async () => schedule, save: async (x: any) => x } as any,
            { create: (x: any) => x, save: async (x: any) => history.push(x) } as any,
            {} as any,
            {} as any,
            { buildSummary: async () => workbook } as any,
            { scopeLabel: async () => 'SPJ' } as any,
            dispatch,
            { findByIds: async () => [ani] } as any,
            { catchUp: async () => undefined } as any,
        );
    });

    const jobs = () => queue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed', 'paused']);

    it('two clicks at once send one mail', async () => {
        await Promise.all([service.triggerNow('c'), service.triggerNow('c')]);
        expect(smtp.mails).toHaveLength(1);
        expect(history).toEqual([expect.objectContaining({ status: 'SUCCESS', emailsSent: 1 })]);
    }, 30_000);

    it('a click while the mail waits for its retry does not add a second one, and tries at once', async () => {
        smtp.busy = true;
        await service.triggerNow('c');
        await service.triggerNow('c');
        expect(await jobs()).toHaveLength(1);
        expect(history.map((h) => h.emailsSent)).toEqual([0, 0]);
        expect(history[1]).toMatchObject({ status: 'PARTIAL', errorMessage: expect.stringContaining('masih dalam proses'), metadata: { pendingCount: 1 } });

        smtp.busy = false;
        await service.triggerNow('c');
        expect(smtp.mails).toHaveLength(1);
        expect(history[2]).toMatchObject({ status: 'SUCCESS', emailsSent: 1 });
        expect(await queue.getDelayedCount()).toBe(0);
    }, 30_000);

    it('a click after the mail went out sends it again', async () => {
        await service.triggerNow('c');
        await service.triggerNow('c');
        expect(smtp.mails).toHaveLength(2);
    }, 30_000);

    it('a second run while the job is still waiting leaves one job; a failed one can be sent again', async () => {
        const mail = { to: 'ani@example.test', subject: 'Laporan', text: 'x', jobId: 'report-x' };
        await queue.pause();
        expect(await dispatch.deliver([mail], 500)).toEqual([{ delivered: false, pending: true }]);
        expect(await dispatch.deliver([mail], 500)).toEqual([{ delivered: false, pending: true }]);
        expect(await jobs()).toHaveLength(1);
        await queue.resume();
        expect(await dispatch.deliver([mail], 5000)).toEqual([{ delivered: true }]);
        expect(smtp.mails.length).toBeGreaterThanOrEqual(1);

        const rejected = { ...mail, to: 'reject@example.test', jobId: 'report-y' };
        for (let i = 0; i < 2; i++) {
            expect(await dispatch.deliver([rejected], 5000)).toEqual([expect.objectContaining({ delivered: false, pending: false })]);
        }
    }, 30_000);
});
