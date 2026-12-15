import { describe, it, expect } from 'vitest';
import { nextPollDelay, toInternalRedirectPath } from '../useDesktopNotifierSync';

describe('desktop notifier polling backoff', () => {
    it('backs off exponentially while the notifier is unreachable, capped at 60s', () => {
        let delay = 1_000;
        const seen: number[] = [];
        for (let i = 0; i < 8; i++) {
            delay = nextPollDelay(delay, false);
            seen.push(delay);
        }
        expect(seen).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000]);
    });

    it('returns to fast polling as soon as the notifier answers', () => {
        expect(nextPollDelay(60_000, true)).toBe(1_000);
    });
});

describe('desktop notifier redirect validation', () => {
    const origin = 'https://idesk.example.com';

    it('accepts same-origin relative paths and absolute URLs', () => {
        expect(toInternalRedirectPath('/tickets/123?tab=chat', origin)).toBe('/tickets/123?tab=chat');
        expect(toInternalRedirectPath(`${origin}/dashboard#top`, origin)).toBe('/dashboard#top');
    });

    it('maps known notifier sections on another iDesk address to the in-app path', () => {
        expect(toInternalRedirectPath('http://10.0.0.5:4050/tickets/abc', origin)).toBe('/tickets/abc');
    });

    it('ignores external, protocol-relative and script targets', () => {
        expect(toInternalRedirectPath('https://evil.example/login', origin)).toBeNull();
        expect(toInternalRedirectPath('//evil.example/tickets/1', origin)).toBeNull();
        expect(toInternalRedirectPath('/\\evil.example', origin)).toBeNull();
        expect(toInternalRedirectPath('javascript:alert(1)', origin)).toBeNull();
        expect(toInternalRedirectPath(42, origin)).toBeNull();
    });
});
