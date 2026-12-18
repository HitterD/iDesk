import { Controller, INestApplication, Post, Req, UseGuards } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { Request } from 'express';
import * as request from 'supertest';
import { AuthService } from '../../application/auth.service';
import { LocalAuthGuard } from '../guards/local-auth.guard';
import { LocalStrategy } from './local.strategy';
import { HttpExceptionFilter } from '../../../../shared/core/filters/http-exception.filter';

@Controller('auth')
class LoginTestController {
    @Post('login')
    @UseGuards(LocalAuthGuard)
    login(@Req() req: Request) { return req.user; }
}

describe('Local login through a trusted proxy', () => {
    let app: INestApplication;
    const validateUserWithDetails = jest.fn();

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [PassportModule],
            controllers: [LoginTestController],
            providers: [LocalStrategy, { provide: AuthService, useValue: { validateUserWithDetails } }],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalFilters(new HttpExceptionFilter());
        app.getHttpAdapter().getInstance().set('trust proxy', 1);
        await app.init();
    });

    afterAll(async () => { await app?.close(); });

    it('passes the request with the trusted IP and displays the iPop lockout on the HTTP response', async () => {
        validateUserWithDetails.mockResolvedValue({ success: false, errorCode: 'IPOP_LOCKED' });
        const response = await request(app.getHttpServer())
            .post('/auth/login')
            .set('X-Forwarded-For', '198.51.100.2, 192.0.2.9')
            .send({ email: '00012345', password: 'bad' })
            .expect(401);

        expect(validateUserWithDetails).toHaveBeenCalledWith('00012345', 'bad', expect.objectContaining({ ip: '192.0.2.9' }));
        expect(response.body).toMatchObject({ errorCode: 'IPOP_LOCKED', message: expect.stringMatching(/15 menit.*ICT/) });
    });
});
