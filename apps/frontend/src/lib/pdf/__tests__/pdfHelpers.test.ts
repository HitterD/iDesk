import { afterEach, describe, expect, it, vi } from 'vitest';
import { eformFileName } from '../eformFileName';
import { fileNameFromDisposition, headerOf, isRandomFileName, readableFileName, saveBlobAs, saveResponse } from '../downloadFile';

afterEach(() => vi.restoreAllMocks());

describe('fileNameFromDisposition', () => {
    it('prefers the RFC 5987 name, then the plain one, else null', () => {
        expect(fileNameFromDisposition(`attachment; filename="F_x.pdf"; filename*=UTF-8''F-ICT-04_VPN_X%20Y_v1.pdf`)).toBe('F-ICT-04_VPN_X Y_v1.pdf');
        expect(fileNameFromDisposition('attachment; filename="a_b.pdf"')).toBe('a_b.pdf');
        expect(fileNameFromDisposition(undefined)).toBeNull();
        expect(fileNameFromDisposition('inline')).toBeNull();
    });
});

describe('headerOf', () => {
    it('reads plain objects and AxiosHeaders-like getters', () => {
        expect(headerOf({ 'content-disposition': 'x' }, 'Content-Disposition')).toBe('x');
        expect(headerOf({ get: (key: string) => (key === 'content-disposition' ? 'y' : undefined) }, 'content-disposition')).toBe('y');
        expect(headerOf(undefined, 'content-disposition')).toBeUndefined();
    });
});

describe('eformFileName (mirrors the backend)', () => {
    it('builds the standard name from the real form type', () => {
        expect(eformFileName({ formType: 'EMAIL', number: 'F/ICT/04-E/0007', requesterName: 'Ria Indah Sari', version: 2 }))
            .toBe('F-ICT-04_EMAIL_F-ICT-04-E-0007_RIA-INDAH-SARI_v2.pdf');
        expect(eformFileName({ formType: 'VPN', requesterName: 'Éka Çahya', signed: true })).toBe('F-ICT-04_VPN_DRAFT_EKA-CAHYA_v1_TTD.pdf');
    });
});

describe('readableFileName', () => {
    it('keeps meaningful names and renames random ones', () => {
        expect(isRandomFileName('3f2c9d1e-1111-4222-8333-444455556666.pdf')).toBe(true);
        expect(isRandomFileName('1730000000-123.pdf')).toBe(true);
        expect(isRandomFileName('Laporan-QC.pdf')).toBe(false);
        expect(readableFileName('Laporan-QC.pdf', 'Lampiran', 0)).toBe('Laporan-QC.pdf');
        expect(readableFileName('3f2c9d1e-1111-4222-8333-444455556666.pdf', 'Lampiran', 1)).toBe('Lampiran-2.pdf');
    });
});

describe('saveBlobAs / saveResponse', () => {
    const spyDownload = () => {
        Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
        const names: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
        return names;
    };

    it('wraps bytes in a Blob with an explicit PDF type and downloads under the given name', () => {
        const names = spyDownload();
        saveBlobAs(new Uint8Array([37, 80, 68, 70]), 'a.pdf');
        expect(names).toEqual(['a.pdf']);
        const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
        expect(blob.type).toBe('application/pdf');
    });

    it('uses the server name when present, else the fallback', () => {
        const names = spyDownload();
        expect(saveResponse({ data: new Blob(['x']), headers: { 'content-disposition': 'attachment; filename="srv.pdf"' } }, 'fallback.pdf')).toBe('srv.pdf');
        expect(saveResponse({ data: new Blob(['x']) }, 'fallback.pdf')).toBe('fallback.pdf');
        expect(names).toEqual(['srv.pdf', 'fallback.pdf']);
    });
});
