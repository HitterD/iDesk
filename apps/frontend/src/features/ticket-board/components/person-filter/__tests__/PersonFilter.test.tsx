import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PersonFilterControl, summarize } from '../PersonFilterControl';
import { PersonFilterChips } from '../PersonFilterChips';
import { QueueTableHeader } from '../../QueueTableHeader';
import type { PersonFilterModel } from '../../../hooks/usePersonFilters';

vi.mock('@/components/ui/UserAvatar', () => ({ UserAvatar: () => <span data-testid="avatar" /> }));

const ME = { id: 'me', name: 'RM BAGASTYO' };
const PEOPLE = [
    { id: 'u1', name: 'JARWO JIWO', sub: 'RMW' },
    { id: 'u2', name: 'NOERMA ALIFAH', sub: 'FGW' },
];

function useModel(onSearch = vi.fn()): PersonFilterModel {
    const [req, setReq] = useState<string[]>([]);
    const [pic, setPic] = useState<string[]>([]);
    const nameOf = (id: string) => (id === 'me' ? 'Saya' : id === 'unassigned' ? 'Belum ada PIC' : [...PEOPLE].find((p) => p.id === id)?.name ?? 'Pengguna');
    return {
        me: ME,
        requester: { selected: req, onChange: setReq, options: PEOPLE, nameOf, onSearch, isLoading: false },
        pic: { selected: pic, onChange: setPic, options: PEOPLE, nameOf },
    };
}

function Harness({ onSearch }: { onSearch?: (q: string) => void }) {
    const model = useModel(onSearch);
    return (
        <div>
            <PersonFilterControl field="requester" model={model} variant="pop" />
            <PersonFilterControl field="pic" model={model} variant="pop" />
            <PersonFilterChips model={model} />
            <QueueTableHeader showSiteColumn={false} canEdit={false} isAllSelected={false} isIndeterminate={false}
                onSelectAll={vi.fn()} sortBy="createdAt" sortOrder="DESC" onSort={vi.fn()} personFilter={model} />
        </div>
    );
}

describe('summarize', () => {
    it('shows Semua, a first name and a +N remainder', () => {
        expect(summarize([])).toBe('Semua');
        expect(summarize(['Saya'])).toBe('Saya');
        expect(summarize(['JARWO JIWO'])).toBe('JARWO');
        expect(summarize(['JARWO JIWO', 'Saya', 'X'])).toBe('JARWO +2');
    });
});

describe('toolbar pop layout', () => {
    it('shares the ticket-pill flex layout with Status / Prioritas and keeps label and value in separate spans', () => {
        render(<Harness />);
        const btn = screen.getByRole('button', { name: 'Pemohon: Semua' });
        expect(btn).toHaveClass('ticket-pill', 'queue-pop');
        expect(btn.querySelector('.queue-pop-k')).toHaveTextContent('Pemohon');
        expect(btn.querySelector('.queue-pop-v')).toHaveTextContent('Semua');
    });

    it('queue-pop css is an inline flex row', () => {
        const css = readFileSync('src/index.css', 'utf8');
        const rule = css.slice(css.indexOf('.ticket-pill.queue-pop, .queue-pop {'));
        expect(rule.slice(0, rule.indexOf('}'))).toMatch(/display:\s*inline-flex;\s*align-items:\s*center/);
    });
});

