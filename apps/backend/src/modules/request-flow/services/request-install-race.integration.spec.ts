import { randomUUID } from 'crypto';
import { join } from 'path';
import { DataSource, EntityManager } from 'typeorm';
import { HardwareRequest } from '../../hardware-request/domain/entities/hardware-request.entity';
import { HardwareRequestItem } from '../../hardware-request/domain/entities/hardware-request-item.entity';
import { InstallationSchedule } from '../../hardware-request/domain/entities/installation-schedule.entity';
import { InstallStatus } from '../../hardware-request/domain/enums/install-status.enum';
import { RequestStatus } from '../../hardware-request/domain/enums/request-status.enum';
import { InstallationScheduleService } from '../../hardware-request/services/installation-schedule.service';
import { Site } from '../../sites/entities/site.entity';
import { TicketStatus } from '../../ticketing/entities/ticket.entity';
import { User } from '../../users/entities/user.entity';
import { UserRole } from '../../users/enums/user-role.enum';
import type { FlowContext } from './request-flow-reader';
import { RequestInstallFlowService } from './request-install-flow.service';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const gate = () => {
    let open!: () => void;
    const reached = new Promise<void>((resolve) => { open = resolve; });
    return { reached, open };
};

integration('Hardware start vs administrative resolve (Postgres)', () => {
    const schema = `install_race_${randomUUID().replace(/-/g, '')}`;
    let ds: DataSource;
    let site: Site;
    let tech: User;

    beforeAll(async () => {
        ds = new DataSource({
            type: 'postgres', url: process.env.TEST_DATABASE_URL, schema,
            entities: [join(__dirname, '../../..', '**', '*.entity.ts').replace(/\\/g, '/')],
        });
        await ds.initialize();
        await ds.query(`CREATE SCHEMA "${schema}"`);
        await ds.synchronize();
        site = await ds.getRepository(Site).save({ code: 'TEST', name: 'Synthetic site' });
        tech = await ds.getRepository(User).save({ email: 'synthetic@example.test', fullName: 'Synthetic technician' });
    }, 60_000);

    afterAll(async () => {
        if (!ds?.isInitialized) return;
        await ds.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await ds.destroy();
    });

    async function fixture() {
        const requests = ds.getRepository(HardwareRequest);
        const schedules = ds.getRepository(InstallationSchedule);
        const request = await requests.save({
            requestNumber: randomUUID().slice(0, 20), requesterId: tech.id, siteId: site.id,
            justification: 'Synthetic', status: RequestStatus.INSTALLATION,
        });
        const schedule = await schedules.save({
            requestId: request.id, technicianId: tech.id, proposedBy: tech.id, status: InstallStatus.CONFIRMED,
        });
        const item = await ds.getRepository(HardwareRequestItem).save({
            requestId: request.id, quantity: 1, deliveryStatus: 'ARRIVED', categorySnapshot: { name: 'Synthetic item' } as never,
        });
        return { requests, schedules, request, schedule, item };
    }

    it.each(['start', 'resolve'] as const)('serializes the competing operation when %s wins', async (winner) => {
        const { requests, schedules, request, schedule, item } = await fixture();
        const actor = { userId: tech.id, role: UserRole.AGENT_OPERATIONAL_SUPPORT, siteId: site.id, fullName: tech.fullName };
        const ticketId = randomUUID();
        const ready = gate();
        const release = gate();
        const contending = gate();
        let contenderPid: number;
        const tx = (action: typeof winner) => ({ transaction: (callback: (manager: EntityManager) => Promise<unknown>) =>
            ds.transaction(async (manager) => {
                if (action !== winner) {
                    [{ pid: contenderPid }] = await manager.query('SELECT pg_backend_pid() AS pid');
                    contending.open();
                }
                try {
                    return await callback(manager);
                } finally {
                    if (action === winner) {
                        ready.open();
                        await release.reached;
                    }
                }
            }),
        });
        const scheduleService = new InstallationScheduleService(schedules, requests, { log: jest.fn() } as never,
            { emit: jest.fn() } as never, tx('start') as never);
        const installService = new RequestInstallFlowService(tx('resolve') as never, {
            load: async (_id: string, manager: EntityManager) => ({
                // Deliberately read before the parent lock, as RequestFlowReader does.
                hardware: await manager.findOneByOrFail(HardwareRequest, { id: request.id }),
                ticket: { id: ticketId, siteId: site.id, status: TicketStatus.IN_PROGRESS },
                flow: { id: ticketId, route: 'NONE', hardwareSource: 'NON_BUDGET' }, signed: { manager: false, gm: false },
            }) as FlowContext,
        } as never, { createAssetsWith: jest.fn() } as never, scheduleService,
        { announceInstallCompleted: jest.fn() } as never, { bump: jest.fn() } as never,
        { tellWithin: async () => async () => undefined } as never);
        const ops = {
            start: () => scheduleService.startInstallation(request.id, { id: tech.id, role: 'ICT_STAFF' }),
            resolve: () => installService.installDone(actor, ticketId, {
                withoutRequester: true, notes: 'Tidak ada respons pemohon', assets: [{ itemId: item.id, code: 'TEST' }],
            }),
        };
        const first = ops[winner]().then((value) => ({ value }), (error: Error) => ({ error }));
        await ready.reached;
        const second = ops[winner === 'start' ? 'resolve' : 'start']().then((value) => ({ value }), (error: Error) => ({ error }));
        await contending.reached;
        try {
            // Wait for actual lock contention, not a timing guess about when the SQL was issued.
            let blocked = false;
            const deadline = Date.now() + 2_000;
            while (!blocked && Date.now() < deadline) {
                const [result] = await ds.query('SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked', [contenderPid!]);
                blocked = result.blocked;
                if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
            }
            expect(blocked).toBe(true);
        } finally {
            release.open();
            await Promise.all([first, second]);
        }
        expect(await first).toHaveProperty('value');
        expect(await second).toHaveProperty('error.message', expect.stringContaining(winner === 'start' ? 'Pemasangan sudah dimulai' : 'must be INSTALLATION'));
        expect((await requests.findOneByOrFail({ id: request.id })).status).toBe(winner === 'start' ? RequestStatus.INSTALLATION : RequestStatus.AWAITING_USER_CONFIRMATION);
        expect((await schedules.findOneByOrFail({ id: schedule.id })).status).toBe(winner === 'start' ? InstallStatus.IN_PROGRESS : InstallStatus.CANCELLED);
    });
});
