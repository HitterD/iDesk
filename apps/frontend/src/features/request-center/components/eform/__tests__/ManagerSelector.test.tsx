import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManagerSelector } from '../ManagerSelector';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn() } }));
import api from '@/lib/api';

const FIRST_PAGE = [{ id: 'a1', fullName: 'Ani Pertama', jobTitle: 'Staf', department: 'QC' }];
const FOUND = [{ id: 'z9', fullName: 'Zaki Terakhir', jobTitle: 'GM Operasional', department: 'Manajemen' }];
const render = (ui: ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockImplementation((async (_url: string, config?: { params?: { q?: string } }) => ({
        data: config?.params?.q ? FOUND : FIRST_PAGE,
    })) as never);
});
afterEach(cleanup);

describe('ManagerSelector with a site-scoped optionsUrl', () => {
    it('sends what is typed as ?q= so people beyond the first page of the site stay findable', async () => {
        render(<ManagerSelector optionsUrl="/request-flow/t-1/approver-options" onSelect={vi.fn()} />);
        fireEvent.click(screen.getByRole('combobox'));
        await screen.findByText('Ani Pertama');
        expect(api.get).toHaveBeenCalledWith('/request-flow/t-1/approver-options', { params: { q: undefined } });

        fireEvent.change(screen.getByLabelText('Cari atasan'), { target: { value: 'zaki' } });
        expect(await screen.findByText('Zaki Terakhir')).toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/request-flow/t-1/approver-options', { params: { q: 'zaki' } });
        expect(screen.queryByText('Ani Pertama')).toBeNull();
    });

    it('keeps showing the chosen person after a later search no longer lists them', async () => {
        const Harness = () => {
            const [id, setId] = require_react().useState('');
            return <ManagerSelector optionsUrl="/request-flow/t-1/approver-options" selectedId={id} onSelect={setId} />;
        };
        render(<Harness />);
        fireEvent.click(screen.getByRole('combobox'));
        fireEvent.click(await screen.findByRole('button', { name: /Ani Pertama/ }));
        await waitFor(() => expect(screen.getByRole('combobox')).toHaveTextContent('Ani Pertama'));

        fireEvent.click(screen.getByRole('combobox'));
        fireEvent.change(screen.getByLabelText('Cari atasan'), { target: { value: 'zaki' } });
        await screen.findByText('Zaki Terakhir');
        expect(screen.getByRole('combobox')).toHaveTextContent('Ani Pertama');
    });

    it('without optionsUrl it still reads the global list once and filters it locally', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: [{ id: 'g1', fullName: 'Global Satu', jobTitle: 'Manajer' }, { id: 'g2', fullName: 'Global Dua', jobTitle: 'Staf' }] } as never);
        render(<ManagerSelector currentUserId="me" onSelect={vi.fn()} />);
        fireEvent.click(screen.getByRole('combobox'));
        await screen.findByText('Global Satu');
        fireEvent.change(screen.getByLabelText('Cari atasan'), { target: { value: 'dua' } });
        expect(screen.queryByText('Global Satu')).toBeNull();
        expect(api.get).toHaveBeenCalledTimes(1);
        expect(api.get).toHaveBeenCalledWith('/users/approvers?exclude=me');
    });
});

function require_react() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react') as typeof import('react');
}
