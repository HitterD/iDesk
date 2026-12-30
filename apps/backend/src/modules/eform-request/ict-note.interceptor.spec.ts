import { Controller, Get, UseInterceptors, type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { UserRole } from '../users/enums/user-role.enum';
import { EFormDocumentController } from './eform-document.controller';
import { EFormRequestController } from './eform-request.controller';
import { EFormRequest } from './entities/eform-request.entity';
import { IctNoteInterceptor } from './ict-note.interceptor';

const NOTE = 'Pakai jaringan kantor dulu';
const row = () => Object.assign(new EFormRequest(), { id: 'ef-1', requesterId: 'req-1', siteId: 'site-1', formData: { alasan: 'WFH', fulfillmentNotes: NOTE } });

@Controller('probe')
@UseInterceptors(IctNoteInterceptor)
class ProbeController {
  @Get('one') one() { return row(); }
  @Get('many') many() { return [row(), { terms: 'x' }]; }
}

describe('ICT note on the stored e-form endpoints', () => {
  let app: INestApplication;
  let viewer: { userId: string; role: UserRole; siteId: string | null };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [ProbeController] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalGuards({ canActivate: (context: ExecutionContext) => { context.switchToHttp().getRequest().user = viewer; return true; } });
    await app.init();
  });
  afterAll(() => app.close());

  it.each([
    ['requester', { userId: 'req-1', role: UserRole.USER, siteId: 'site-9' }],
    ['requester who is a MANAGER', { userId: 'req-1', role: UserRole.MANAGER, siteId: 'site-1' }],
    ['ICT of the site', { userId: 'it-1', role: UserRole.AGENT, siteId: 'site-1' }],
    ['ADMIN', { userId: 'adm', role: UserRole.ADMIN, siteId: null }],
  ])('%s receives it', async (_name, who) => {
    viewer = who;
    for (const path of ['one', 'many']) expect((await request(app.getHttpServer()).get(`/probe/${path}`)).text).toContain(NOTE);
  });

  it.each([
    ['atasan / GM', { userId: 'mgr-1', role: UserRole.USER, siteId: 'site-1' }],
    ['MANAGER', { userId: 'mgr-2', role: UserRole.MANAGER, siteId: 'site-1' }],
    ['developer agent', { userId: 'dev', role: UserRole.AGENT_ORACLE, siteId: 'site-1' }],
    ['ICT of another site', { userId: 'it-2', role: UserRole.AGENT, siteId: 'site-2' }],
  ])('%s does not, the rest of the answer stays', async (_name, who) => {
    viewer = who;
    for (const path of ['one', 'many']) {
      const { text } = await request(app.getHttpServer()).get(`/probe/${path}`);
      expect(text).not.toContain(NOTE);
      expect(text).toContain('WFH');
    }
  });

  it('guards every route of both controllers', () => {
    for (const controller of [EFormRequestController, EFormDocumentController]) {
      expect(Reflect.getMetadata('__interceptors__', controller)).toContain(IctNoteInterceptor);
    }
  });
});
