import { describe, it, expect } from 'vitest';
import { toSafeHref } from '../safeHref';

describe('toSafeHref', () => {
    it('keeps http(s), mailto and relative links', () => {
        expect(toSafeHref('https://example.com/a')).toBe('https://example.com/a');
        expect(toSafeHref('http://intranet/x')).toBe('http://intranet/x');
        expect(toSafeHref('mailto:ict@example.com')).toBe('mailto:ict@example.com');
        expect(toSafeHref('/client/kb/123')).toBe('/client/kb/123');
        expect(toSafeHref('#langkah-2')).toBe('#langkah-2');
        expect(toSafeHref('panduan/vpn')).toBe('panduan/vpn');
    });

    it('rejects script, data and host-changing targets', () => {
        expect(toSafeHref('javascript:alert(1)')).toBeNull();
        expect(toSafeHref('JavaScript:alert(1)')).toBeNull();
        expect(toSafeHref('java\tscript:alert(1)')).toBeNull();
        expect(toSafeHref('data:text/html,<script>')).toBeNull();
        expect(toSafeHref('//evil.example')).toBeNull();
        expect(toSafeHref('/\\evil.example')).toBeNull();
    });
});
