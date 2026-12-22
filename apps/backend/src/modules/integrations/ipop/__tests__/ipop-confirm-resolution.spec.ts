import { BadRequestException, ConflictException, ForbiddenException, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as express from 'express';
import * as request from 'supertest';
import { Ticket, TicketPriority, TicketStatus, HandlingTeam } from '../../../ticketing/entities/ticket.entity';
import { TicketMessage } from '../../../ticketing/entities/ticket-message.entity';
import { TicketCreateService } from '../../../ticketing/services/ticket-create.service';
import { TicketMessagingService } from '../../../ticketing/services/ticket-messaging.service';
import { TicketResolutionService } from '../../../ticketing/services/ticket-resolution.service';
import { User } from '../../../users/entities/user.entity';
import { IpopCatalogService } from '../ipop-catalog.service';
import { IpopTicketService } from '../ipop-ticket.service';
import { IpopZoomBookingService } from '../ipop-zoom-booking.service';
import { IpopController } from '../ipop.controller';
import { signedIpopHeaders } from '../ipop-signature';

const SECRET = 's'.repeat(40);
const TICKET_ID = '23841455-c9a9-494c-952f-e68309dc9fca';
const OTHER_TICKET_ID = 'bb4ed960-03e1-4428-8f64-136f60340381';
const NIK = '00000024';
const ENV: Record<string, string> = {
    IPOP_CLIENT_ID: 'ipop', IPOP_CLIENT_SECRET: SECRET, FRONTEND_URL: 'https://idesk.santos.co.id',
};

const ticket = (over: Record<string, unknown> = {}) => ({
    id: TICKET_ID, ticketNumber: '221226-INS-0001', externalRef: null, externalSource: null, userId: 'u-req',
    status: TicketStatus.RESOLVED, priority: TicketPriority.MEDIUM, category: 'NETWORK', title: 'Wifi mati',
    handlingTeam: HandlingTeam.OPS_SUPPORT, assignedTo: null, slaTarget: null,
    user: { employeeId: NIK, fullName: 'Budi' },
    createdAt: new Date('2026-12-22T01:00:00Z'), updatedAt: new Date('2026-12-22T02:00:00Z'), resolvedAt: null, closedAt: null,
    ...over,
});

describe('POST /integrations/ipop/tickets/:ticketId/confirm-resolution', () => {
    let app: INestApplication;
    const ticketRepo = { findOne: jest.fn() };
    const userRepo = { findOne: jest.fn() };
    const resolution = { confirmResolution: jest.fn() };

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [IpopController],
            providers: [
                IpopTicketService,
                { provide: getRepositoryToken(Ticket), useValue: ticketRepo },
                { provide: getRepositoryToken(User), useValue: userRepo },
                { provide: getRepositoryToken(TicketMessage), useValue: {} },
                { provide: IpopCatalogService, useValue: {} },
                { provide: IpopZoomBookingService, useValue: {} },
                { provide: TicketCreateService, useValue: {} },
                { provide: TicketMessagingService, useValue: {} },
                { provide: TicketResolutionService, useValue: resolution },
                { provide: ConfigService, useValue: { get: (key: string) => ENV[key] } },
            ],
        }).compile();
        app = module.createNestApplication({ bodyParser: false });
        // Same raw-body capture and validation as main.ts.
        app.use(express.json({ verify: (req: any, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
        await app.init();
    });
    afterAll(() => app.close());

    beforeEach(() => {
        ticketRepo.findOne.mockReset().mockResolvedValue(ticket());
        userRepo.findOne.mockReset().mockResolvedValue({ id: 'u-req', isActive: true });
        resolution.confirmResolution.mockReset().mockResolvedValue(
            ticket({ status: TicketStatus.CLOSED, closedAt: new Date('2026-12-22T03:00:00Z') }),
        );
    });

    const post = (payload: object, pathId = TICKET_ID, secret = SECRET) => {
        const body = JSON.stringify(payload);
        return request(app.getHttpServer())
            .post(`/integrations/ipop/tickets/${pathId}/confirm-resolution`)
            .set(signedIpopHeaders('ipop', secret, body))
            .send(body);
    };

    it('closes the ticket as the person with this NIK and returns the closed ticket', async () => {
        const res = await post({ nik: NIK, ticketId: TICKET_ID }).expect(200);

        expect(userRepo.findOne).toHaveBeenCalledWith({ where: { employeeId: NIK } });
        expect(resolution.confirmResolution).toHaveBeenCalledWith(TICKET_ID, 'u-req');
        expect(res.body).toMatchObject({ ticketId: TICKET_ID, status: 'CLOSED', closedAt: '2026-12-22T03:00:00.000Z' });
    });

    it('refuses a request that is not signed with the iPop secret', async () => {
        await post({ nik: NIK, ticketId: TICKET_ID }, TICKET_ID, 'z'.repeat(40)).expect(401);
        expect(resolution.confirmResolution).not.toHaveBeenCalled();
    });

    // The signature covers the body, not the URL: a signed body must not work on another ticket or endpoint.
    it('refuses a signed body that names another ticket, or none', async () => {
        await post({ nik: NIK, ticketId: OTHER_TICKET_ID }).expect(400);
        await post({ nik: NIK }).expect(400);
        expect(resolution.confirmResolution).not.toHaveBeenCalled();
    });

    it('refuses an unknown or inactive NIK', async () => {
        userRepo.findOne.mockResolvedValueOnce(null);
        await post({ nik: 'x', ticketId: TICKET_ID }).expect(422);
        userRepo.findOne.mockResolvedValueOnce({ id: 'u-req', isActive: false });
        await post({ nik: NIK, ticketId: TICKET_ID }).expect(422);
        expect(resolution.confirmResolution).not.toHaveBeenCalled();
    });

    it('is 404 for a ticket iPop may not see', async () => {
        ticketRepo.findOne.mockResolvedValueOnce(null);
        await post({ nik: NIK, ticketId: TICKET_ID }).expect(404);
        ticketRepo.findOne.mockResolvedValueOnce(ticket({ user: { employeeId: null } }));
        await post({ nik: NIK, ticketId: TICKET_ID }).expect(404);
        expect(resolution.confirmResolution).not.toHaveBeenCalled();
    });

    it.each([
        ['not the requester', new ForbiddenException('not owner'), 403],
        ['not awaiting confirmation', new BadRequestException('not resolved'), 400],
        ['request still running', new ConflictException('still running'), 409],
    ])('passes on the refusal of iDesk own confirmation: %s', async (_name, error, status) => {
        resolution.confirmResolution.mockRejectedValue(error);
        await post({ nik: NIK, ticketId: TICKET_ID }).expect(status);
    });
});
