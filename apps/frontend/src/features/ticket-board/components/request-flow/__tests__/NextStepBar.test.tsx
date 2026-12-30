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

const granted = (ictNote?: string, over: Partial<RequestFlowView> = {}, role: ViewerRoleInFlow = 'REQUESTER') => view('done', role, {
    kind: 'EFORM', hardware: undefined, resolved: { autoCloseAt: null },
    eform: { formType: 'VPN', documentNumber: 'F/1', startDate: '2026-12-01', endDate: '2027-01-31', fields: {}, hasCredentials: true, requiresGm: false, ...(ictNote ? { ictNote } : {}) },
    ...over,
});

describe('NextStepBar: ICT\'s note', () => {
    it.each([
        ['the requester', granted('Pakai jaringan kantor', {}, 'REQUESTER')],
        ['ICT', granted('Pakai jaringan kantor', {}, 'ICT')],
        ['a closed ticket', granted('Pakai jaringan kantor', { resolved: undefined })],
    ])('%s reads a short one at once, without a button to open it', (_name, shown) => {
        render(<NextStepBar view={shown} onAct={vi.fn()} />);
        expect(screen.getByTestId('request-ict-note')).toHaveTextContent('Catatan ICTPakai jaringan kantor');
        expect(screen.queryByRole('button', { name: 'Selengkapnya' })).toBeNull();
    });

    it('one of several lines opens and closes in place, with its line breaks', () => {
        render(<NextStepBar view={granted('Baris satu\nBaris dua')} onAct={vi.fn()} />);
        const more = screen.getByRole('button', { name: 'Selengkapnya' });
        expect(more).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(more);
        expect(screen.getByTestId('request-ict-note')).toHaveClass('is-open');
        expect(screen.getByText(/Baris satu/).textContent).toBe('Baris satu\nBaris dua');
        fireEvent.click(screen.getByRole('button', { name: 'Ringkas' }));
        expect(screen.getByTestId('request-ict-note')).not.toHaveClass('is-open');
    });

    it('one that does not fit on the line can be opened too', () => {
        const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
        render(<NextStepBar view={granted('Satu baris yang sangat panjang')} onAct={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Selengkapnya' })).toBeInTheDocument();
        width.mockRestore();
    });

    it('no row without a note, which is also what an approver or MANAGER gets from the server', () => {
        render(<><NextStepBar view={granted(undefined, {}, 'APPROVER')} onAct={vi.fn()} /><NextStepFloatBar view={granted()} onAct={vi.fn()} onJumpToBar={vi.fn()} /></>);
        expect(screen.queryByText('Catatan ICT')).toBeNull();
    });

    it('the floating bar leads back to it once the bar is scrolled away', () => {
        const onJump = vi.fn();
        render(<NextStepFloatBar view={granted('Pakai jaringan kantor')} onAct={vi.fn()} onJumpToBar={onJump} />);
        fireEvent.click(screen.getByRole('button', { name: 'Catatan ICT' }));
        expect(onJump).toHaveBeenCalled();
    });
});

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

    it('collapses detail by default and expands/collapses secondary actions, and approvers', () => {
        const onAct = vi.fn();
        const onDoc = vi.fn();
        render(
            <NextStepBar
                view={view('appr_mgr', 'REQUESTER', {
                    canCancel: true,
                    approvals: [
                        { role: 'MANAGER', label: 'Atasan langsung', name: 'OEI YOLANDA KOMALASARI', signed: false, signedAt: null },
                    ],
                })}
                onAct={onAct}
                onOpenDocument={onDoc}
            />,
        );
        expect(screen.getByText('Menunggu tanda tangan OEI YOLANDA KOMALASARI (Atasan langsung)')).toBeInTheDocument();
        expect(screen.queryByTestId('request-status-detail')).not.toBeInTheDocument();

        const toggle = screen.getByRole('button', { name: 'Detail' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        fireEvent.click(toggle);

        expect(screen.getByRole('button', { name: 'Tutup' })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByTestId('request-status-detail')).toBeInTheDocument();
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

    it('keeps Serahkan langsung inline beside Usulkan jadwal and shows Jadwal terlewat badge', () => {
        const onAct = vi.fn();
        const stockView = view('schedule', 'ICT', { hardwareSource: 'IT_STOCK' });
        const { unmount } = render(<NextStepBar view={stockView} onAct={onAct} />);
        expect(screen.getByRole('button', { name: 'Usulkan jadwal' })).toBeInTheDocument();
        const directBtn = screen.getByRole('button', { name: 'Serahkan langsung' });
        expect(directBtn).toBeInTheDocument();
        fireEvent.click(directBtn);
        expect(onAct).toHaveBeenCalledWith('directHandover');
        unmount();

        const missedView = view('install', 'ICT', {
            installScheduleMissed: true,
            hardware: {
                requestId: 'hr-1', requestNumber: 'HR-1', division: 'QC', recipients: [], items: [], assets: [],
                schedule: { chosen: 0, status: 'CONFIRMED', technicianId: 't-1', technicianName: 'Budi', slots: [{ start: '2026-12-06T03:00:00Z' }] },
            },
        });
        const { unmount: unmount2 } = render(<NextStepBar view={missedView} onAct={onAct} />);
        expect(screen.getByText('Jadwal terlewat')).toBeInTheDocument();
        unmount2();

        render(<NextStepFloatBar view={stockView} onAct={onAct} />);
        expect(screen.getByRole('button', { name: 'Usulkan jadwal' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Serahkan langsung' })).toBeInTheDocument();
    });

    it('distinguishes E-Form administrative closure from ordinary rejection in NextStepBar and NextStepFloatBar', () => {
        const closedView = view('rejected', 'REQUESTER', {
            kind: 'EFORM',
            hardware: undefined,
            phaseLabel: 'Ditutup tanpa pemberian akses',
            administrativeClosureReason: 'Bukti tanda tangan belum diterima',
        });
        const { unmount } = render(<NextStepBar view={closedView} onAct={vi.fn()} />);
        expect(screen.getByText('Ditutup')).toBeInTheDocument();
        expect(screen.getByText('Ditutup tanpa pemberian akses')).toBeInTheDocument();
        expect(screen.queryByText('Ditolak')).not.toBeInTheDocument();
        expect(screen.queryByText('Permintaan ditolak')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Detail' }));
        expect(screen.getByText(/Bukti tanda tangan belum diterima/)).toBeInTheDocument();
        unmount();

        const { unmount: unmountFloat } = render(<NextStepFloatBar view={closedView} onAct={vi.fn()} />);
        expect(screen.getByText('Ditutup')).toBeInTheDocument();
        expect(screen.getByText('Ditutup tanpa pemberian akses')).toBeInTheDocument();
        expect(screen.queryByText('Ditolak')).not.toBeInTheDocument();
        unmountFloat();

        const rejectedView = view('rejected', 'REQUESTER', { kind: 'EFORM', hardware: undefined, phaseLabel: 'Ditolak' });
        render(<NextStepBar view={rejectedView} onAct={vi.fn()} />);
        expect(screen.getByText('Ditolak')).toBeInTheDocument();
        expect(screen.getByText('Permintaan ditolak')).toBeInTheDocument();
    });
});

describe('ProgressCard', () => {
    it.each([
        ['Bukti belum diterima', 'Ditutup tanpa pemberian akses'],
        [undefined, 'Ditolak'],
    ])('distinguishes the terminal label when the closure reason is %s', (administrativeClosureReason, label) => {
        const request = { ...view('rejected', 'ICT', { kind: 'EFORM', hardware: undefined }), administrativeClosureReason };
        render(<ProgressCard view={request} />);
        expect(screen.getByText(label, { selector: '.r' })).toBeInTheDocument();
        if (administrativeClosureReason) {
            expect(screen.getByText(administrativeClosureReason)).toBeInTheDocument();
            expect(screen.queryByText('Akses aktif')).not.toBeInTheDocument();
        }
    });

    it('hides Akses aktif in ProgressCard for PAPER_UPLOAD administrative closure', () => {
        render(<ProgressCard view={view('rejected', 'ICT', {
            kind: 'EFORM',
            hardware: undefined,
            administrativeClosureReason: 'Pemohon belum unggah TTD',
            eform: {
                formType: 'VPN', documentNumber: 'F/01', startDate: '2026-12-01', endDate: null,
                approvalMode: 'PAPER_UPLOAD', fields: {}, hasCredentials: false, requiresGm: true,
            },
        })} />);
        expect(screen.getByText('Ditutup tanpa pemberian akses', { selector: '.r' })).toBeInTheDocument();
        expect(screen.getByText('Pemohon belum unggah TTD')).toBeInTheDocument();
        expect(screen.queryByText('Akses aktif')).not.toBeInTheDocument();
    });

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
