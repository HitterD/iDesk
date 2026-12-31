import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { EditUserDialog } from '../EditUserDialog';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(async () => ({ data: [] })), patch: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
const LEVELS: Record<string, string> = { 'GENERAL MANAGER': 'OPTIONAL', 'FINANCIAL MANAGER': 'GM_ONLY' };
/** The server's answer: only a clear title on an account with a NIK counts. */
const answer = async (url: string, options?: { params?: { jobTitle: string; hasNik: boolean } }) => ({
    data: url.includes('signer-policy') ? { policy: (options?.params?.hasNik && LEVELS[options.params.jobTitle]) || 'STANDARD', unknownFields: options?.params?.jobTitle === 'COFFEE SHOP DIRECTOR' ? ['COFFEE', 'SHOP'] : [] } : [],
});
beforeEach(() => { vi.mocked(api.get).mockImplementation(answer as never); });
const PRESETS = [
    { id: 'p-user', name: 'User', targetRole: 'USER' },
    { id: 'p-agent', name: 'Agent', targetRole: 'AGENT' },
    { id: 'p-oracle', name: 'Agent Oracle', targetRole: 'AGENT' },
];
vi.mock('@/hooks/usePermissions', () => ({ usePermissionPresets: () => ({ data: PRESETS }) }));
afterEach(cleanup);

const USER = { id: 'u-1', fullName: 'CONTOH PENGGUNA', email: 'contoh@x.test', role: 'USER' as const };
const open = (user: Parameters<typeof EditUserDialog>[0]['user']) =>
    render(<QueryClientProvider client={new QueryClient()}><EditUserDialog isOpen onClose={vi.fn()} user={user} /></QueryClientProvider>);

it('an admin sets which signers the e-forms of this account need', async () => {
    open(USER);
    const field = screen.getByLabelText('TTD E-Form');
    expect(field).toHaveValue('AUTO');
    expect(Array.from((field as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Otomatis', 'Atasan dan GM wajib', 'Cukup GM', 'Opsional']);
    fireEvent.change(field, { target: { value: 'GM_ONLY' } });
    expect(field).toHaveAccessibleDescription(/Form VPN: GM wajib, atasan opsional/);
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/users/u-1', expect.objectContaining({ eformSignerMode: 'GM_ONLY' })));
});

it('shows the choice that is stored', () => {
    open({ ...USER, eformSignerMode: 'OPTIONAL' });
    expect(screen.getByLabelText('TTD E-Form')).toHaveValue('OPTIONAL');
});

it('says what "Otomatis" comes down to, also while the job title is being changed', async () => {
    open({ ...USER, employeeId: '1', jobTitle: 'FINANCIAL MANAGEMENT' });
    expect(await screen.findByText('Otomatis: Atasan dan GM wajib.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Support Agent'), { target: { value: 'FINANCIAL MANAGER' } });
    expect(await screen.findByText('Otomatis: form VPN wajib GM, atasan opsional.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. Support Agent'), { target: { value: 'GENERAL MANAGER' } });
    expect(await screen.findByText('Otomatis: Atasan dan GM opsional.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('e.g. EMP001'), { target: { value: '' } });
    expect(await screen.findByText(/Tanpa Employee ID/)).toBeInTheDocument();
});

it('explains a GM or director title with an unknown field, and what to choose', async () => {
    open({ ...USER, employeeId: '1', jobTitle: 'COFFEE SHOP DIRECTOR' });
    expect(await screen.findByText(/"COFFEE SHOP" tidak dikenal sebagai bidang. Kalau memang GM ke atas, pilih "Opsional"/)).toBeInTheDocument();
});

it('says that a new role brings its own preset, and leaves the choice to the server', async () => {
    open(USER);
    fireEvent.change(screen.getByDisplayValue('User'), { target: { value: 'AGENT_ORACLE' } });
    expect(screen.getByText('Preset ikut menjadi Agent Oracle. User perlu login lagi.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/users/u-1', expect.objectContaining({ role: 'AGENT_ORACLE' })));
    expect(vi.mocked(api.patch).mock.lastCall?.[1]).not.toHaveProperty('presetId');
});

it('keeps the preset that was applied here for the new role', async () => {
    open(USER);
    fireEvent.change(screen.getByDisplayValue('User'), { target: { value: 'AGENT' } });
    fireEvent.change(screen.getByDisplayValue('Select a preset...'), { target: { value: 'p-oracle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Preset Agent Oracle tetap dipakai. User perlu login lagi.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/users/u-1', expect.objectContaining({ role: 'AGENT', presetId: 'p-oracle' })));
});
