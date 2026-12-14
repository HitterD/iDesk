import React, { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useTicketShortcuts } from '@/hooks/useTicketShortcuts';
import { useEscapeBackToList } from '../../../../hooks/useEscapeBackToList';
import { TicketMediaViewerDialog } from '../TicketMediaViewerDialog';
import { useTicketMediaViewer } from '../useTicketMediaViewer';
import type { MediaSourceMessage } from '../ticketMedia';

const MESSAGES: MediaSourceMessage[] = [
    {
        id: 'm-1',
        createdAt: '2026-12-14T01:10:00.000Z',
        content: 'Lampiran tiket',
        attachments: ['/uploads/tickets/t-1/foto.jpg', '/uploads/tickets/t-1/klip.mp4'],
        attachmentInfo: [
            { path: '/uploads/tickets/t-1/foto.jpg', name: 'foto.jpg', size: 1000, mime: 'image/jpeg' },
            { path: '/uploads/tickets/t-1/klip.mp4', name: 'klip.mp4', size: 2000, mime: 'video/mp4' },
        ],
        sender: { id: 'u-1', fullName: 'Rina Setyowati' },
    },
];

const Where = () => <span data-testid="where">{useLocation().pathname}</span>;

/** Mirrors BentoLayout + BentoTicketDetailPage shortcut wiring around TicketMediaViewerDialog. */
const TicketViewerBoundary: React.FC<{ onResolve: () => void }> = ({ onResolve }) => {
    const [replyingId, setReplyingId] = useState<string | null>(null);
    const composerRef = useRef<HTMLTextAreaElement>(null);
    const viewer = useTicketMediaViewer(MESSAGES, true);
    const chatRef = useRef({
        jumpToMessage: vi.fn(),
        replyToMessage: (id: string) => {
            setReplyingId(id);
            composerRef.current?.focus();
        },
    });

    useKeyboardShortcuts();
    useEscapeBackToList(null, !viewer.isOpen);
    useTicketShortcuts({
        onReply: () => composerRef.current?.focus(),
        onResolve,
    }, { enabled: !viewer.isOpen, ticketNumber: '141226-GEN-0001' });

    const fotoUrl = `${window.location.origin}/uploads/tickets/t-1/foto.jpg`;

    return (
        <div>
            <input type="search" placeholder="Search" aria-label="Search" />
            <button type="button" onClick={() => viewer.open(fotoUrl)}>Buka foto.jpg</button>
            <textarea ref={composerRef} aria-label="Balas ke pemohon…" data-esc-passthrough />
            {replyingId && <span data-testid="replying">{replyingId}</span>}
            <TicketMediaViewerDialog viewer={viewer} chatRef={chatRef} canReply />
        </div>
    );
};

describe('Ticket viewer + global/ticket shortcuts boundary', () => {
    afterEach(cleanup);

    it('disables R, Ctrl+Enter, /, and Esc-back while viewer is open, preserves focus across image->video, and restores focus on close', () => {
        const onResolve = vi.fn();
        render(
            <MemoryRouter initialEntries={[{ pathname: '/tickets/t-1', state: { from: '/tickets/list' } }]}>
                <Where />
                <Routes>
                    <Route path="/tickets/:id" element={<TicketViewerBoundary onResolve={onResolve} />} />
                    <Route path="*" element={null} />
                </Routes>
            </MemoryRouter>,
        );

        const trigger = screen.getByRole('button', { name: 'Buka foto.jpg' });
        const composer = screen.getByLabelText('Balas ke pemohon…');
        const search = screen.getByLabelText('Search');

        trigger.focus();
        fireEvent.click(trigger);

        const dialog = screen.getByRole('dialog', { name: 'Pratinjau foto.jpg' });

        // R rotates the image in MediaViewer without shifting focus to the reply composer.
        act(() => { fireEvent.keyDown(document, { key: 'r' }); });
        expect(dialog.querySelector('img')?.style.transform).toContain('rotate(90deg)');
        expect(document.activeElement).not.toBe(composer);

        // Ctrl+Enter does not trigger ticket resolve, and / does not focus topbar search behind dialog.
        act(() => { fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true }); });
        act(() => { fireEvent.keyDown(window, { key: '/' }); });
        expect(onResolve).not.toHaveBeenCalled();
        expect(document.activeElement).not.toBe(search);

        // Switching image -> video while focused on zoom unmounts zoom controls without losing dialog focus.
        const zoomIn = screen.getByRole('button', { name: 'Perbesar' });
        zoomIn.focus();
        act(() => { fireEvent.keyDown(document, { key: 'ArrowRight' }); });
        expect(screen.queryByRole('button', { name: 'Perbesar' })).toBeNull();
        expect(dialog.contains(document.activeElement)).toBe(true);

        // R on video does not leak to ticket reply shortcut either.
        act(() => { fireEvent.keyDown(window, { key: 'r' }); });
        expect(document.activeElement).not.toBe(composer);

        // Escape closes viewer without navigating back to list, and returns focus to trigger.
        act(() => { fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' }); });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByTestId('where')).toHaveTextContent('/tickets/t-1');
        expect(document.activeElement).toBe(trigger);

        // Once closed, ticket shortcuts work again.
        act(() => { fireEvent.keyDown(window, { key: 'r' }); });
        expect(document.activeElement).toBe(composer);
        (document.activeElement as HTMLElement).blur();
        act(() => { fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true }); });
        expect(onResolve).toHaveBeenCalledTimes(1);
    });
});
