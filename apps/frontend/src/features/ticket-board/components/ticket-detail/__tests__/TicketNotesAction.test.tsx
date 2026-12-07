import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TicketNotesAction } from '../notes/TicketNotesAction';

const notesState = vi.hoisted(() => ({ notes: [] as Array<{ hasUnread?: boolean }> }));
vi.mock('../notes/useTicketNotes', () => ({ useTicketNotes: () => ({ notes: notesState.notes }) }));
vi.mock('../notes/NotesDrawer', () => ({ NotesDrawer: () => null }));

const renderAction = () => render(<MemoryRouter><TicketNotesAction ticketId="t1" userId="u1" /></MemoryRouter>);

describe('TicketNotesAction', () => {
    beforeEach(() => { notesState.notes = []; });

    it('tanpa catatan: badge 0, tanpa aksen', () => {
        renderAction();
        const btn = screen.getByTestId('notes-action');
        expect(screen.getByTestId('notes-count')).toHaveTextContent('0');
        expect(btn).not.toHaveClass('has-notes');
        expect(btn).toHaveAttribute('title', 'Catatan internal');
        expect(btn).not.toHaveClass('td-act-wide');
    });

    it('ada catatan: aksen has-notes dan jumlah pada badge + nama aksesibel', () => {
        notesState.notes = [{}, {}, {}];
        renderAction();
        expect(screen.getByTestId('notes-action')).toHaveClass('has-notes');
        expect(screen.getByTestId('notes-count')).toHaveTextContent('3');
        expect(screen.getByRole('button', { name: 'Catatan Internal (3)' })).toBeInTheDocument();
    });
});
