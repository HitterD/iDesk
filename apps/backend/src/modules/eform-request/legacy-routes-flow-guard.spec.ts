import 'reflect-metadata';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ExecutionContext, RequestMethod, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../auth/infrastructure/guards/jwt-auth.guard';
import { EFormFlowMembership } from './ticket-link/eform-flow-membership.service';
import { TicketEFormService } from './ticket-link/ticket-eform.service';
import { CreateEFormRequestDto } from './dto/create-eform-request.dto';
import { EFormRequestController } from './eform-request.controller';
import { EFormDocumentController } from './eform-document.controller';
import { TicketEFormController } from './ticket-link/ticket-eform.controller';
import { NotInEformFlowGuard } from './ticket-link/not-in-eform-flow.guard';

type Ctor = { prototype: Record<string, unknown> };
const METHODS: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PATCH]: 'PATCH' };

function routes(controller: Ctor): Map<string, boolean> {
    const out = new Map<string, boolean>();
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[name] as object;
        const path = Reflect.getMetadata(PATH_METADATA, handler);
        if (path === undefined) continue;
        const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
        out.set(`${METHODS[Reflect.getMetadata(METHOD_METADATA, handler)]} ${path}`, guards.includes(NotInEformFlowGuard));
    }
    return out;
}

const MUST_REFUSE = ['PATCH :id/manager-approve', 'PATCH :id/reject', 'PATCH :id/gm-step', 'PATCH :id/gm-approve', 'POST :id/gm-approval', 'POST :id/credentials', 'POST :id/fulfill', 'GET :id/pdf', 'GET :id/credentials', 'POST eform-request/:id/cancel-proposal'];

describe('legacy e-form routes and the request flow', () => {
    const all = new Map([...routes(EFormRequestController as never), ...routes(EFormDocumentController as never), ...routes(TicketEFormController as never)]);
    it.each(MUST_REFUSE)('%s refuses an e-form that lives on a ticket', (route) => {
        expect(all.has(route)).toBe(true);
        expect(all.get(route)).toBe(true);
    });

    it.each(['requesterId', 'onBehalfOfUserId', 'proposedById'])('POST /eform-request refuses %s, so it can only file Synology NAS for the caller', async (field) => {
        const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
        const own = { formType: 'SYNOLOGY_NAS', formData: { alasan: 'Akses folder' }, termsAccepted: true, signatureData: 'data:image/png;base64,AAAA' };
        const meta = { type: 'body' as const, metatype: CreateEFormRequestDto };
        await expect(pipe.transform(own, meta)).resolves.toMatchObject({ formType: 'SYNOLOGY_NAS' });
        await expect(pipe.transform({ ...own, [field]: '22222222-3333-4444-8555-666666666666' }, meta)).rejects.toThrow('Bad Request');
    });

    it.each([[true, 409], [false, 201]])('cancel-proposal over HTTP with the draft on a flow = %s answers %i', async (onFlow, status) => {
        const cancelProposal = jest.fn(async () => ({}));
        const mod = await Test.createTestingModule({
            controllers: [TicketEFormController],
            providers: [NotInEformFlowGuard, { provide: TicketEFormService, useValue: { cancelProposal } }, { provide: EFormFlowMembership, useValue: { has: async () => onFlow } }],
        }).overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: ExecutionContext) => { c.switchToHttp().getRequest().user = { userId: 'u-req' }; return true; } }).compile();
        const app = mod.createNestApplication();
        await app.init();
        try {
            await request(app.getHttpServer()).post('/eform-request/3f2a9c1b-0000-4000-8000-000000000001/cancel-proposal').expect(status);
            expect(cancelProposal).toHaveBeenCalledTimes(onFlow ? 0 : 1);
        } finally {
            await app.close();
        }
    });
});
