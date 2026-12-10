import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProgressCard } from '../ProgressCard';
import type { RequestFlowView } from '../flowTypes';

afterEach(cleanup);

const approvals = [
    { role: 'MANAGER' as const, label: 'Atasan', name: 'Budi', jobTitle: 'Kepala QC', signed: false, signedAt: null },
    { role: 'GM' as const, label: 'GM', name: 'Sari', jobTitle: 'GM Produksi', signed: false, signedAt: null },
];
const eform = (approvalMode: 'PAPER_UPLOAD' | 'IN_APP') => ({ formType: 'VPN', documentNumber: 'F/1', startDate: '', endDate: null, approvalMode, fields: {}, hasCredentials: false, requiresGm: true });
const view = (over: Partial<RequestFlowView>): RequestFlowView => ({
    kind: 'EFORM', phase: 'upload', phaseLabel: '', route: 'MANAGER_GM', managerId: null, gmId: null, hardwareSource: null, returnedReason: null,
    rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: 'REQUESTER', canCancel: false, approvals, ...over,
} as RequestFlowView);

describe('ProgressCard signers', () => {
    it('PAPER_UPLOAD lists Atasan and GM with name and title', () => {
        render(<ProgressCard view={view({ eform: eform('PAPER_UPLOAD') })} />);
        const list = screen.getByRole('list', { name: 'Penandatangan' });
        expect(within(list).getByText('Atasan: Budi · Kepala QC')).toBeInTheDocument();
        expect(within(list).getByText('GM: Sari · GM Produksi')).toBeInTheDocument();
    });

    it('IN_APP shows name and title on the signing step', () => {
        render(<ProgressCard view={view({ phase: 'appr_mgr', eform: eform('IN_APP') })} />);
        expect(screen.getByText('Budi · Kepala QC')).toBeInTheDocument();
    });

    it('no signers (route NONE) renders no signer list', () => {
        render(<ProgressCard view={view({ route: 'NONE', approvals: [], eform: eform('PAPER_UPLOAD') })} />);
        expect(screen.queryByRole('list', { name: 'Penandatangan' })).toBeNull();
    });
});
