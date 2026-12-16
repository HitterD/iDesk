import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { ProfileSettingsForm, buildWrongDataReport, type ProfileUser } from '../ProfileSettingsForm';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => ({ updateUser: vi.fn() }) }));
vi.mock('@/components/ui/UserAvatar', () => ({ UserAvatar: () => <span>avatar</span> }));
vi.mock('../ChangeEmailDialog', () => ({ ChangeEmailDialog: () => null }));

const hrisUser: ProfileUser = {
    fullName: 'Budi Santoso', email: 'budi@example.com', role: 'AGENT', employeeId: '12345',
    jobTitle: 'Staff IT', phoneNumber: '0812', departmentId: 'd1',
};
const manualUser: ProfileUser = { ...hrisUser, employeeId: null };

const TicketPage = () => {
    const { state } = useLocation();
    return <pre data-testid="prefill">{JSON.stringify((state as { prefill?: unknown } | null)?.prefill)}</pre>;
};

function renderForm(user: ProfileUser) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={['/settings/profile']}>
                <Routes>
                    <Route path="/settings/profile" element={<ProfileSettingsForm user={user} />} />
                    <Route path="/tickets/create" element={<TicketPage />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

describe('ProfileSettingsForm', () => {
    beforeEach(() => {
        vi.mocked(api.get).mockResolvedValue({ data: [{ id: 'd1', name: 'Teknologi Informasi', code: 'IT' }] });
        vi.mocked(api.patch).mockReset();
    });

    it('shows HRIS data as text for accounts with a NIK, and keeps phone editable', async () => {
        renderForm(hrisUser);
        expect(screen.getByText('12345')).toBeInTheDocument();
        expect(screen.queryByLabelText('Nama lengkap')).not.toBeInTheDocument();
        expect(screen.getByText('Staff IT')).toBeInTheDocument();
        expect(await screen.findByText('Teknologi Informasi (IT)')).toBeInTheDocument();
        expect(screen.getByLabelText('Nomor telepon')).toHaveValue('0812');
        expect(screen.getByRole('button', { name: /Laporkan data salah/ })).toBeInTheDocument();
    });

    it('sends only the phone number when an HRIS account saves', async () => {
        vi.mocked(api.patch).mockResolvedValue({ data: hrisUser });
        renderForm(hrisUser);
        expect(screen.queryByText('Ada perubahan yang belum disimpan')).not.toBeInTheDocument();
        const phone = screen.getByLabelText('Nomor telepon');
        await userEvent.clear(phone);
        await userEvent.type(phone, '0813');
        expect(screen.getByText('Ada perubahan yang belum disimpan')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Simpan profil' }));
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/users/me', { phoneNumber: '0813' }));
    });

    it('lets accounts without a NIK edit everything', async () => {
        renderForm(manualUser);
        expect(screen.getByText('Belum terhubung ke HRIS')).toBeInTheDocument();
        expect(screen.getByLabelText('Nama lengkap')).toHaveValue('Budi Santoso');
        expect(screen.getByLabelText('Jabatan')).toHaveValue('Staff IT');
        expect(screen.queryByRole('button', { name: /Laporkan data salah/ })).not.toBeInTheDocument();
    });

    it('cancel puts the form back and hides the save bar', async () => {
        renderForm(manualUser);
        const name = screen.getByLabelText('Nama lengkap');
        await userEvent.type(name, ' Jr');
        await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
        expect(name).toHaveValue('Budi Santoso');
        expect(screen.queryByText('Ada perubahan yang belum disimpan')).not.toBeInTheDocument();
    });

    it('opens an IT ticket prefilled with the current HRIS data', async () => {
        renderForm(hrisUser);
        await screen.findByText('Teknologi Informasi (IT)');
        await userEvent.click(screen.getByRole('button', { name: /Laporkan data salah/ }));
        const prefill = JSON.parse(screen.getByTestId('prefill').textContent || '{}');
        expect(prefill.title).toBe('Perbaikan data profil: Budi Santoso (NIK 12345)');
        expect(prefill.description).toContain('- Departemen: Teknologi Informasi (IT)');
    });
});

describe('buildWrongDataReport', () => {
    it('lists the current data and leaves room for the correct data', () => {
        const report = buildWrongDataReport(hrisUser, 'IT');
        expect(report.category).toBe('GENERAL');
        expect(report.description).toContain('- NIK: 12345');
        expect(report.description).toContain('- Jabatan: Staff IT');
        expect(report.description).toContain('Data yang benar:');
    });

    it('uses a dash for missing values', () => {
        const report = buildWrongDataReport({ fullName: 'Ani', employeeId: '9' }, '');
        expect(report.description).toContain('- Departemen: -');
        expect(report.description).toContain('- Jabatan: -');
    });
});
