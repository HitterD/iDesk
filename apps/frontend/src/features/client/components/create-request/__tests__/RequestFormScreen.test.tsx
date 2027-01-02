import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import { RequestFormScreen } from '../RequestFormScreen';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
const auth = { user: { id: 'u-1', role: 'USER', fullName: 'Leony' } };
vi.mock('@/stores/useAuth', () => ({ useAuth: () => auth }));
vi.mock('@/components/ui/SignaturePad', () => ({
    SignaturePad: ({ onSave }: { onSave: (dataUrl: string) => void }) => <button type="button" onClick={() => onSave('data:image/png;base64,AAAA')}>Simpan tanda tangan</button>,
}));
vi.mock('@/features/request-center/components/eform/ManagerSelector', () => ({ ManagerSelector: () => <div>pilih atasan</div> }));
const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));

afterEach(cleanup);
beforeEach(() => {
    localStorage.clear(); navigate.mockReset();
    vi.mocked(api.get).mockImplementation(async (url: string) => ({
        data: url === '/hardware-requests/catalog' ? { data: [{ id: 'c-1', code: 'LAP', name: 'Laptop Standar', category: 'LAPTOP', requiredFields: [] }] } : { department: { name: 'QC' } },
    }));
    vi.mocked(api.post).mockResolvedValue({ data: { ticketId: 't-9', ticketNumber: '221126-QC-0001' } });
});

function renderScreen() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><RequestFormScreen type="hardware" onBack={vi.fn()} renewFrom={null} /></QueryClientProvider>);
}

