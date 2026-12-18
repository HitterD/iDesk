import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import api from '@/lib/api';
import { HrisAccountCheckDialog, deactivationLabel, type HrisAccountCheck } from '../HrisAccountCheckDialog';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(() => Promise.resolve({ data: { success: true, updated: 1 } })),
    },
}));

const CHECK: HrisAccountCheck = {
    activeEmployees: 120,
    reactivationCandidates: [
        { id: 'u1', fullName: 'Ana Putri', email: 'ana@example.com', employeeId: '00000024', deactivatedAt: null, deactivationReason: null },
        { id: 'u2', fullName: 'Budi Santoso', email: 'budi@example.com', employeeId: '00000025', deactivatedAt: '2026-12-16T20:00:00.000Z', deactivationReason: 'HRIS_DEPARTED' },
    ],
    missingFromHris: [
        { id: 'u3', fullName: 'Citra Dewi', email: 'citra@example.com', employeeId: 'X-77' },
    ],
    errors: [],
};

const renderDialog = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={qc}>
            <HrisAccountCheckDialog isOpen={true} onClose={vi.fn()} />
        </QueryClientProvider>,
    );
};

describe('HrisAccountCheckDialog', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockReset();
        vi.mocked(api.post).mockClear();
    });

    it('lists both groups and switches back on only the accounts the admin picks', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: CHECK });
        renderDialog();

        expect(await screen.findByText('Ana Putri')).toBeInTheDocument();
        expect(screen.getByText(/Nonaktif di iDesk, masih aktif di HRIS \(2\)/)).toBeInTheDocument();
        expect(screen.getByText(/Aktif di iDesk, tidak ada di HRIS \(1\)/)).toBeInTheDocument();
        expect(screen.getByText('Citra Dewi')).toBeInTheDocument();

        const submit = screen.getByRole('button', { name: /Aktifkan akun/ });
        expect(submit).toBeDisabled();

        await userEvent.click(screen.getByRole('checkbox', { name: 'Pilih Budi Santoso' }));
        await userEvent.click(screen.getByRole('button', { name: 'Aktifkan 1 akun' }));

        expect(api.post).toHaveBeenCalledWith('/users/bulk-status', { userIds: ['u2'], isActive: true });
    });

    it('compares nothing when the HRIS roster is incomplete', async () => {
        vi.mocked(api.get).mockResolvedValue({
            data: { activeEmployees: 0, reactivationCandidates: [], missingFromHris: [], errors: ['aborted: roster truncated (10/20)'] },
        });
        renderDialog();

        expect(await screen.findByText(/Data HRIS tidak lengkap/)).toBeInTheDocument();
        expect(screen.getByText('aborted: roster truncated (10/20)')).toBeInTheDocument();
    });

    it('says who switched an account off, or that it was not recorded', () => {
        expect(deactivationLabel(CHECK.reactivationCandidates[0])).toBe('Tidak tercatat');
        expect(deactivationLabel(CHECK.reactivationCandidates[1])).toMatch(/^Sinkron HRIS \(tanggal keluar\), 1[67] Desember 2026$/);
    });
});
