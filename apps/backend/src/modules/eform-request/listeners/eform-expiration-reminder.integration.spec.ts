import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { EFormCredential } from '../entities/eform-credential.entity';
import { EFormRequest, EFormStatus, EFormType } from '../entities/eform-request.entity';
import { EFormExpirationReminderCron } from './eform-expiration-reminder.cron';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;

/** The query itself on a real Postgres: a condition TypeORM cannot translate would stop the reminders of every e-form. */
integration('EFormExpirationReminderCron (Postgres)', () => {
    const schema = `eform_reminder_${randomUUID().replace(/-/g, '')}`;
    let ds: DataSource;
    let user: User;

    beforeAll(async () => {
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema, extra: { options: `-c search_path=${schema},public` },
            entities: [join(__dirname, '../../..', '**', '*.entity.ts').replace(/\\/g, '/')],
        });
        await ds.initialize();
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.synchronize();
        user = await ds.getRepository(User).save({ email: 'synthetic@example.test', fullName: 'Synthetic requester' });
    }, 60_000);

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.destroy();
    });

    const file = async (requesterName: string, status: EFormStatus, formData: Record<string, unknown>) => ds.getRepository(EFormRequest).save({
        formType: EFormType.VPN, requesterId: user.id, requesterName, requesterEmail: 'synthetic@example.test', requesterJobTitle: 'Staff', requesterDepartment: 'QC', status, formData, termsAccepted: true,
    } as never) as unknown as Promise<EFormRequest>;

    it('reminds about finished requests and about an access that outlived its request, each on its own end date', async () => {
        const kept = { accessKeptOnClosure: true, sampaiTanggal: '2027-12-31' };
        const finished = await file('finished', EFormStatus.CONFIRMED, { sampaiTanggal: '2027-06-08' });
        const outlived = await file('outlived', EFormStatus.CANCELLED, { ...kept, givenEndDate: '2027-06-08' });
        const byCredential = await file('by credential', EFormStatus.CANCELLED, { ...kept, givenEndDate: '2027-07-31' });
        await ds.getRepository(EFormCredential).save({
            eformRequestId: byCredential.id, encryptedUsername: 'x', iv: 'x', authTag: 'x', provisionedById: user.id, accessExpiresAt: new Date('2027-06-08T00:00:00+07:00'),
        } as never);
        await file('withdrawn, nothing given', EFormStatus.CANCELLED, { sampaiTanggal: '2027-06-08' });
        await file('still running', EFormStatus.PENDING_ICT, { sampaiTanggal: '2027-06-08' });

        const send = jest.fn(async (_notice: { referenceId: string }) => undefined);
        const cron = new EFormExpirationReminderCron(ds.getRepository(EFormRequest), { send } as never, ds);
        await expect(cron.scanAndNotify(new Date('2027-06-01T03:00:00Z'))).resolves.toBe(3);
        expect(send.mock.calls.map(([notice]) => notice.referenceId).sort()).toEqual([finished.id, outlived.id, byCredential.id].sort());
    });
});
