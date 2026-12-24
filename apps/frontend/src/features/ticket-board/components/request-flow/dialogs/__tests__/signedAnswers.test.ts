import { describe, expect, it } from 'vitest';
import { toEformPayload, type EformForm } from '@/features/client/components/create-request/eformRules';
import type { RequestFlowView } from '../../flowTypes';
import { initialAnswers, willVoidSignedForm } from '../signedAnswers';

const view = (over: Partial<RequestFlowView> = {}, eform: Partial<NonNullable<RequestFlowView['eform']>> = {}): RequestFlowView => ({
    kind: 'EFORM', phase: 'fulfill', phaseLabel: '', route: 'MANAGER_GM', managerId: 'm', gmId: 'g', hardwareSource: null, returnedReason: null,
    rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'REQUESTER', ...over,
    eform: {
        formType: 'VPN', approvalMode: 'PAPER_UPLOAD', documentNumber: 'F/1', startDate: '2027-01-01', endDate: '2027-12-31',
        fields: { alasan: 'WFH', kebutuhanAkses: 'Remote PC Kantor' },
        answers: { department: 'Sales', division: '', jobTitle: 'Staff', screenshots: [], nasSelections: [], selectedNasServers: [] },
        hasCredentials: false, requiresGm: true,
        signedUploads: [{ id: 'u', version: 1, status: 'PENDING_REVIEW', revisionReason: null, uploadedById: 'r', reviewedById: null, reviewedAt: null, createdAt: '2026-12-23T07:20:00Z', files: [] }],
        ...eform,
    },
});
const voids = (v: RequestFlowView, change: Partial<EformForm>) => {
    const initial = initialAnswers(v.eform!, v.managerId);
    return willVoidSignedForm(v, initial, toEformPayload({ ...initial, ...change }, 'Rangga', true));
};

describe('willVoidSignedForm', () => {
    it.each([
        ['period', { to: '2027-07-01' }], ['purpose', { reason: 'Dinas luar kota' }], ['access', { need: 'NETWORK' }], ['host', { host: 'PC-1' }],
    ] as [string, Partial<EformForm>][])('a changed %s voids the uploaded form', (_what, change) => {
        expect(voids(view(), change)).toBe(true);
    });

    it('department, division and job title do not', () => {
        expect(voids(view(), { dept: 'Marketing', division: 'Area Barat', jobTitle: 'Supervisor' })).toBe(false);
    });

    it('nothing to void before an upload, after a refused one, or on the in-app route', () => {
        const change = { to: '2027-07-01' };
        expect(voids(view({}, { signedUploads: [] }), change)).toBe(false);
        expect(voids(view({ phase: 'upload' }), change)).toBe(false);
        expect(voids(view({}, { approvalMode: 'IN_APP' }), change)).toBe(false);
    });
});
