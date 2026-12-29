import { join } from 'path';
import { randomUUID } from 'crypto';
import Bull = require('bull');
import { Job, Queue } from 'bull';
import * as ExcelJS from 'exceljs';
import { Test } from '@nestjs/testing';
import { BullModule, getQueueToken } from '@nestjs/bull';
import { MailerService } from '@nestjs-modules/mailer';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/adapters/handlebars.adapter';
import { EMAIL_JOB_OPTIONS, MailDispatchService } from './mail-dispatch.service';
import { MailTransportService } from './mail-transport.service';
import { EmailProcessor, MAX_FAILED_WITH_ATTACHMENTS } from './email.processor';
import { LocalSmtp, mimeParts } from './testing/local-smtp';

const maybeDescribe = process.env.TEST_REDIS_URL ? describe : describe.skip;

/**
 * The real path of a queued mail: dispatch -> Bull job in a real Redis (JSON) -> processor ->
 * mailer with the app's template adapter -> SMTP on 127.0.0.1. A mocked queue cannot check this.
 */
maybeDescribe('queued mail (integration, real Redis, local SMTP)', () => {
    const smtp = new LocalSmtp();
    let queue: Queue;
    let dispatch: MailDispatchService;
    let processor: EmailProcessor;

    beforeAll(async () => {
        const port = await smtp.start();
        // Same template options as AppModule.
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
        queue = new Bull(`emails-test-${randomUUID()}`, process.env.TEST_REDIS_URL!);
        processor = new EmailProcessor(transport);
        queue.process('send-email', (job) => processor.handleSendEmail(job));
        dispatch = new MailDispatchService(transport, queue);
    });

    afterAll(async () => {
        await queue.obliterate({ force: true });
        await queue.close();
        await smtp.stop();
    });

    beforeEach(() => {
        smtp.mails.length = 0;
    });

    /** The newest job once its first attempt is over. */
    const firstAttempt = async (): Promise<{ state: string; job: Job }> => {
        const deadline = Date.now() + 10_000;
        for (;;) {
            const [job] = await queue.getJobs(['waiting', 'active', 'delayed', 'completed', 'failed']).then((jobs) => jobs.sort((a, b) => Number(b.id) - Number(a.id)));
            const state = job && (await job.getState());
            if (state === 'completed' || state === 'failed' || state === 'delayed') return { state, job: (await queue.getJob(job.id))! };
            if (Date.now() > deadline) throw new Error(`job stuck in ${state}`);
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    };

    const reportWorkbook = async (): Promise<Buffer> => {
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Ringkasan');
        for (let i = 0; i < 2000; i++) sheet.addRow([`DES-${i}`, 'Printer di lantai 2 — tidak bisa mencetak', i * 1.5]);
        return (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
    };

    const attachmentOf = (raw: string) => mimeParts(raw).find((part) => /content-disposition:\s*attachment/i.test(part.headers))!.content;

    const expectSameWorkbook = async (received: Buffer, original: Buffer) => {
        expect(received.length).toBe(original.length);
        expect(received.equals(original)).toBe(true);
        const opened = new ExcelJS.Workbook();
        await opened.xlsx.load(received as any);
        expect(opened.getWorksheet('Ringkasan')!.rowCount).toBe(2000);
    };

    it('delivers a text mail with an Excel file (the scheduled report) byte for byte', async () => {
        const buffer = await reportWorkbook();
        await dispatch.send({ to: 'ani@example.test', subject: 'Laporan', text: 'Terlampir laporan ringkasan.', attachments: [{ filename: 'laporan.xlsx', content: buffer }] });
        const { state, job } = await firstAttempt();
        expect([state, job.failedReason]).toEqual(['completed', undefined]);
        await expectSameWorkbook(attachmentOf(smtp.mails[0].raw), buffer);
        expect(mimeParts(smtp.mails[0].raw).map((part) => part.content.toString()).join()).toContain('Terlampir laporan ringkasan.');
        // The finished job no longer holds the file.
        expect(job.data.attachments).toBeUndefined();
    });

    it('delivers a text mail without attachment, on the queue and directly', async () => {
        const mail = { to: 'ani@example.test', subject: 'Teks', text: 'Baris 1 <b>\nBaris 2' };
        await dispatch.send(mail);
        expect((await firstAttempt()).state).toBe('completed');
        expect((await dispatch.sendNow(mail)).success).toBe(true);
        for (const { raw } of smtp.mails) {
            expect(mimeParts(raw).map((part) => part.content.toString()).join()).toContain('Baris 1 &lt;b&gt;');
        }
        expect(smtp.mails).toHaveLength(2);
    });

    it('reports per message what really went out', async () => {
        const [ok, rejected] = await dispatch.deliver(
            ['ani@example.test', 'reject@example.test'].map((to) => ({ to, subject: 'Laporan', text: 'x', attachments: [{ filename: 'a.bin', content: Buffer.from([0, 1, 255]) }] })),
            10_000,
        );
        expect(ok).toEqual({ delivered: true });
        expect(rejected).toMatchObject({ delivered: false, pending: false, error: expect.stringContaining('550') });
        expect([...attachmentOf(smtp.mails[0].raw)]).toEqual([0, 1, 255]);
    });

    it.each([
        ['a retry that was waiting', 0],
        ['a failed job someone retries', 1],
    ])('never sends a job queued before the fix: %s', async (_, asFailed) => {
        // Exactly what the old dispatch stored: the options with the Buffer, JSON-serialised by Bull.
        const old = await queue.add('send-email', { to: 'ani@example.test', subject: 'Lama', text: 'x', attachments: [{ filename: 'lama.xlsx', content: Buffer.from('PK lama') }] }, { ...EMAIL_JOB_OPTIONS, backoff: { type: 'exponential', delay: 100 } });
        expect((await firstAttempt()).state).toBe('failed');
        if (asFailed) {
            await (await queue.getJob(old.id))!.retry();
            expect((await firstAttempt()).state).toBe('failed');
        }
        const job = (await queue.getJob(old.id))!;
        expect(job.failedReason).toContain('queued before attachments were stored as base64');
        expect(await queue.getDelayedCount()).toBe(0);
        expect(smtp.mails).toHaveLength(0);
    });

    it('keeps only the newest failed jobs that still carry a file', async () => {
        await queue.clean(0, 'failed');
        const rejected = { to: 'reject@example.test', subject: 'Laporan', text: 'x' };
        const withFile = { ...rejected, attachments: [{ filename: 'a.bin', content: Buffer.from('a') }] };
        const failed = async (count: number) => {
            const deadline = Date.now() + 20_000;
            while ((await queue.getFailedCount()) < count) {
                if (Date.now() > deadline) throw new Error('jobs did not fail');
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
        };

        await dispatch.send(rejected);
        await failed(1);
        for (let i = 0; i < MAX_FAILED_WITH_ATTACHMENTS + 3; i++) await dispatch.send({ ...withFile, subject: `Laporan ${i}` });
        await failed(MAX_FAILED_WITH_ATTACHMENTS + 4);
        const [newest] = await queue.getFailed(0, 0);

        await processor.onFailed(newest, new Error('550'));

        const left = await queue.getFailed(0, -1);
        const subjects = left.filter((job) => job.data.attachments).map((job) => job.data.subject);
        expect(subjects).toHaveLength(MAX_FAILED_WITH_ATTACHMENTS);
        expect(subjects).not.toContain('Laporan 0');
        expect(subjects).toContain(`Laporan ${MAX_FAILED_WITH_ATTACHMENTS + 2}`);
        // A mail without a file is not touched.
        expect(left).toHaveLength(MAX_FAILED_WITH_ATTACHMENTS + 1);
    }, 60_000);

    it('keeps the bytes of a Buffer attached to a template mail', async () => {
        const buffer = await reportWorkbook();
        await dispatch.send({ to: 'ani@example.test', subject: 'Laporan', template: 'notification', context: { title: 'a', message: 'b', link: 'c', year: 2026, recipientName: 'd' }, attachments: [{ filename: 'laporan.xlsx', content: buffer }] });
        const { state, job } = await firstAttempt();
        expect([state, job.failedReason]).toEqual(['completed', undefined]);
        await expectSameWorkbook(attachmentOf(smtp.mails[0].raw), buffer);
    });

    it('tells that a tracked job is done with the app\'s own Bull wiring (@Processor and @InjectQueue)', async () => {
        const app = await (await Test.createTestingModule({
            imports: [
                BullModule.forRoot({ redis: process.env.TEST_REDIS_URL!, prefix: `wiring-${randomUUID()}` }),
                BullModule.registerQueue({ name: 'emails' }),
            ],
            providers: [EmailProcessor, MailDispatchService, { provide: MailTransportService, useValue: { send: async () => ({ success: true }) } }],
        }).compile()).init();
        try {
            const settled = jest.fn();
            const wired = app.get(MailDispatchService);
            wired.onSettled(settled);
            await app.get<Queue>(getQueueToken('emails')).client.ping();
            await wired.deliver([{ to: 'ani@example.test', subject: 'Laporan', text: 'x', jobId: 'report-wiring' }], 5000);
            expect(settled).toHaveBeenCalledWith('report-wiring', { delivered: true });
        } finally {
            await app.get<Queue>(getQueueToken('emails')).obliterate({ force: true });
            await app.close();
        }
    });

    it('delivers a template mail with a calendar file (Zoom) and one without any attachment', async () => {
        const context = { title: 'a', message: 'b', link: 'c', year: 2026, recipientName: 'd' };
        const ics = 'BEGIN:VCALENDAR\r\nSUMMARY:Rapat — bulanan\r\nEND:VCALENDAR';
        await dispatch.send({ to: 'ani@example.test', subject: 'Undangan', template: 'notification', context, attachments: [{ filename: 'rapat.ics', content: ics }] });
        expect((await firstAttempt()).state).toBe('completed');
        expect(attachmentOf(smtp.mails[0].raw).toString('utf8')).toBe(ics);

        await dispatch.send({ to: 'budi@example.test', subject: 'Tanpa lampiran', template: 'notification', context });
        expect((await firstAttempt()).state).toBe('completed');
        expect(smtp.mails[1].to).toEqual(['budi@example.test']);
    });
});
