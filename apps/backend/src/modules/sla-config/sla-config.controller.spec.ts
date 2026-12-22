import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { SlaConfigController } from './sla-config.controller';
import { SlaConfigService } from './sla-config.service';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { UserRole } from '../users/enums/user-role.enum';

describe('/sla-config over HTTP', () => {
    let app: INestApplication;
    let role: UserRole;
    const service = {
        findAll: jest.fn().mockResolvedValue([{ id: 'a', priority: 'HIGH' }]),
        update: jest.fn().mockResolvedValue({}), create: jest.fn().mockResolvedValue({}),
        remove: jest.fn().mockResolvedValue(undefined), resetDefaults: jest.fn().mockResolvedValue(undefined),
    };
    const body = { priority: 'VIP', resolutionTimeMinutes: 540, responseTimeMinutes: 60, businessHoursOnly: true };
    const writes = () => {
        const http = request(app.getHttpServer());
        return Promise.all([
            http.patch('/sla-config/a').send({ resolutionTimeMinutes: 540 }),
            http.post('/sla-config').send(body), http.post('/sla-config/reset'), http.delete('/sla-config/a'),
        ]);
    };

    beforeAll(async () => {
        const ref = await Test.createTestingModule({
            controllers: [SlaConfigController], providers: [{ provide: SlaConfigService, useValue: service }],
        }).overrideGuard(JwtAuthGuard).useValue({
            canActivate: (ctx: any) => { ctx.switchToHttp().getRequest().user = { id: 'u1', role }; return true; },
        }).compile();
        app = ref.createNestApplication();
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.listen(0, '127.0.0.1');
    });
    afterAll(() => app.close());
    beforeEach(() => jest.clearAllMocks());

    it.each(Object.values(UserRole).filter((r) => r !== UserRole.USER && r !== UserRole.ADMIN))('%s reads the targets but changes nothing', async (staff) => {
        role = staff;
        await request(app.getHttpServer()).get('/sla-config').expect(200, [{ id: 'a', priority: 'HIGH' }]);
        expect((await writes()).map((r) => r.status)).toEqual([403, 403, 403, 403]);
        for (const write of [service.update, service.create, service.remove, service.resetDefaults]) expect(write).not.toHaveBeenCalled();
    });

    it('a requester cannot read them', async () => {
        role = UserRole.USER;
        await request(app.getHttpServer()).get('/sla-config').expect(403);
    });

    it('ADMIN can update, create, reset and delete; invalid targets are rejected', async () => {
        role = UserRole.ADMIN;
        expect((await writes()).map((r) => r.status)).toEqual([200, 201, 201, 200]);
        expect(service.create).toHaveBeenCalledWith(body, 'u1');
        await request(app.getHttpServer()).post('/sla-config').send({ ...body, resolutionTimeMinutes: 0 }).expect(400);
        await request(app.getHttpServer()).post('/sla-config').send({ priority: 'VIP' }).expect(400);
    });

    it('is the only controller on this address (a second one is silently shadowed)', () => {
        const root = join(__dirname, '../..');
        const owners = readdirSync(root, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.controller.ts') && /@Controller\(\s*['"]\/?sla-config['"]/.test(readFileSync(join(root, file), 'utf8')));
        expect(owners.map((file) => file.replace(/\\/g, '/'))).toEqual(['modules/sla-config/sla-config.controller.ts']);
    });
});
