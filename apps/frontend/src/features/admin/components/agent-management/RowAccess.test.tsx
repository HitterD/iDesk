import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { PermissionPreset } from '@/hooks/usePermissions';
import type { User } from '@/types/admin.types';
import { UnifiedUserTable } from './UnifiedUserTable';
import { useAccessChange } from './useAccessChange';

vi.mock('@/lib/api', () => ({ default: { patch: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null, PresenceBadge: () => null }));
interface ToastOptions { action: { label: string; onClick: () => void } }
const toastSuccess = vi.fn<(message: string, options?: ToastOptions) => void>();
const toastError = vi.fn<(message: string) => void>();
vi.mock('sonner', () => ({
    toast: { success: (message: string, options?: ToastOptions) => toastSuccess(message, options), error: (message: string) => toastError(message) },
}));

const preset = (id: string, name: string, targetRole: PermissionPreset['targetRole'], pageAccess: Record<string, boolean>): PermissionPreset =>
    ({ id, name, targetRole, pageAccess, permissions: {}, isDefault: false, sortOrder: 0 });
const PRESETS = [
    preset('p-user', 'User', 'USER', { my_dashboard: true }),
    preset('p-agent', 'Agent', 'AGENT', { dashboard: true, tickets: true }),
    preset('p-oracle', 'Agent Oracle', 'AGENT', { dashboard: true, oracle_k2_tickets: true }),
    preset('p-admin', 'Admin', 'ADMIN', { dashboard: true, audit_logs: true }),
];
const person = (over: Partial<User>): User => ({
    id: 'u-1', fullName: 'CONTOH SATU', email: 'satu@x.test', employeeId: '0001', role: 'USER', createdAt: '2026-01-01',
    appliedPresetId: 'p-user', appliedPresetName: 'User', ...over,
});

const onManagePresets = vi.fn();
function Harness({ users, selectedIds = [] }: { users: User[]; selectedIds?: string[] }) {
    const { savingIds, changeRole, changePreset } = useAccessChange();
    return (
        <UnifiedUserTable users={users} onOpen={vi.fn()} searchQuery="" onEdit={vi.fn()} onDelete={vi.fn()} onSetActive={vi.fn()} onResetPassword={vi.fn()}
            selectedIds={new Set(selectedIds)} onToggleSelection={vi.fn()} onSelectAll={vi.fn()} sort="fullName" sortDirection="ASC" onSort={vi.fn()}
            access={{ presets: PRESETS, currentUserId: 'me', savingIds, onChangeRole: changeRole, onChangePreset: changePreset, onManagePresets }} />
    );
}
const show = (users: User[], selectedIds?: string[]) =>
    render(<QueryClientProvider client={new QueryClient()}><Harness users={users} selectedIds={selectedIds} /></QueryClientProvider>);
const openRole = (name = 'CONTOH SATU') => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Role ${name}`) }));
const openPreset = (name = 'CONTOH SATU') => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Preset ${name}`) }));
const pick = (option: RegExp) => fireEvent.click(screen.getByRole('option', { name: option }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.patch).mockResolvedValue({ data: {} });
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    vi.mocked(api.delete).mockResolvedValue({ data: {} });
});

