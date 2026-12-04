import { approverLabels, approverMessages, labelsOfFlow } from './approver-labels';
import { phaseLabelOf } from './flow-phase';

describe('approver labels (one source)', () => {
    it('VPN keeps Atasan / GM', () => {
        const labels = approverLabels({ kind: 'EFORM', formType: 'VPN' });
        expect(labels.step).toEqual({ MANAGER: 'Atasan', GM: 'GM' });
        expect(labels.route.MANAGER_GM).toBe('Atasan + GM');
        expect(labels.fallbackTitle).toEqual({ MANAGER: 'Kepala Departemen', GM: 'General Manager' });
    });

    it.each([
        ['hardware', { kind: 'HARDWARE' as const }],
        ['website e-form', { kind: 'EFORM' as const, formType: 'WEBSITE' }],
        ['synology e-form', { kind: 'EFORM' as const, formType: 'SYNOLOGY_NAS' }],
    ])('%s uses Atasan langsung / Atasan tidak langsung', (_label, subject) => {
        const labels = approverLabels(subject);
        expect(labels.step).toEqual({ MANAGER: 'Atasan langsung', GM: 'Atasan tidak langsung' });
        expect(labels.route.MANAGER_GM).toBe('Atasan langsung + Atasan tidak langsung');
        expect(labels.waiting.GM).toBe('Menunggu Atasan tidak langsung');
    });

    it('labelsOfFlow reads the e-form type of a loaded flow', () => {
        expect(labelsOfFlow({ kind: 'EFORM', eform: { formType: 'VPN' } }).step.GM).toBe('GM');
        expect(labelsOfFlow({ kind: 'HARDWARE', eform: null }).step.GM).toBe('Atasan tidak langsung');
    });

    it('the phase chip names the approver per kind', () => {
        expect(phaseLabelOf('appr_mgr', { kind: 'HARDWARE' })).toBe('Menunggu Atasan langsung');
        expect(phaseLabelOf('appr_gm', { kind: 'EFORM', formType: 'VPN' })).toBe('Menunggu GM');
        expect(phaseLabelOf('review', { kind: 'HARDWARE' })).toBe('Review IT');
    });

    it('validation messages follow the labels and keep acronyms', () => {
        expect(approverMessages(approverLabels({ kind: 'EFORM', formType: 'VPN' })).gmRequired).toBe('Pilih GM penyetuju');
        expect(approverMessages(approverLabels({ kind: 'HARDWARE' })).gmRequired).toBe('Pilih atasan tidak langsung penyetuju');
        expect(approverMessages(approverLabels({ kind: 'HARDWARE' })).sameSigner).toBe('Atasan langsung dan Atasan tidak langsung harus orang yang berbeda');
    });
});
