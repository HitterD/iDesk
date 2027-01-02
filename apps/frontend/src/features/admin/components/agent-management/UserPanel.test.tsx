import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { Site, User } from '@/types/admin.types';
import { UserPanel } from './UserPanel';
import { useUserPanel } from './useUserPanel';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
const toastInfo = vi.fn();
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: (message: string) => toastInfo(message) } }));

const LEVELS: Record<string, string> = { 'GENERAL MANAGER': 'OPTIONAL', 'FINANCIAL MANAGER': 'GM_ONLY' };
interface PreviewOptions { params?: { jobTitle: string; hasNik: boolean } }
/** The server's answer: only a clear title on an account with a NIK counts. */
const answer = async (url: string, options?: PreviewOptions) => {
    if (url.includes('signer-policy')) {
        const title = options?.params?.jobTitle ?? '';
        return { data: { policy: (options?.params?.hasNik && LEVELS[title]) || 'STANDARD', unknownFields: title === 'COFFEE SHOP DIRECTOR' ? ['COFFEE', 'SHOP'] : [] } };
    }
    if (url === '/departments') return { data: [{ id: 'd-1', name: 'ICT' }, { id: 'd-2', name: 'Finance' }] };
    return { data: { data: [] } };
};

const preset = (id: string, name: string, targetRole: PermissionPreset['targetRole'], pageAccess: Record<string, boolean>): PermissionPreset =>
    ({ id, name, targetRole, pageAccess, permissions: {}, isDefault: false, sortOrder: 0 });
const PRESETS = [
    preset('p-user', 'User', 'USER', { my_dashboard: true }),
    preset('p-agent', 'Agent', 'AGENT', { dashboard: true, tickets: true }),
];
const SITES = [{ id: 's-1', code: 'AAA', name: 'Site A' }, { id: 's-2', code: 'BBB', name: 'Site B' }] as Site[];
const person = (over: Partial<User> = {}): User => ({
    id: 'u-1', fullName: 'CONTOH SATU', email: 'satu@x.test', employeeId: '0001', role: 'USER', createdAt: '2026-01-01', isActive: true,
    site: SITES[0], department: { id: 'd-1', name: 'ICT' }, appliedPresetId: 'p-user', appliedPresetName: 'User', ...over,
});

const actions = { onResetPassword: vi.fn(), onSetActive: vi.fn(), onDelete: vi.fn() };
function Harness({ users, isAdmin }: { users: User[]; isAdmin: boolean }) {
    const panel = useUserPanel(users);
    return (
        <>
            {users.map((user) => <button key={user.id} type="button" data-open-user={user.id} onClick={() => panel.open(user)}>{`Buka ${user.fullName}`}</button>)}
            {panel.user && (
                <UserPanel user={panel.user} isEditing={panel.isEditing} onEditingChange={panel.setEditing} onHasChanges={panel.onHasChanges}
                    onSaved={panel.showSaved} onClose={panel.close} sites={SITES} {...actions}
                    access={isAdmin ? { presets: PRESETS, currentUserId: 'me', savingIds: new Set(), onChangeRole: vi.fn(), onChangePreset: vi.fn(), onManagePresets: vi.fn() } : undefined} />
            )}
        </>
    );
}
const show = async (users: User[], isAdmin = true) => {
    render(
        <MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness users={users} isAdmin={isAdmin} /></QueryClientProvider></MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: `Buka ${users[0].fullName}` }));
    return screen.getByRole('dialog', { name: users[0].fullName });
};
const edit = () => userEvent.click(screen.getByRole('button', { name: 'Edit profil' }));
const retype = async (label: string, value: string) => {
    await userEvent.clear(screen.getByLabelText(label));
    if (value) await userEvent.type(screen.getByLabelText(label), value);
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockImplementation(answer as never);
    vi.mocked(api.patch).mockResolvedValue({ data: {} });
});

