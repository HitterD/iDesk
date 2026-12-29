import { join } from 'path';
import { randomUUID } from 'crypto';
import Bull = require('bull');
import { Queue } from 'bull';
import { DataSource, Repository } from 'typeorm';
import { MailerService } from '@nestjs-modules/mailer';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/adapters/handlebars.adapter';
import { MailDispatchService } from '../../shared/mail/mail-dispatch.service';
import { MailTransportService } from '../../shared/mail/mail-transport.service';
import { EmailProcessor } from '../../shared/mail/email.processor';
import { LocalSmtp } from '../../shared/mail/testing/local-smtp';
import { Site } from '../sites/entities/site.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { DynamicScheduledReportsService } from './generators/dynamic-scheduled-reports.service';
import { ReportType, ScheduledReportConfig, ScheduleType } from './entities/scheduled-report-config.entity';
import { ExecutionStatus, ScheduledReportExecution } from './entities/scheduled-report-execution.entity';
import { ScheduledRunSettlementService } from './services/scheduled-run-settlement.service';

const maybeDescribe = process.env.TEST_REDIS_URL && process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** A "Dalam proses" history row once the queue is done: real Bull, Redis, Postgres and a local SMTP server. */
maybeDescribe('scheduled report history after a late delivery (integration)', () => {
    const schema = `report_settle_${randomUUID().replace(/-/g, '')}`;
    const smtp = new LocalSmtp();
    let ds: DataSource;
    let executions: Repository<ScheduledReportExecution>;
    let config: ScheduledReportConfig;
    let transport: MailTransportService;
    let queue: Queue;
    let service: DynamicScheduledReportsService;
    let users: Array<{ id: string; email: string; role: UserRole; siteId: string; isActive: boolean }>;

    beforeAll(async () => {
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema, extra: { options: `-c search_path=${schema},public` },
            entities: [join(__dirname, '../..', '**', '*.entity.ts').replace(/\\/g, '/')],
        });
        await ds.initialize();
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.synchronize();
        const site = await ds.getRepository(Site).save({ code: 'TEST', name: 'Synthetic site' });
        config = await ds.getRepository(ScheduledReportConfig).save({
            name: 'Ringkasan', reportType: ReportType.MONTHLY_SUMMARY, schedule: ScheduleType.DAILY, sendTime: '08:00',
            siteId: site.id, recipientUserIds: ['ani'], isActive: true,
        });
        executions = ds.getRepository(ScheduledReportExecution);

        const port = await smtp.start();
        const mailer = new MailerService(
            {
                transport: { host: '127.0.0.1', port },
                template: { dir: join(__dirname, '..', '..', 'assets', 'templates'), adapter: new HandlebarsAdapter(), options: { strict: true } },
            },
            undefined as any,
            undefined as any,
        );
        const mail = { enabled: true, host: '127.0.0.1', port, secure: false, authRequired: false, username: '', password: '', fromAddress: 'idesk@example.test' };
        transport = new MailTransportService(mailer, { getConfig: async () => mail } as any);
    }, 60_000);

    afterAll(async () => {
        await smtp.stop();
        if (!ds?.isInitialized) return;
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.destroy();
    });

    beforeEach(async () => {
        await executions.clear();
        smtp.mails.length = 0;
        smtp.busy = false;
        smtp.rejecting = false;
        users = [{ id: 'ani', email: 'ani@example.test', role: UserRole.AGENT, siteId: config.siteId, isActive: true }];
        queue = new Bull(`emails-settle-${randomUUID()}`, process.env.TEST_REDIS_URL!);
        const processor = new EmailProcessor(transport);
        queue.process('send-email', (job) => processor.handleSendEmail(job));
        // Until then dispatch would bypass the queue.
        await queue.client.ping();
        const dispatch = new MailDispatchService(transport, queue);
        const workbook = { workbook: { xlsx: { writeBuffer: async () => Buffer.from('PK laporan') } }, filename: 'laporan.xlsx' };
        service = new DynamicScheduledReportsService(
            ds.getRepository(ScheduledReportConfig),
            executions,
            {} as any,
            {} as any,
            { buildSummary: async () => workbook } as any,
            { scopeLabel: async () => 'TEST' } as any,
            dispatch,
            { findByIds: async () => users } as any,
            new ScheduledRunSettlementService(executions, dispatch),
        );
    });

    afterEach(async () => {
        await queue.obliterate({ force: true });
        await queue.close();
    });

    const rows = () => executions.find({ order: { executedAt: 'ASC' } });
    const until = async (done: () => Promise<boolean>) => {
        const deadline = Date.now() + 10_000;
        while (!(await done())) {
            if (Date.now() > deadline) throw new Error('timed out');
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    };
    /** The backoff of every waiting job runs out now. */
    const retryNow = async () => Promise.all((await queue.getDelayed()).map((job) => job.promote()));
    const settled = () => until(async () => (await rows()).every((row) => row.metadata!.pendingCount === 0));

    it('turns the rows of both clicks into Berhasil when the retry delivers', async () => {
        smtp.busy = true;
        await service.triggerNow(config.id);
        await service.triggerNow(config.id);
        expect((await rows()).map((row) => [row.status, row.emailsSent, row.metadata!.pendingCount])).toEqual([['PARTIAL', 0, 1], ['PARTIAL', 0, 1]]);

        smtp.busy = false;
        await retryNow();
        await settled();

        expect(smtp.mails).toHaveLength(1);
        for (const row of await rows()) {
            expect(row).toMatchObject({ status: ExecutionStatus.SUCCESS, emailsSent: 1, errorMessage: null });
            expect(row.metadata).toMatchObject({ pendingCount: 0, pendingJobs: {}, reportType: ReportType.MONTHLY_SUMMARY });
        }
    }, 30_000);

    it('turns the row into Gagal, with the reason, when the queue gives up', async () => {
        smtp.busy = true;
        await service.triggerNow(config.id);
        smtp.busy = false;
        smtp.rejecting = true;
        await retryNow();
        await settled();

        const [row] = await rows();
        expect(row).toMatchObject({ status: ExecutionStatus.FAILED, emailsSent: 0 });
        expect(JSON.parse(row.errorMessage!).skipped).toEqual([{ userId: 'ani', reason: expect.stringMatching(/^send_failed: .*550/) }]);
    }, 30_000);

    it('counts every recipient when their retries finish together', async () => {
        users = ['ani', 'budi', 'cici'].map((id) => ({ ...users[0], id, email: `${id}@example.test` }));
        smtp.busy = true;
        await service.triggerNow(config.id);
        smtp.busy = false;
        await retryNow();
        await settled();

        expect(await rows()).toEqual([expect.objectContaining({ status: ExecutionStatus.SUCCESS, emailsSent: 3, errorMessage: null })]);
    }, 30_000);

    it('catches a mail that left before its row was saved', async () => {
        const save = executions.save.bind(executions);
        const spy = jest.spyOn(executions, 'save').mockImplementationOnce((async (row: ScheduledReportExecution) => {
            smtp.busy = false;
            await retryNow();
            await until(async () => (await queue.getCompletedCount()) === 1);
            return save(row);
        }) as any);
        smtp.busy = true;
        await service.triggerNow(config.id);
        spy.mockRestore();

        expect(await rows()).toEqual([expect.objectContaining({ status: ExecutionStatus.SUCCESS, emailsSent: 1 })]);
    }, 30_000);
});
