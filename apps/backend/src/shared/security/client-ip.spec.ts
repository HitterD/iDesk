import * as express from 'express';
import * as supertest from 'supertest';
import { extractClientIp, getTrustedClientIp, getTrustedProxyHops } from './client-ip';

function request(remoteAddress: string, forwarded?: string): any {
    return {
        socket: { remoteAddress },
        ip: remoteAddress,
        headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
    };
}

describe('getTrustedClientIp', () => {
    const previous = process.env.TRUSTED_PROXY_COUNT;

    afterEach(() => {
        if (previous === undefined) delete process.env.TRUSTED_PROXY_COUNT;
        else process.env.TRUSTED_PROXY_COUNT = previous;
    });

    it('uses socket address when proxy trust is disabled', () => {
        delete process.env.TRUSTED_PROXY_COUNT;
        expect(getTrustedClientIp(request('10.0.0.2', '203.0.113.5'))).toBe('10.0.0.2');
    });

    it('ignores a forged X-Forwarded-For that Express trust proxy copied into req.ip', () => {
        delete process.env.TRUSTED_PROXY_COUNT;
        const req = { socket: { remoteAddress: '10.0.0.2' }, ip: '198.51.100.7', headers: { 'x-forwarded-for': '198.51.100.7' } };
        expect(getTrustedClientIp(req as any)).toBe('10.0.0.2');
    });

    it('uses client address through configured proxy count', () => {
        process.env.TRUSTED_PROXY_COUNT = '1';
        expect(getTrustedClientIp(request('10.0.0.2', '203.0.113.5'))).toBe('203.0.113.5');
    });

    it('rejects malformed forwarded values', () => {
        process.env.TRUSTED_PROXY_COUNT = '1';
        expect(getTrustedClientIp(request('10.0.0.2', 'not-an-ip'))).toBe('10.0.0.2');
    });

    it('normalizes IPv4-mapped IPv6 addresses', () => {
        delete process.env.TRUSTED_PROXY_COUNT;
        expect(getTrustedClientIp(request('::ffff:192.0.2.1'))).toBe('192.0.2.1');
    });

    it('takes the Nth-from-the-right XFF entry with a multi-proxy chain', () => {
        process.env.TRUSTED_PROXY_COUNT = '2';
        expect(
            getTrustedClientIp(request('10.0.0.3', '203.0.113.7, 198.51.100.2, 20.0.0.1')),
        ).toBe('198.51.100.2');
    });

    it('falls back to the rightmost entry when XFF is shorter than the proxy count', () => {
        // Proxy that overwrites XFF keeps a single entry; count is still 2.
        process.env.TRUSTED_PROXY_COUNT = '2';
        expect(
            getTrustedClientIp(request('10.0.0.2', '203.0.113.5')),
        ).toBe('203.0.113.5');
    });
});

// Through Zoraxy and directly on :3080 the bundled nginx is the only hop the
// backend sees, so only the entry it wrote (rightmost) may be believed.
describe('extractClientIp', () => {
    const previous = process.env.TRUSTED_PROXY_COUNT;

    beforeEach(() => { process.env.TRUSTED_PROXY_COUNT = '1'; });
    afterAll(() => {
        if (previous === undefined) delete process.env.TRUSTED_PROXY_COUNT;
        else process.env.TRUSTED_PROXY_COUNT = previous;
    });

    async function throughExpress(headers: Record<string, string>): Promise<{ ip: string; reqIp: string }> {
        const app = express();
        app.set('trust proxy', getTrustedProxyHops());
        app.get('/', (req, res) => { res.json({ ip: extractClientIp(req), reqIp: req.ip }); });
        return (await supertest(app).get('/').set(headers).expect(200)).body;
    }

    it.each([
        ['via Zoraxy', '192.0.2.9'],
        ['via Zoraxy with a forged entry', '6.6.6.6, 192.0.2.9'],
        ['directly on :3080 with a forged entry', '6.6.6.6,192.0.2.9'],
        ['with an IPv4-mapped IPv6 entry', '6.6.6.6, ::ffff:192.0.2.9'],
    ])('returns the same client as request.ip over HTTP %s', async (_path, forwarded) => {
        const result = await throughExpress({ 'X-Forwarded-For': forwarded });
        expect(result.ip).toBe('192.0.2.9');
        expect(result.reqIp.replace('::ffff:', '')).toBe(result.ip);
    });

    it('ignores X-Real-IP and CF-Connecting-IP, which a client can set', async () => {
        const result = await throughExpress({ 'X-Real-IP': '6.6.6.6', 'CF-Connecting-IP': '7.7.7.7' });
        expect(result.ip).toBe('127.0.0.1');
    });

    it('applies the same hop rule to a handshake that never went through Express', () => {
        const handshake = { address: '::ffff:172.18.0.5', headers: { 'x-forwarded-for': '6.6.6.6, ::ffff:192.0.2.9' } };
        expect(extractClientIp(handshake)).toBe('192.0.2.9');
        process.env.TRUSTED_PROXY_COUNT = '2';
        expect(extractClientIp(handshake)).toBe('6.6.6.6');
    });

    it('falls back to the peer address when the trusted entry is not an IP', () => {
        expect(extractClientIp({ address: '::ffff:172.18.0.5', headers: { 'x-forwarded-for': '6.6.6.6, junk' } })).toBe('172.18.0.5');
    });

    it('trusts one hop when TRUSTED_PROXY_COUNT is unset, as main.ts does', () => {
        delete process.env.TRUSTED_PROXY_COUNT;
        expect(getTrustedProxyHops()).toBe(1);
    });
});
