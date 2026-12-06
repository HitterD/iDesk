import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAttachmentUrl, isImageUrl } from './utils';

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('utils - getAttachmentUrl & isImageUrl', () => {
    it('should return empty string for invalid or legacy telegram URLs', () => {
        expect(getAttachmentUrl('')).toBe('');
        expect(getAttachmentUrl(null as any)).toBe('');
        expect(getAttachmentUrl('telegram:photo:12345')).toBe('');
        expect(getAttachmentUrl('telegram:document:67890')).toBe('');
    });

    it('should resolve uploads via page origin over HTTP behind nginx when VITE_API_URL is empty', () => {
        vi.stubEnv('VITE_API_URL', '');
        expect(getAttachmentUrl('/uploads/handover-photo.png')).toBe(`${window.location.origin}/uploads/handover-photo.png`);
        expect(getAttachmentUrl('/uploads/tickets/t-1/secret.png')).toBe(`${window.location.origin}/uploads/tickets/t-1/secret.png`);
        expect(getAttachmentUrl('/uploads/2026/07/test.png')).toBe(`${window.location.origin}/uploads/2026/07/test.png`);
        expect(getAttachmentUrl('/v1/tickets/t-1/attachments/file-1')).toBe(`${window.location.origin}/v1/tickets/t-1/attachments/file-1`);
    });

    it('should use non-5050 reverse proxy HTTP origin and HTTPS origin cleanly when VITE_API_URL is empty', () => {
        vi.stubEnv('VITE_API_URL', '');
        const originalLocation = window.location;
        try {
            Object.defineProperty(window, 'location', {
                configurable: true,
                value: new URL('http://192.168.2.136:3080/tickets/t-1'),
            });
            expect(getAttachmentUrl('/uploads/handover.jpg')).toBe('http://192.168.2.136:3080/uploads/handover.jpg');

            Object.defineProperty(window, 'location', {
                configurable: true,
                value: new URL('https://idesk.santos.co.id/tickets/t-1'),
            });
            expect(getAttachmentUrl('/uploads/tickets/t-1/doc.pdf')).toBe('https://idesk.santos.co.id/uploads/tickets/t-1/doc.pdf');
        } finally {
            Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
        }
    });

    it('should keep external HTTPS attachment URLs unchanged', () => {
        vi.stubEnv('VITE_API_URL', '');
        expect(getAttachmentUrl('https://cdn.example.com/files/proof.png')).toBe('https://cdn.example.com/files/proof.png');
    });

    it('should keep explicit VITE_API_URL when configured', () => {
        vi.stubEnv('VITE_API_URL', 'http://10.10.6.13:5050');
        expect(getAttachmentUrl('/uploads/handover-photo.png')).toBe('http://10.10.6.13:5050/uploads/handover-photo.png');

        vi.stubEnv('VITE_API_URL', 'https://api.idesk.test');
        expect(getAttachmentUrl('/uploads/tickets/t-1/secret.png')).toBe('https://api.idesk.test/uploads/tickets/t-1/secret.png');
    });

    it('should strip /api/v1 from stored upload URLs and return clean same-origin path when VITE_API_URL is empty', () => {
        vi.stubEnv('VITE_API_URL', '');
        const apiPrefixUrl = 'http://10.10.6.13:5050/api/v1/uploads/document.pdf';
        const result = getAttachmentUrl(apiPrefixUrl);
        expect(result).toBe(`${window.location.origin}/uploads/document.pdf`);
        expect(result).not.toContain('/api/v1');
    });

    it('should identify valid image URLs correctly', () => {
        expect(isImageUrl('/uploads/image.png')).toBe(true);
        expect(isImageUrl('/uploads/photo.JPEG')).toBe(true);
        expect(isImageUrl('/uploads/graphic.webp')).toBe(true);
        expect(isImageUrl('/uploads/telegram/abc.jpg')).toBe(true);
        expect(isImageUrl('/uploads/image.png?v=2')).toBe(true);
        expect(isImageUrl('/uploads/document.pdf')).toBe(false);
        expect(isImageUrl('telegram:photo:123')).toBe(false);
    });

    it('should not treat a non-image whose name merely contains an image extension as an image', () => {
        expect(isImageUrl('/uploads/report.png.pdf')).toBe(false);
        expect(isImageUrl('/uploads/gif-guide/manual.pdf')).toBe(false);
        expect(isImageUrl('/uploads/svg-export.zip')).toBe(false);
    });
});
