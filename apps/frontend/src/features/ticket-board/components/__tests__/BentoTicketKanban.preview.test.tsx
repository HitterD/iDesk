import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoTicketKanban } from '../BentoTicketKanban';

const mocks = vi.hoisted(() => ({ tickets: [] as Record<string, unknown>[] }));

vi.mock('@/lib/api', () => ({
    default: { get: vi.fn(async (url: string) => ({ data: url === '/tickets' ? mocks.tickets : [] })), patch: vi.fn(), post: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/socket', () => ({ useSocket: () => ({ isConnected: true }) }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'AGENT', fullName: 'Agent Me' } }) }));
vi.mock('@/lib/slaCountdown', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/lib/slaCountdown')>(),
    useSlaClock: () => null,
}));
vi.mock('@/components/ui/TicketQuickPreview', () => ({
    TicketQuickPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@hello-pangea/dnd', () => ({
    DragDropContext: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Droppable: ({ children }: { children: Function }) => children({ innerRef: vi.fn(), droppableProps: {}, placeholder: null }, { isDraggingOver: false }),
    Draggable: ({ children }: { children: Function }) => children({ innerRef: vi.fn(), draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));

/** Description of a ticket whose opening report holds an Excel table (format line under the GFM table). */
const DESCRIPTION = [
    'Printer lantai 2 macet.',
    '',
    '| Host | Status |',
    '| --- | --- |',
    '| PC-014 | Gagal |',
    '<!--idesk-sheet {"v":1,"s":[{"b":1}],"r":["1,0",""],"m":[]}-->',
].join('\n');

describe('Kanban quick preview description', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.tickets = [{
            id: 't-table', ticketNumber: 'GEN-1', title: 'Printer macet', status: 'TODO', priority: 'MEDIUM',
            description: DESCRIPTION, assignedTo: { id: 'me', fullName: 'Agent Me' }, createdAt: '2026-10-20T01:00:00Z',
        }];
    });

    it('never shows the raw format line of a pasted Excel table', async () => {
        const user = userEvent.setup();
        render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <MemoryRouter><BentoTicketKanban /></MemoryRouter>
            </QueryClientProvider>,
        );

        await user.click(await screen.findByRole('button', { name: 'Aksi lainnya #GEN-1' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Pratinjau cepat' }));

        const preview = await screen.findByText(/Printer lantai 2 macet\./);
        expect(preview.textContent).toContain('| PC-014 | Gagal |');
        expect(document.body.textContent).not.toContain('idesk-sheet');
        expect(document.body.textContent).not.toContain('"v":1');
    });
});
