import { contentDisposition, eformDocumentFileName } from './eform-document-file-name';

describe('eformDocumentFileName', () => {
    it('builds the standard name with the real form type', () => {
        expect(eformDocumentFileName({ formType: 'EMAIL', number: 'F/ICT/04-E/0007', requesterName: 'Ria Indah Sari', version: 2 }))
            .toBe('F-ICT-04_EMAIL_F-ICT-04-E-0007_RIA-INDAH-SARI_v2.pdf');
    });
    it('uses DRAFT without a number, strips diacritics and illegal characters, and adds _TTD when signed', () => {
        expect(eformDocumentFileName({ formType: 'VPN', requesterName: 'Éka "Çahya"/..\\x', version: 1, signed: true }))
            .toBe('F-ICT-04_VPN_DRAFT_EKA-CAHYA-X_v1_TTD.pdf');
    });
    it('bounds long segments and falls back for empty parts', () => {
        const name = eformDocumentFileName({ formType: 'VPN', number: 'A'.repeat(200), requesterName: '***', version: 0 });
        expect(name).toBe(`F-ICT-04_VPN_${'A'.repeat(40)}_PEMOHON_v1.pdf`);
    });
    it('emits a safe Content-Disposition', () => {
        expect(contentDisposition('attachment', 'F-ICT-04_VPN_DRAFT_X_v1.pdf')).toContain('filename="F-ICT-04_VPN_DRAFT_X_v1.pdf"');
    });
});