describe('UserPanel', () => {
    it('shows what the account may open and the way to its history', async () => {
        const panel = await show([person({ role: 'AGENT' })]);
        expect(within(panel).getByText('Bisa membuka 1 halaman:')).toBeInTheDocument();
        expect(within(panel).getByText('Dashboard Saya')).toBeInTheDocument();
        expect(within(panel).getByText(/Preset ini bukan untuk role Agent/)).toBeInTheDocument();
        expect(within(panel).getByRole('link', { name: 'Riwayat perubahan di Audit Logs' })).toHaveAttribute('href', '/audit-logs?entityId=u-1');
        expect(within(panel).getByRole('heading', { name: 'CONTOH SATU' })).toHaveFocus();
    });

    it('closes with Escape and goes back to the name that opened it', async () => {
        await show([person()]);
        await userEvent.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Buka CONTOH SATU' })).toHaveFocus());
    });

    it('stays open while another account in the list is clicked, and shows that one', async () => {
        await show([person(), person({ id: 'u-2', fullName: 'CONTOH DUA' })]);
        await userEvent.click(screen.getByRole('button', { name: 'Buka CONTOH DUA' }));
        expect(screen.getByRole('dialog', { name: 'CONTOH DUA' })).toBeInTheDocument();
    });

    it('offers no deactivate or delete on your own account', async () => {
        const panel = await show([person({ id: 'me' })]);
        expect(within(panel).queryByRole('button', { name: 'Nonaktifkan' })).toBeNull();
        expect(within(panel).queryByRole('button', { name: /Hapus permanen/ })).toBeNull();
    });

    it('only shows the account to someone who is not an admin', async () => {
        const panel = await show([person()], false);
        expect(within(panel).queryByRole('button', { name: 'Edit profil' })).toBeNull();
        expect(within(panel).queryByRole('button', { name: 'Nonaktifkan' })).toBeNull();
        expect(within(panel).getByRole('button', { name: 'Reset password' })).toBeInTheDocument();
    });

    it('sends only the fields that changed, and never the role', async () => {
        await show([person()]);
        await edit();
        expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
        await retype('Nama', 'CONTOH BARU');
        await retype('NIK', '');
        await userEvent.selectOptions(screen.getByLabelText('Site'), 's-2');
        expect(screen.getByText('3 isian diubah')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/users/u-1', { fullName: 'CONTOH BARU', employeeId: null, siteId: 's-2' }));
        expect(await screen.findByRole('button', { name: 'Edit profil' })).toBeInTheDocument();
    });

    it('refuses an incomplete email and says what is missing', async () => {
        await show([person()]);
        await edit();
        await retype('Email', 'contoh@');
        expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(/Tulis email lengkap/);
        expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
    });

    it('keeps unsaved changes when the panel is closed or another account is clicked', async () => {
        await show([person(), person({ id: 'u-2', fullName: 'CONTOH DUA' })]);
        await edit();
        await retype('Telepon', '0800');
        await userEvent.keyboard('{Escape}');
        await userEvent.click(screen.getByRole('button', { name: 'Buka CONTOH DUA' }));
        expect(toastInfo).toHaveBeenCalledTimes(2);
        expect(screen.getByLabelText('Telepon')).toHaveValue('0800');
        await userEvent.click(screen.getByRole('button', { name: 'Batal' }));
        await userEvent.click(screen.getByRole('button', { name: 'Buka CONTOH DUA' }));
        expect(screen.getByRole('dialog', { name: 'CONTOH DUA' })).toBeInTheDocument();
    });
});

describe('TTD E-Form', () => {
    it('an admin sets which signers the e-forms of this account need', async () => {
        await show([person()]);
        await edit();
        const field = screen.getByLabelText('TTD E-Form');
        expect(field).toHaveValue('AUTO');
        expect(Array.from((field as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Otomatis', 'Atasan dan GM wajib', 'Cukup GM', 'Opsional']);
        await userEvent.selectOptions(field, 'GM_ONLY');
        expect(field).toHaveAccessibleDescription(/Form VPN: GM wajib, atasan opsional/);
        await userEvent.click(screen.getByRole('button', { name: 'Simpan' }));
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/users/u-1', { eformSignerMode: 'GM_ONLY' }));
    });

    it('shows the choice that is stored', async () => {
        const panel = await show([person({ eformSignerMode: 'OPTIONAL' })]);
        expect(within(panel).getByText('Atasan dan GM opsional')).toBeInTheDocument();
    });

    it('says what "Otomatis" comes down to, also while the job title is being changed', async () => {
        await show([person({ jobTitle: 'FINANCIAL MANAGEMENT' })]);
        await edit();
        expect(await screen.findByText('Otomatis: Atasan dan GM wajib.')).toBeInTheDocument();
        await retype('Jabatan', 'FINANCIAL MANAGER');
        expect(await screen.findByText('Otomatis: form VPN wajib GM, atasan opsional.')).toBeInTheDocument();
        await retype('Jabatan', 'GENERAL MANAGER');
        expect(await screen.findByText('Otomatis: Atasan dan GM opsional.')).toBeInTheDocument();
        await retype('NIK', '');
        expect(await screen.findByText(/Tanpa NIK, jabatan tidak dipakai/)).toBeInTheDocument();
    });

    it('explains a GM or director title with an unknown field, and what to choose', async () => {
        await show([person({ jobTitle: 'COFFEE SHOP DIRECTOR' })]);
        await edit();
        expect(await screen.findByText(/"COFFEE SHOP" tidak dikenal sebagai bidang. Kalau memang GM ke atas, pilih "Opsional"/)).toBeInTheDocument();
    });
});
