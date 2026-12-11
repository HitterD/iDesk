import { forwardRef, useImperativeHandle } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotesDrawer } from './NotesDrawer';
import type { TicketNoteSummary } from './types';

const notes: TicketNoteSummary[] = [
    { id: 'n1', ticketId: 't', title: 'Diagnosis Oracle', createdById: 'a', contentVersion: 1, eventSequence: 0, hasUnread: false, hasMention: false,
        members: [{ id: 'a', fullName: 'Andi' }, { id: 'b', fullName: 'Budi' }], memberCount: 2, previewText: 'ORA-12154 di RMW', hasTable: true,
        createdBy: { id: 'a', fullName: 'Andi' }, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() },
    { id: 'n2', ticketId: 't', title: 'Log dari pengguna', createdById: 'b', contentVersion: 0, eventSequence: 2, hasUnread: true, hasMention: true,
        members: [{ id: 'a', fullName: 'Andi' }], memberCount: 1, previewText: 'screenshot', hasTable: false,
        createdBy: { id: 'b', fullName: 'Budi' }, updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
];
const state = vi.hoisted(() => ({ notes: [] as unknown[], exitTarget: 'list' as 'list' | 'close', requestExit: vi.fn() }));
vi.mock('./useTicketNotes', () => ({ useTicketNotes: () => ({ notes: state.notes, loading: false, error: null, refresh: vi.fn() }) }));
vi.mock('./NoteWorkspace', () => ({
    NoteWorkspace: forwardRef<unknown, { noteId: string | null; initialTab: string; onExit: (t: string) => void }>(function Mock({ noteId, initialTab, onExit }, ref) {
        useImperativeHandle(ref, () => ({ requestExit: (target: string) => { state.requestExit(target); onExit(target); } }));
        return <div>Workspace {noteId ?? 'draft'} {initialTab}</div>;
    }),
}));

const renderDrawer = (onOpenChange = vi.fn()) => { render(<NotesDrawer ticketId="t" userId="a" open onOpenChange={onOpenChange} />); return onOpenChange; };

describe('NotesDrawer', () => {
    beforeEach(() => { state.notes = notes; state.requestExit.mockClear(); });

    it('lists notes as cards with preview, table badge, access and mention flags', () => {
        renderDrawer();
        expect(screen.getByText('Catatan Internal')).toBeInTheDocument();
        expect(screen.getByText('ORA-12154 di RMW')).toBeInTheDocument();
        expect(screen.getByText('Tabel')).toBeInTheDocument();
        expect(screen.getByText('Pribadi')).toBeInTheDocument();
        expect(screen.getByLabelText('2 anggota')).toBeInTheDocument();
        expect(screen.getByText('Anda disebut')).toBeInTheDocument();
        expect(screen.queryByText(/esc/i)).not.toBeInTheDocument();
    });

    it('searches title and content and filters by ownership', () => {
        renderDrawer();
        fireEvent.change(screen.getByRole('searchbox', { name: /cari judul/i }), { target: { value: 'ora-121' } });
        expect(screen.getByText('Diagnosis Oracle')).toBeInTheDocument();
        expect(screen.queryByText('Log dari pengguna')).not.toBeInTheDocument();
        fireEvent.change(screen.getByRole('searchbox', { name: /cari judul/i }), { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Dibagikan ke saya' }));
        expect(screen.queryByText('Diagnosis Oracle')).not.toBeInTheDocument();
        expect(screen.getByText('Log dari pengguna')).toBeInTheDocument();
    });

    it('switches between grid and list layouts', () => {
        renderDrawer();
        fireEvent.click(screen.getByRole('button', { name: 'Tampilan list' }));
        expect(document.querySelector('.nt-list')).not.toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Tampilan grid' }));
        expect(document.querySelector('.nt-grid')).not.toBeNull();
    });

    it('opens a new note straight into a local draft workspace on the document tab', () => {
        renderDrawer();
        fireEvent.click(screen.getByRole('button', { name: /buat catatan baru/i }));
        expect(screen.getByText('Workspace draft doc')).toBeInTheDocument();
    });

    it('opens every existing note on the discussion tab, read or unread', () => {
        renderDrawer();
        fireEvent.click(screen.getByText('Log dari pengguna'));
        expect(screen.getByText('Workspace n2 chat')).toBeInTheDocument();
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        fireEvent.click(screen.getByText('Diagnosis Oracle'));
        expect(screen.getByText('Workspace n1 chat')).toBeInTheDocument();
    });

    it('Esc in the workspace returns to the list through the unsaved-changes guard', () => {
        const onOpenChange = renderDrawer();
        fireEvent.click(screen.getByText('Diagnosis Oracle'));
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        expect(state.requestExit).toHaveBeenCalledWith('list');
        expect(screen.getByText('Diagnosis Oracle')).toBeInTheDocument();
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('Esc on the list closes the overlay', () => {
        const onOpenChange = renderDrawer();
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('Esc is left to a nested dialog while one is open', () => {
        const onOpenChange = renderDrawer();
        const dialog = document.createElement('div');
        dialog.setAttribute('role', 'alertdialog');
        document.body.appendChild(dialog);
        try {
            fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
            expect(onOpenChange).not.toHaveBeenCalled();
        } finally { dialog.remove(); }
    });

    it('shows a friendly empty state', () => {
        state.notes = [];
        renderDrawer();
        expect(screen.getByText('Belum ada catatan untuk Anda')).toBeInTheDocument();
    });
});