describe('Pemohon / PIC multi-select filter', () => {
    it('selects people, searches, and shows the count', () => {
        const onSearch = vi.fn();
        render(<Harness onSearch={onSearch} />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: Semua' }));
        fireEvent.click(screen.getByRole('checkbox', { name: /JARWO JIWO/ }));
        fireEvent.click(screen.getByRole('checkbox', { name: /NOERMA/ }));
        expect(screen.getByText('2 dipilih')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Cari Pemohon'), { target: { value: 'jarwo@corp.id' } });
        expect(onSearch).toHaveBeenLastCalledWith('jarwo@corp.id');
        // Server-search results stay visible even when the query matches email/department outside name/subtitle.
        expect(screen.getByRole('checkbox', { name: /JARWO/ })).toBeInTheDocument();
    });

    it('filters PIC options client-side when onSearch is omitted', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'PIC: Semua' }));
        fireEvent.change(screen.getByLabelText('Cari PIC'), { target: { value: 'noer' } });
        expect(screen.queryByRole('checkbox', { name: /JARWO/ })).not.toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: /NOERMA/ })).toBeInTheDocument();
    });

    it('caps selections at 50, disables unchecked options, and shows clear limit feedback', () => {
        const fifty = Array.from({ length: 50 }, (_, i) => `u-${i}`);
        const manyOptions = Array.from({ length: 51 }, (_, i) => ({ id: `u-${i}`, name: `User ${i}`, sub: 'ICT' }));
        function LimitHarness() {
            const [selected, setSelected] = useState<string[]>(fifty);
            const nameOf = (id: string) => manyOptions.find((o) => o.id === id)?.name ?? 'Pengguna';
            const model: PersonFilterModel = {
                me: ME,
                requester: { selected, onChange: setSelected, options: manyOptions, nameOf, onSearch: vi.fn(), isLoading: false },
                pic: { selected: [], onChange: vi.fn(), options: [], nameOf },
            };
            return <PersonFilterControl field="requester" model={model} variant="pop" />;
        }

        render(<LimitHarness />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: 50 dipilih' }));
        expect(screen.getByText('Maksimal 50 pilihan tercapai.')).toBeInTheDocument();
        expect(screen.getByText('50/50 dipilih')).toBeInTheDocument();

        const extraCheckbox = screen.getByRole('checkbox', { name: /User 50/ });
        expect(extraCheckbox).toBeDisabled();
        fireEvent.click(extraCheckbox);
        expect(screen.getByText('50/50 dipilih')).toBeInTheDocument();

        // Unchecking a selected option remains enabled and clears the limit notice.
        fireEvent.click(screen.getByRole('checkbox', { name: 'User 0ICT' }));
        expect(screen.queryByText('Maksimal 50 pilihan tercapai.')).not.toBeInTheDocument();
        expect(screen.getByText('49 dipilih')).toBeInTheDocument();
    });

    it('offers the Saya shortcut for both filters and Belum ada PIC for PIC only', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: Semua' }));
        expect(screen.getByRole('checkbox', { name: /Saya/ })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /Belum ada PIC/ })).not.toBeInTheDocument();
        fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filter Pemohon' }), { key: 'Escape' });

        fireEvent.click(screen.getByRole('button', { name: 'PIC: Semua' }));
        fireEvent.click(screen.getByRole('checkbox', { name: /Belum ada PIC/ }));
        fireEvent.click(screen.getByRole('checkbox', { name: /Saya/ }));
        expect(screen.getByRole('button', { name: 'PIC: 2 dipilih' })).toHaveTextContent('Belum ada PIC +1');
    });

    it('clears the selection with Hapus pilihan and closes with Selesai', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: Semua' }));
        fireEvent.click(screen.getByRole('checkbox', { name: /JARWO/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Hapus pilihan' }));
        expect(screen.getByText('Belum ada pilihan')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Selesai' }));
        expect(screen.queryByRole('dialog', { name: 'Filter Pemohon' })).not.toBeInTheDocument();
    });

    it('closes on Esc without letting the key reach the page behind', () => {
        const pageKey = vi.fn();
        render(<div onKeyDown={pageKey}><Harness /></div>);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: Semua' }));
        fireEvent.keyDown(screen.getByLabelText('Cari Pemohon'), { key: 'Escape' });
        expect(screen.queryByRole('dialog', { name: 'Filter Pemohon' })).not.toBeInTheDocument();
        expect(pageKey).not.toHaveBeenCalled();
    });

    it('shows removable chips and keeps the column header badge in sync', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: Semua' }));
        fireEvent.click(screen.getByRole('checkbox', { name: /JARWO/ }));
        fireEvent.click(screen.getByRole('checkbox', { name: /NOERMA/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Selesai' }));

        expect(screen.getByRole('button', { name: 'Filter Pemohon, 2 dipilih' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Hapus filter Pemohon JARWO JIWO' }));
        expect(screen.getByRole('button', { name: 'Filter Pemohon, 1 dipilih' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Pemohon: 1 dipilih' })).toBeInTheDocument();
    });

    it('opens the same filter from the column header', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'Filter PIC' }));
        fireEvent.click(screen.getByRole('checkbox', { name: /Belum ada PIC/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Selesai' }));
        expect(screen.getByRole('button', { name: 'PIC: 1 dipilih' })).toBeInTheDocument();
    });

    it('hides unselected stale options and shows loading status while a server search is pending', () => {
        function PendingHarness() {
            const [selected, setSelected] = useState<string[]>(['u1']);
            const [isLoading, setIsLoading] = useState(false);
            const nameOf = (id: string) => PEOPLE.find((p) => p.id === id)?.name ?? 'Pengguna';
            const model: PersonFilterModel = {
                me: ME,
                requester: {
                    selected,
                    onChange: setSelected,
                    options: PEOPLE,
                    nameOf,
                    onSearch: (q) => setIsLoading(Boolean(q)),
                    isLoading,
                },
                pic: { selected: [], onChange: vi.fn(), options: [], nameOf },
            };
            return <PersonFilterControl field="requester" model={model} variant="pop" />;
        }

        render(<PendingHarness />);
        fireEvent.click(screen.getByRole('button', { name: 'Pemohon: 1 dipilih' }));
        expect(screen.getByRole('checkbox', { name: /NOERMA/ })).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Cari Pemohon'), { target: { value: 'citra' } });
        expect(screen.getByText('Memuat…')).toBeInTheDocument();
        // Selected option remains visible & checked, while stale unselected option cannot be clicked.
        expect(screen.getByRole('checkbox', { name: /JARWO JIWO/ })).toBeChecked();
        expect(screen.queryByRole('checkbox', { name: /NOERMA/ })).not.toBeInTheDocument();
    });
});
