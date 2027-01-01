import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/lib/api';
import type { AgentStats } from '@/types/admin.types';
import { AgentPerformanceTab } from './AgentPerformanceTab';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
vi.mock('@/stores/useAuth', () => ({ useAuth: (select: (state: unknown) => unknown) => select({ user: { id: 'me', role: 'ADMIN' } }) }));
vi.mock('@/components/ui/PresenceDot', () => ({ PresenceDot: () => null }));
const toastInfo = vi.fn();
vi.mock('sonner', () => ({ toast: { info: (message: string) => toastInfo(message) } }));

const agent = (id: string, name: string, over: Partial<AgentStats>): AgentStats => ({
    id, fullName: name, email: `${id}@x.test`, role: 'AGENT', openTickets: 1, inProgressTickets: 2, resolvedThisWeek: 3,
    resolvedThisMonth: 4, resolvedTotal: 9, slaCompliance: 100, activeWorkloadPoints: 5, ...over,
});
const AGENTS = [
    agent('a', 'CONTOH ANDI', { activeWorkloadPoints: 5 }),
    agent('b', 'CONTOH BELLA', { activeWorkloadPoints: 45, slaCompliance: 0 }),
    agent('c', 'CONTOH CITRA', { activeWorkloadPoints: 20 }),
    agent('d', 'CONTOH DONI', { activeWorkloadPoints: 0 }),
];
const RATINGS = ['Cepat tanggap', null, 'Ramah', 'Tuntas'].map((comment, i) => ({
    raterName: `PENILAI ${i + 1}`, ticketId: `t-${i}`, ticketNumber: `010127-HC-000${i}`, rating: 5, comment, createdAt: `2026-12-2${i}T09:00:00Z`,
}));

const onOpenAccount = vi.fn();
function Harness() {
    const [search, setSearch] = useState('');
    return (
        <AgentPerformanceTab searchId="s" search={search} onSearchChange={setSearch} sites={[{ id: '', code: 'ALL', name: 'Semua' }]} site="ALL"
            isSiteLocked={false} onSiteChange={vi.fn()} onResetFilters={() => setSearch('')} onOpenAccount={onOpenAccount} />
    );
}
const show = async () => {
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider></MemoryRouter>);
    return screen.findByRole('table', { name: 'Kinerja agent' });
};
const names = () => screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label')?.replace('Bandingkan CONTOH ', ''));
const compare = (name: string) => userEvent.click(screen.getByRole('checkbox', { name: `Bandingkan CONTOH ${name}` }));

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockImplementation(async (url: string) => {
        if (url.startsWith('/users/agents/stats')) return { data: { agents: AGENTS } };
        if (url.startsWith('/agent-ratings/agents/')) return { data: RATINGS };
        return { data: { agents: [{ agentId: 'b', fullName: 'CONTOH BELLA', average: 4.97, count: 4 }] } };
    });
});

describe('Kinerja Agent', () => {
    it('starts with the fullest load and can be sorted by another column', async () => {
        await show();
        expect(names()).toEqual(['BELLA', 'CITRA', 'ANDI', 'DONI']);
        expect(screen.getByText('45 dari 50')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
        expect(names()).toEqual(['ANDI', 'BELLA', 'CITRA', 'DONI']);
        expect(screen.getByRole('columnheader', { name: 'Agent' })).toHaveAttribute('aria-sort', 'ascending');
    });

    it('filters to who is too full from the card, and back', async () => {
        await show();
        const card = screen.getByRole('button', { name: /Beban penuh/ });
        await userEvent.click(card);
        expect(names()).toEqual(['BELLA']);
        expect(card).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(screen.getByRole('button', { name: 'Hapus semua filter' }));
        expect(names()).toHaveLength(4);
    });

    it('opens the details with the latest ratings, all of them, and the account', async () => {
        await show();
        expect(await screen.findAllByText('4,97')).not.toHaveLength(0);
        await userEvent.click(screen.getByRole('button', { name: 'Rincian CONTOH BELLA' }));
        expect(await screen.findByText('Cepat tanggap')).toBeInTheDocument();
        expect(screen.queryByText('Tuntas')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Lihat semua 4 penilaian' }));
        const dialog = await screen.findByRole('dialog', { name: 'Penilaian CONTOH BELLA' });
        expect(within(dialog).getByText('Tuntas')).toBeInTheDocument();
        expect(within(dialog).getByRole('link', { name: /010127-HC-0000/ })).toHaveAttribute('href', '/tickets/t-0');
        await userEvent.keyboard('{Escape}');
        expect(screen.getByRole('link', { name: 'Lihat dashboard agent' })).toHaveAttribute('href', '/dashboard/agent/b');
        await userEvent.click(screen.getByRole('button', { name: 'Buka akun' }));
        expect(onOpenAccount).toHaveBeenCalledWith('b');
    });

    it('compares two or three agents and shows a 0% SLA as 0%', async () => {
        await show();
        await compare('ANDI');
        expect(screen.getByRole('button', { name: 'Bandingkan' })).toBeDisabled();
        await compare('BELLA');
        await compare('CITRA');
        await compare('DONI');
        expect(toastInfo).toHaveBeenCalledWith('Paling banyak 3 agent sekaligus.');
        await userEvent.click(screen.getByRole('button', { name: 'Bandingkan' }));
        const dialog = await screen.findByRole('dialog', { name: 'Bandingkan agent' });
        expect(within(dialog).getAllByRole('columnheader').slice(1).map((cell) => cell.textContent)).toEqual(['CONTOH ANDI', 'CONTOH BELLA', 'CONTOH CITRA']);
        expect(within(dialog).getByRole('row', { name: /^SLA/ })).toHaveTextContent(/100% \(terbaik\)0%100% \(terbaik\)/);
    });

    it('says so when the numbers fail to load, with a way to try again', async () => {
        vi.mocked(api.get).mockRejectedValue(new Error('offline'));
        render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider></MemoryRouter>);
        expect(await screen.findByText('Kinerja agent gagal dimuat')).toBeInTheDocument();
        vi.mocked(api.get).mockResolvedValue({ data: { agents: AGENTS } });
        await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
        await waitFor(() => expect(screen.getByRole('table', { name: 'Kinerja agent' })).toBeInTheDocument());
    });
});
