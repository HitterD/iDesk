import { JwtService } from '@nestjs/jwt';
import { ZoomGateway } from './zoom.gateway';

const SECRET = 'test-secret';

describe('ZoomGateway authentication', () => {
    const jwt = new JwtService({});
    const gateway = new ZoomGateway(jwt, { get: () => SECRET } as never);
    const sign = (claims: object, expiresIn: number = 60, secret = SECRET) => jwt.sign(claims, { secret, expiresIn });
    const connect = (cookie?: string) => {
        const client: any = { id: 's1', data: {}, handshake: { headers: { cookie } }, disconnect: jest.fn(), join: jest.fn() };
        gateway.handleConnection(client);
        return client;
    };

    it('accepts the access cookie and lets the client follow an account', () => {
        const client = connect(`csrf-token=x; access_token=${sign({ sub: 'u1', type: 'access' })}`);
        expect(client.disconnect).not.toHaveBeenCalled();
        gateway.handleSubscribeAccount(client, 'acc-1');
        expect(client.join).toHaveBeenCalledWith('zoom:account:acc-1');
    });

    it.each([
        ['no cookie', undefined],
        ['an expired token', `access_token=${sign({ sub: 'u1', type: 'access' }, -10)}`],
        ['a refresh token', `access_token=${sign({ sub: 'u1', type: 'refresh' })}`],
        ['a token signed with another key', `access_token=${sign({ sub: 'u1', type: 'access' }, 60, 'other')}`],
    ])('rejects %s and joins no room', (_name, cookie) => {
        const client = connect(cookie);
        expect(client.disconnect).toHaveBeenCalledWith(true);
        expect(gateway.handleSubscribeAccount(client, 'acc-1')).toEqual({ success: false });
        expect(client.join).not.toHaveBeenCalled();
    });
});
