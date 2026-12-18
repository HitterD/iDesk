import { ConfigService } from '@nestjs/config';
import { IpopOidcClient } from './ipop-oidc.client';

const issuer = 'https://ipop.example.test';
const tokenUrl = `${issuer}/connect/token`;

describe('IpopOidcClient password grant', () => {
    let fetchMock: jest.SpyInstance;
    let client: IpopOidcClient;

    beforeEach(() => {
        client = new IpopOidcClient(new ConfigService({
            IPOP_OIDC_ISSUER: issuer,
            IPOP_OIDC_CLIENT_SECRET: 'test-only',
            IPOP_OIDC_REDIRECT_URI: 'https://idesk.example.test/callback',
        }));
        fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
            issuer, authorization_endpoint: `${issuer}/connect/authorize`,
            token_endpoint: tokenUrl, jwks_uri: `${issuer}/jwks`,
        })));
    });

    afterEach(() => jest.restoreAllMocks());

    it('forwards only the supplied IP to the token endpoint and preserves the lockout description', async () => {
        fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
            error: 'invalid_grant', error_description: 'Too many attempts.',
        }), { status: 429 }));
        await expect(client.passwordGrant('00012345', 'pw', '192.0.2.9')).rejects.toMatchObject({ description: 'Too many attempts.' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1]).toEqual([tokenUrl, expect.objectContaining({
            headers: expect.objectContaining({ 'X-Forwarded-For': '192.0.2.9' }),
            redirect: 'error',
        })]);
    });

    it('does not retry a failed token request or forward an invalid IP', async () => {
        fetchMock.mockRejectedValueOnce(new Error('network failure'));
        await expect(client.passwordGrant('00012345', 'pw', '192.0.2.9, 198.51.100.1')).rejects.toThrow('unreachable');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][1].headers).not.toHaveProperty('X-Forwarded-For');
    });
});