async function submit() {
    const listbox = await screen.findByRole('listbox', { name: 'Katalog' });
    fireEvent.click(listbox.querySelector('button')!);
    fireEvent.change(screen.getByLabelText('Alasan permintaan'), { target: { value: 'Staf baru' } });
    fireEvent.click(screen.getByText('Simpan tanda tangan'));
    fireEvent.click(screen.getByRole('button', { name: 'Kirim permintaan' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
}

describe('RequestFormScreen', () => {
    it('the Hardware create page shows the guide under the header', async () => {
        renderScreen();
        expect(await screen.findByText('Alur & ketentuan · Hardware')).toBeInTheDocument();
    });

    it('the requester portal opens the new ticket under /client', async () => {
        auth.user.role = 'USER';
        renderScreen();
        await submit();
        await waitFor(() => expect(navigate).toHaveBeenCalledWith('/client/tickets/t-9'));
    });

    it('staff open the new ticket in the staff portal', async () => {
        auth.user.role = 'AGENT_OPERATIONAL_SUPPORT';
        renderScreen();
        await submit();
        await waitFor(() => expect(navigate).toHaveBeenCalledWith('/tickets/t-9'));
    });

    it('a new hardware request starts with the requester as the recipient', async () => {
        auth.user.role = 'USER';
        renderScreen();
        await submit();
        expect(api.post).toHaveBeenCalledWith('/request-flow/hardware', expect.objectContaining({ recipients: ['Leony'] }));
    });
});

describe('RequestFormScreen E-Form delegation (PR 3)', () => {
    const TARGET_1 = { id: 'target-1', fullName: 'Rina Kirana', jobTitle: 'Manager Penjualan', department: { name: 'Penjualan' }, employeeId: 'NIK-SECRET' };
    const TARGET_2 = { id: 'target-2', fullName: 'Dodi Staff', jobTitle: 'Staff Gudang', department: { name: 'Logistik' } };

    function renderEform() {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(<QueryClientProvider client={client}><RequestFormScreen type="eform" onBack={vi.fn()} renewFrom={null} /></QueryClientProvider>);
    }

    beforeEach(() => {
        vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
            if (url === '/users/me') return { data: { department: { name: 'ICT' }, jobTitle: 'Staff ICT' } };
            if (url.startsWith('/users/approvers')) return { data: [TARGET_1, TARGET_2] };
            if (url === '/request-flow/eform/signer-policy') {
                const rid = config?.params?.requesterId;
                if (rid === 'target-1') {
                    return {
                        data: {
                            policy: 'GM_ONLY',
                            vpnRuleVersion: 'VPN_2027',
                            vpnRequired: { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: false },
                            slotMapping: { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' },
                            requester: { id: 'target-1', fullName: 'Rina Kirana', jobTitle: 'Manager Penjualan', department: 'Penjualan', site: 'BDG' },
                        },
                    };
                }
                if (rid === 'target-2') {
                    return {
                        data: {
                            policy: 'STANDARD',
                            vpnRuleVersion: 'VPN_2027',
                            vpnRequired: { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: true },
                            slotMapping: { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' },
                            requester: { id: 'target-2', fullName: 'Dodi Staff', jobTitle: 'Staff Gudang', department: 'Logistik', site: 'SPJ' },
                        },
                    };
                }
                return {
                    data: {
                        policy: 'STANDARD',
                        vpnRuleVersion: 'VPN_2027',
                        vpnRequired: { manager: false, kadiv: false, gm: true, oneOfManagerOrKadiv: true },
                        slotMapping: { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' },
                    },
                };
            }
            if (url === '/request-flow/eform/approver-options') {
                return { data: [{ id: 'gm-1', fullName: 'Bimo GM', jobTitle: 'GM Operasional', department: 'Manajemen', site: 'BDG' }], headers: { 'x-approver-truncated': 'false' } };
            }
            return { data: [] };
        });
    });

    it.each(['USER', 'AGENT', 'AGENT_ADMIN', 'AGENT_ORACLE', 'MANAGER'])('hides "User lain" selector for %s', async (role) => {
        auth.user = { id: 'u-1', role, fullName: 'Caller' };
        renderEform();
        await screen.findByText('Akses apa yang dibutuhkan?');
        expect(screen.queryByRole('radio', { name: 'User lain' })).toBeNull();
    });

    it.each(['ADMIN', 'AGENT_OPERATIONAL_SUPPORT'])('shows "User lain" selector for %s, switches signer policy, resets form on requester change, and submits with requesterId without NIK', async (role) => {
        auth.user = { id: 'creator-1', role, fullName: 'Nadia Kusuma' };
        renderEform();
        fireEvent.click(await screen.findByRole('radio', { name: 'User lain' }));
        fireEvent.click(await screen.findByRole('combobox', { name: 'Pilih user requester' }));
        const option1 = await screen.findByRole('button', { name: /Rina Kirana/ });
        expect(option1.textContent).not.toContain('NIK-SECRET');
        fireEvent.click(option1);

        expect(await screen.findByText(/Dibuat oleh Nadia Kusuma untuk Rina Kirana/i)).toBeInTheDocument();
        expect(await screen.findByText(/Hanya GM yang wajib/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Unggah gambar TTD/i })).toBeNull();

        // Pick GM signer for target-1 (approver-options must receive requesterId=target-1)
        fireEvent.focus(screen.getByRole('combobox', { name: /^GM \*$/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Bimo GM/ }));
        expect(api.get).toHaveBeenCalledWith('/request-flow/eform/approver-options', { params: { q: undefined, requesterId: 'target-1' } });
        expect(screen.getByText('Bimo GM')).toBeInTheDocument();

        // Switch target user -> resets picked signer & updates rule back to STANDARD (one of Kadep/Kadiv)
        fireEvent.click(screen.getByRole('combobox', { name: 'Pilih user requester' }));
        fireEvent.click(await screen.findByRole('button', { name: /Dodi Staff/ }));
        expect(await screen.findByText(/Dibuat oleh Nadia Kusuma untuk Dodi Staff/i)).toBeInTheDocument();
        expect(await screen.findByText(/Isi salah satu: Kadep atau Kadiv/i)).toBeInTheDocument();
        expect(screen.queryByText('Bimo GM')).toBeNull();
    });

    it('a Synology NAS choice made for oneself is not carried into "User lain", and is still there when going back', async () => {
        auth.user = { id: 'creator-1', role: 'ADMIN', fullName: 'Nadia Kusuma' };
        renderEform();
        fireEvent.click(await screen.findByRole('button', { name: 'Synology NAS' }));
        await waitFor(() => expect(localStorage.getItem('idesk:req-draft:creator-1:eform')).toContain('SYNOLOGY_NAS'), { timeout: 2000 });

        fireEvent.click(screen.getByRole('radio', { name: 'User lain' }));
        expect(screen.queryByRole('button', { name: 'Synology NAS' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Kirim permintaan' })).toBeNull();
        expect(screen.getByText(/Pilih pemohon terlebih dahulu/)).toBeInTheDocument();
        expect(screen.getByText(/Akses Synology NAS diajukan langsung oleh user sendiri\./)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('combobox', { name: 'Pilih user requester' }));
        fireEvent.click(await screen.findByRole('button', { name: /Rina Kirana/ }));
        expect(await screen.findByText('Detail akses VPN')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Synology NAS' })).toBeNull();
        expect(screen.getByText('Akses Synology NAS diajukan langsung oleh user sendiri.')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('radio', { name: 'Saya sendiri' }));
        expect(await screen.findByRole('button', { name: 'Synology NAS' })).toHaveAttribute('aria-pressed', 'true');
    });
});
