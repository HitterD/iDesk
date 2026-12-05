import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlowPhase, RequestFlowView, ViewerRoleInFlow } from '../flowTypes';
import { NextStepBar, NextStepFloatBar } from '../NextStepBar';
import { ProgressCard } from '../ProgressCard';

afterEach(cleanup);

function view(phase: FlowPhase, role: ViewerRoleInFlow, over: Partial<RequestFlowView> = {}): RequestFlowView {
    return {
        kind: 'HARDWARE', phase, phaseLabel: '', route: 'MANAGER', managerId: 'm', gmId: null, hardwareSource: 'NON_BUDGET', returnedReason: null,
        rescheduleCount: 0, documentVersion: 1, revisions: [], viewerRoleInFlow: role,
        hardware: { requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], schedule: null, assets: [] },
        ...over,
    };
}

describe('NextStepBar', () => {
    it('IT review: says it is the viewer\'s turn and offers exactly one primary button', () => {
        const onAct = vi.fn();
        render(<NextStepBar view={view('review', 'ICT')} onAct={onAct} />);
        expect(screen.getByText('Giliran Anda')).toBeInTheDocument();
        const primary = screen.getByRole('button', { name: 'Tinjau sekarang' });
        fireEvent.click(primary);
        expect(onAct).toHaveBeenCalledWith('review');
        expect(document.querySelectorAll('[data-primary="true"]')).toHaveLength(1);
    });

    it('collapses detail by default and expands/collapses secondary actions, approvers, and warnings', () => {
        const onAct = vi.fn();
        const onDoc = vi.fn();
        render(
            <NextStepBar
                view={view('appr_mgr', 'REQUESTER', {
                    approvals: [
                        { role: 'MANAGER', label: 'Atasan langsung', name: 'OEI YOLANDA KOMALASARI', signed: false, signedAt: null },
                    ],
                })}
                onAct={onAct}
                onOpenDocument={onDoc}
                paperUploadWarning="Cetak form lalu unggah di sini."
            />,
        );
        expect(screen.getByText('Menunggu tanda tangan OEI YOLANDA KOMALASARI (Atasan langsung)')).toBeInTheDocument();
        expect(screen.queryByTestId('request-status-detail')).not.toBeInTheDocument();

        const toggle = screen.getByRole('button', { name: 'Detail' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(toggle);

        expect(screen.getByRole('button', { name: 'Tutup' })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByTestId('request-status-detail')).toBeInTheDocument();
        expect(screen.getByText(/Form belum ditandatangani\./)).toBeInTheDocument();
        expect(screen.getByRole('list', { name: 'Status persetujuan' })).toHaveTextContent('OEI YOLANDA KOMALASARI');

        fireEvent.click(screen.getByRole('button', { name: /Lihat dokumen v1/ }));
        expect(onDoc).toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Batalkan permintaan' }));
        expect(onAct).toHaveBeenCalledWith('cancelReq');

        fireEvent.click(screen.getByRole('button', { name: 'Tutup' }));
        expect(screen.queryByTestId('request-status-detail')).not.toBeInTheDocument();
    });

    it('someone whose turn it is not sees the stage chip and no primary button', () => {
        render(<NextStepBar view={view('procure', 'REQUESTER')} onAct={vi.fn()} />);
        expect(screen.getByText('Tahap 3/5')).toBeInTheDocument();
        expect(document.querySelectorAll('[data-primary="true"]')).toHaveLength(0);
    });

    it('shows which stage of the request this is when expanded', () => {
        render(<NextStepBar view={view('procure', 'ICT')} onAct={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Detail' }));
        expect(screen.getByText(/Tahap 3\/5 · Pengadaan barang/)).toBeInTheDocument();
    });

    it('keeps primary and parallel secondary CTA inline on the slim bar and inside NextStepFloatBar', () => {
        const onAct = vi.fn();
        const onJump = vi.fn();
        const confirmView = view('confirm', 'REQUESTER');
        const { unmount } = render(<NextStepBar view={confirmView} onAct={onAct} />);
        expect(screen.getByRole('button', { name: 'Ya, sudah berfungsi' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Ada kendala' })).toBeInTheDocument();
        unmount();

        render(<NextStepFloatBar view={confirmView} onAct={onAct} onJumpToBar={onJump} />);
        expect(screen.getByTestId('request-status-float')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Ya, sudah berfungsi' }));
        expect(onAct).toHaveBeenCalledWith('confirm');
        fireEvent.click(screen.getByRole('button', { name: 'Ada kendala' }));
        expect(onAct).toHaveBeenCalledWith('reportIssue');
        fireEvent.click(screen.getByRole('button', { name: 'Lihat status lengkap di atas' }));
        expect(onJump).toHaveBeenCalledTimes(1);
    });
});

describe('ProgressCard', () => {
    it('lists the stages, opens the current one and marks it "Sekarang"', () => {
        render(<ProgressCard view={view('procure', 'ICT')} />);
        expect(screen.getByText('Tahap 3 dari 5')).toBeInTheDocument();
        expect(screen.getByText('Sekarang')).toBeInTheDocument();
        expect(screen.getByText('Keputusan pengadaan')).toBeInTheDocument();
        // A future stage shows only its summary line, not its sub-steps.
        expect(screen.queryByText('Jadwal disepakati')).toBeNull();
    });

    it('says "Selesai" once the request is done', () => {
        render(<ProgressCard view={view('done', 'ICT')} />);
        expect(screen.getByText('Selesai', { selector: '.r' })).toBeInTheDocument();
    });
});