describe('role on the row', () => {
    it('shows what changes first and saves only after the confirmation', async () => {
        show([person({})]);
        openRole();
        pick(/^Agent Oracle/);
        const panel = screen.getByRole('dialog');
        expect(within(panel).getByText('CONTOH SATU · NIK 0001')).toBeInTheDocument();
        expect(within(panel).getByText('Dashboard, Tiket Oracle K2')).toBeInTheDocument();
        expect(within(panel).getByText('Dashboard Saya')).toBeInTheDocument();
        expect(within(panel).getByText(/perlu login lagi/)).toBeInTheDocument();
        expect(api.patch).not.toHaveBeenCalled();
        fireEvent.click(within(panel).getByRole('button', { name: 'Ganti role' }));
        await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/users/u-1/role', { role: 'AGENT_ORACLE' }));
        await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('CONTOH SATU sekarang Agent Oracle, preset Agent Oracle.', expect.anything()));
    });

    it('undo restores the role together with the preset the user had', async () => {
        show([person({ role: 'AGENT', appliedPresetId: 'p-oracle', appliedPresetName: 'Agent Oracle' })]);
        openRole();
        pick(/^User/);
        fireEvent.click(screen.getByRole('button', { name: 'Ganti role' }));
        await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
        toastSuccess.mock.calls[0][1]?.action.onClick();
        await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/users/u-1/role', { role: 'AGENT', presetId: 'p-oracle' }));
        await waitFor(() => expect(toastSuccess).toHaveBeenLastCalledWith('CONTOH SATU kembali menjadi Agent.', undefined));
    });

    it('warns before making someone an Admin and puts focus on the way back', () => {
        show([person({})]);
        openRole();
        pick(/^Admin\s*Akses penuh/);
        expect(screen.getByText(/menghapus data dan mengubah akses semua orang/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kembali' })).toHaveFocus();
        fireEvent.click(screen.getByRole('button', { name: 'Kembali' }));
        expect(screen.getByRole('option', { name: /^Agent Oracle/ })).toBeInTheDocument();
        expect(api.patch).not.toHaveBeenCalled();
    });

    it('locks the role of your own account', () => {
        show([person({ id: 'me', role: 'ADMIN' })]);
        expect(screen.queryByRole('button', { name: /^Role CONTOH SATU/ })).toBeNull();
        expect(screen.getByText(/akunmu sendiri/)).toBeInTheDocument();
    });

    it('says why saving failed and offers no undo', async () => {
        vi.mocked(api.patch).mockRejectedValue({ response: { data: { message: 'Role tidak dikenal' } } });
        show([person({})]);
        openRole();
        pick(/^Manager/);
        fireEvent.click(screen.getByRole('button', { name: 'Ganti role' }));
        await waitFor(() => expect(toastError).toHaveBeenCalledWith('Role tidak dikenal'));
        expect(toastSuccess).not.toHaveBeenCalled();
    });

    it('says that a pick reaches this row only while more rows are checked', () => {
        show([person({}), person({ id: 'u-2', fullName: 'CONTOH DUA' }), person({ id: 'u-3', fullName: 'CONTOH TIGA' })], ['u-1', 'u-2']);
        openRole();
        expect(screen.getByText(/^Hanya mengganti CONTOH SATU/)).toBeInTheDocument();
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        openRole('CONTOH TIGA');
        expect(screen.queryByText(/^Hanya mengganti/)).toBeNull();
    });
});

describe('preset on the row', () => {
    const agent = person({ role: 'AGENT', appliedPresetId: 'p-agent', appliedPresetName: 'Agent' });

    it('offers the presets of that role and saves with one click, with undo', async () => {
        show([agent]);
        openPreset();
        expect(screen.getAllByRole('option')).toHaveLength(2);
        pick(/^Agent Oracle/);
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/permissions/users/u-1/preset/p-oracle'));
        await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
        toastSuccess.mock.calls[0][1]?.action.onClick();
        await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/permissions/users/u-1/preset/p-agent'));
    });

    it('undo takes the preset off again when there was none', async () => {
        show([{ ...agent, appliedPresetId: null, appliedPresetName: null }]);
        openPreset();
        pick(/^Agent Oracle/);
        await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
        toastSuccess.mock.calls[0][1]?.action.onClick();
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/permissions/users/u-1/preset'));
    });

    it('marks a preset that belongs to another role', () => {
        show([{ ...agent, appliedPresetId: 'p-user', appliedPresetName: 'User' }]);
        expect(screen.getByRole('button', { name: /tidak cocok dengan role/ })).toBeInTheDocument();
        openPreset();
        expect(screen.getByText(/bukan untuk role Agent/)).toBeInTheDocument();
    });

    it('opens Manage Presets from the panel', () => {
        show([agent]);
        openPreset();
        fireEvent.click(screen.getByRole('button', { name: 'Manage Presets' }));
        expect(onManagePresets).toHaveBeenCalled();
    });
});
