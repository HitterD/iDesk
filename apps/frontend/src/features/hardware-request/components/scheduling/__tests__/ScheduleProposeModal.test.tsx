import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import type { ReactNode } from 'react';
import { ScheduleProposeModal } from '../ScheduleProposeModal';
import { buildSlotRange } from '../../../utils/schedule-slot.util';
import { dayAfter } from '../propose/proposeRules';
import type { HardwareRequestItem } from '../../../types';

const propose = vi.fn();
vi.mock('../../../hooks/useScheduleSelection', () => ({ useScheduleSelection: () => ({ propose, isProposing: false }) }));
vi.mock('../../../api/installation.api', () => ({
    fetchTechnicians: async () => [
        { id: 't1', fullName: 'Yudi Pratama', role: 'AGENT_OPERATIONAL_SUPPORT' },
        { id: 't2', fullName: 'Rina Sari', role: 'AGENT_ADMIN' },
    ],
}));

const items = [{ id: 'i1', name: 'Router', quantity: 1 }, { id: 'i2', name: 'Monitor 24 inci', quantity: 2 }] as unknown as HardwareRequestItem[];

function renderModal(extra: Partial<Parameters<typeof ScheduleProposeModal>[0]> = {}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
    return render(wrap(<ScheduleProposeModal open onOpenChange={vi.fn()} requestId="r1" arrivedItems={items} {...extra} />));
}

describe('<ScheduleProposeModal>', () => {
    beforeEach(() => propose.mockReset().mockResolvedValue({}));

    it('ticks every arrived item and starts on the suggested technician', async () => {
        renderModal({ defaultTechnicianId: 't2', technicianLoad: [{ technicianId: 't1', count: 4 }, { technicianId: 't2', count: 1 }] });
        expect(screen.getByText('Router')).toBeInTheDocument();
        expect(screen.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true);
        const rina = await screen.findByRole('radio', { name: /Rina Sari/ });
        expect(rina).toHaveAttribute('aria-checked', 'true');
        expect(rina).toHaveTextContent('Paling ringan');
        expect(rina).toHaveTextContent('1 pemasangan minggu ini');
    });

    it('sends the ticked items, the technician and one time tomorrow at 09:00', async () => {
        renderModal({ defaultTechnicianId: 't1' });
        await screen.findByRole('radio', { name: /Yudi/ });
        await userEvent.click(screen.getByLabelText('Catatan untuk pemohon'));
        await userEvent.keyboard('Siapkan colokan');
        await userEvent.click(screen.getByRole('button', { name: 'Kirim usulan waktu' }));
        const { start } = buildSlotRange(dayAfter(new Date(), 1), '09:00', 1);
        expect(propose).toHaveBeenCalledWith(expect.objectContaining({ itemIds: ['i1', 'i2'], technicianId: 't1', note: 'Siapkan colokan', slots: [expect.objectContaining({ start: start.toISOString() })] }));
    });

    it('says what is missing instead of sending when no item is ticked', async () => {
        renderModal();
        await screen.findByRole('radio', { name: /Yudi/ });
        for (const box of screen.getAllByRole('checkbox')) await userEvent.click(box);
        await userEvent.click(screen.getByRole('button', { name: 'Kirim usulan waktu' }));
        expect(propose).not.toHaveBeenCalled();
        expect(screen.getAllByText('Pilih minimal satu barang yang akan dipasang.').length).toBeGreaterThan(0);
    });

    it('offers up to three times and warns when the technician is already booked', async () => {
        const { start, end } = buildSlotRange(dayAfter(new Date(), 1), '09:00', 2);
        renderModal({ defaultTechnicianId: 't1', busy: [{ technicianId: 't1', start: start.toISOString(), end: end.toISOString(), title: 'Laptop Dina' }] });
        await screen.findByRole('radio', { name: /Yudi/ });
        expect(screen.getByRole('status')).toHaveTextContent('sudah ada pemasangan Laptop Dina');
        await userEvent.click(screen.getByRole('button', { name: /Tambah pilihan waktu/ }));
        await userEvent.click(screen.getByRole('button', { name: /Tambah pilihan waktu/ }));
        expect(screen.queryByRole('button', { name: /Tambah pilihan waktu/ })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kirim 3 pilihan waktu' })).toBeInTheDocument();
    });
});
