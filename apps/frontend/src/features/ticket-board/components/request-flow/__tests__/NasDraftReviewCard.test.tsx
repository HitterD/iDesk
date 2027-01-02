import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestFlowView, ViewerRoleInFlow } from '../flowTypes';
import { NasDraftReviewCard } from '../NasDraftReviewCard';

vi.mock('@/components/ui/SignaturePicker', () => ({
    SignaturePicker: ({ onChange }: { onChange: (sel: unknown) => void }) => (
        <button
            type="button"
            onClick={() => onChange({ signatureData: 'data:image/png;base64,AAAA', useSavedSignature: false, signatureSource: 'draw', saveForNext: false })}
        >
            Pilih tanda tangan uji
        </button>
    ),
    toSignaturePayload: (sel: { signatureData?: string; signatureSource?: string } | null) => (
        sel ? { signatureData: sel.signatureData, signatureSource: sel.signatureSource } : {}
    ),
}));

afterEach(cleanup);

function makeView(role: ViewerRoleInFlow): RequestFlowView {
    return {
        kind: 'EFORM',
        phase: 'draft',
        phaseLabel: 'Menunggu TTD pemohon',
        route: 'NONE',
        managerId: null,
        gmId: null,
        hardwareSource: null,
        returnedReason: null,
        rescheduleCount: 0,
        documentVersion: 1,
        revisions: [],
        viewerRoleInFlow: role,
        createdBy: { id: 'ops-1', fullName: 'Nadia Kusuma' },
        eform: {
            formType: 'SYNOLOGY_NAS',
            approvalMode: 'IN_APP',
            documentNumber: '',
            startDate: '2027-01-02',
            endDate: null,
            fields: {
                alasan: 'Rekap bulanan QC',
                synologyAccountStatus: 'EXISTING_ACCOUNT',
                synologyAccountName: 'rina.k',
            },
            answers: {
                department: 'QC',
                division: 'Operasional',
                jobTitle: 'Staff QC',
                selectedNasServers: ['SPJ'],
                nasSelections: [{ nasId: 'SPJ', nasName: 'SPJ', folderPath: '/QC/Laporan', accessLevel: 'READ_WRITE' }],
                screenshots: [],
            },
            hasCredentials: false,
            requiresGm: false,
        },
    };
}

describe('NasDraftReviewCard', () => {
    it('lets requester review NAS details, accept terms, sign, and submit', async () => {
        const onSubmit = vi.fn(async () => undefined);
        const onEdit = vi.fn();
        render(<NasDraftReviewCard view={makeView('REQUESTER')} requesterName="Rina Kirana" onSubmit={onSubmit} onEdit={onEdit} />);

        expect(screen.getByText(/Nadia Kusuma/)).toBeInTheDocument();
        expect(screen.getByText('rina.k')).toBeInTheDocument();
        expect(screen.getByText('/QC/Laporan')).toBeInTheDocument();
        expect(screen.getByText('Baca & tulis')).toBeInTheDocument();
        expect(screen.getByText('Rekap bulanan QC')).toBeInTheDocument();
        expect(screen.getByText(/tanpa tanda tangan atasan\/GM/i)).toBeInTheDocument();

        const submitBtn = screen.getByRole('button', { name: 'Tanda tangani & kirim' });
        expect(submitBtn).toBeDisabled();

        fireEvent.click(screen.getByRole('checkbox'));
        expect(submitBtn).toBeDisabled();

        fireEvent.click(screen.getByRole('button', { name: 'Pilih tanda tangan uji' }));
        expect(submitBtn).not.toBeDisabled();

        fireEvent.click(submitBtn);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
            termsAccepted: true,
            documentVersion: 1,
            signatureData: 'data:image/png;base64,AAAA',
            signatureSource: 'draw',
        }));

        fireEvent.click(screen.getByRole('button', { name: 'Ubah isian' }));
        expect(onEdit).toHaveBeenCalledTimes(1);
    });

    it('takes the tick back when the draft is edited after it was read', () => {
        const view = makeView('REQUESTER');
        const { rerender } = render(<NasDraftReviewCard view={view} requesterName="Rina Kirana" onSubmit={vi.fn()} />);
        fireEvent.click(screen.getByRole('checkbox'));
        expect(screen.getByRole('checkbox')).toBeChecked();
        rerender(<NasDraftReviewCard view={{ ...view, documentVersion: 2 }} requesterName="Rina Kirana" onSubmit={vi.fn()} />);
        expect(screen.getByRole('checkbox')).not.toBeChecked();
    });

    it('lets a requester who is ICT sign, because the server says the draft is theirs', () => {
        const view = makeView('ICT');
        view.eform!.canSubmitDraft = true;
        render(<NasDraftReviewCard view={view} requesterName="Rina Kirana" onSubmit={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Tanda tangani & kirim' })).toBeInTheDocument();
    });

    it('shows waiting state without signing controls for ICT and creator observer', () => {
        const { rerender } = render(<NasDraftReviewCard view={makeView('ICT')} requesterName="Rina Kirana" onSubmit={vi.fn()} onEdit={vi.fn()} />);
        expect(screen.getByText('Menunggu pemohon memeriksa, TTD, dan mengirim')).toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Tanda tangani & kirim' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Ubah isian' })).toBeInTheDocument();

        rerender(<NasDraftReviewCard view={makeView('OBSERVER')} requesterName="Rina Kirana" onSubmit={vi.fn()} />);
        expect(screen.getByText('Menunggu pemohon memeriksa, TTD, dan mengirim')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Tanda tangani & kirim' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Ubah isian' })).toBeNull();
    });
});
