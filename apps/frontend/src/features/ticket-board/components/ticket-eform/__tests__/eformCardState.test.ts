import { describe, expect, it } from 'vitest';
import { fmtSize, originalOf, renumberToast, versionState } from '../eformCardState';
import type { SignedUploadVersion } from '../../request-flow/flowTypes';

const up = (status: SignedUploadVersion['status']) => ({ status } as SignedUploadVersion);

describe('eformCardState', () => {
    it('the latest pending version waits for ICT; an older one is history', () => {
        expect(versionState(up('PENDING_REVIEW'), true)).toEqual({ label: 'Menunggu pemeriksaan', tone: 'amber' });
        expect(versionState(up('PENDING_REVIEW'), false)).toEqual({ label: 'Digantikan', tone: 'neutral' });
        expect(versionState(up('REVISION_REQUESTED'), false).tone).toBe('red');
        expect(versionState(up('VALIDATED'), true).tone).toBe('green');
    });

    it('sizes read in Indonesian', () => {
        expect(fmtSize(667 * 1024)).toBe('667 KB');
        expect(fmtSize(1.5 * 1024 * 1024)).toBe('1,5 MB');
        expect(fmtSize(10)).toBe('1 KB');
    });

    it('names the kept original like the server does', () => {
        expect(originalOf({ id: 'f', fileName: 'Form VPN.pdf', mimeType: 'application/pdf', sizeBytes: 9, original: { id: 'o', sizeBytes: 8 } }))
            .toEqual({ id: 'o', fileName: 'Form VPN (asli).pdf', mimeType: 'application/pdf', sizeBytes: 8 });
        expect(originalOf({ id: 'f', fileName: 'x.pdf', mimeType: 'application/pdf', sizeBytes: 9 })).toBeNull();
    });

    it('after Ubah nomor, tells whether the signed form followed', () => {
        expect(renumberToast({ signedFormStale: false, signedForm: { version: 2, updated: 1, skipped: 0 } }))
            .toEqual({ kind: 'success', text: 'Nomor diubah dan ditulis ke form ber-TTD v2.' });
        expect(renumberToast({ signedFormStale: false, signedForm: { version: 2, updated: 1, skipped: 2 } }).text).toContain('2 file foto atau scan');
        expect(renumberToast({ signedFormStale: true, signedForm: { version: 2, updated: 0, skipped: 1 } }).kind).toBe('warning');
        expect(renumberToast({ signedFormStale: false, signedForm: null })).toEqual({ kind: 'success', text: 'Nomor dokumen diubah' });
    });
});
