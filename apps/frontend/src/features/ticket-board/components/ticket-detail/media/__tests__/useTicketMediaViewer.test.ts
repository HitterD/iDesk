import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useTicketMediaViewer } from '../useTicketMediaViewer';
import type { MediaSourceMessage } from '../ticketMedia';

const msg = (id: string, createdAt: string, attachments: string[]): MediaSourceMessage => ({ id, createdAt, attachments, content: '' });

const MESSAGES = [
    msg('b', '2026-12-14T09:00:00Z', ['/uploads/b1.jpg']),
    msg('a', '2026-12-14T08:00:00Z', ['/uploads/a1.jpg', '/uploads/a2.mp4']),
];

const urlOf = (items: { url: string }[], index: number) => items[index]?.url ?? '';

describe('useTicketMediaViewer', () => {
    it('opens on the clicked item within every media of the ticket, oldest first', () => {
        const { result } = renderHook(() => useTicketMediaViewer(MESSAGES, true));
        expect(result.current.isOpen).toBe(false);
        expect(result.current.items).toEqual([]);

        act(() => result.current.open(`${window.location.origin}/uploads/b1.jpg`));
        expect(result.current.items).toHaveLength(3);
        expect(result.current.index).toBe(2);
        expect(urlOf(result.current.items, 0)).toContain('a1.jpg');
    });

    it('keeps the open item when an older message arrives', () => {
        let messages = MESSAGES;
        const { result, rerender } = renderHook(() => useTicketMediaViewer(messages, true));
        act(() => result.current.open(`${window.location.origin}/uploads/a2.mp4`));
        expect(result.current.index).toBe(1);

        messages = [...MESSAGES, msg('z', '2026-12-14T07:00:00Z', ['/uploads/z.png'])];
        rerender();
        expect(urlOf(result.current.items, result.current.index)).toContain('a2.mp4');
        expect(result.current.index).toBe(2);
    });

    it('moves with goTo and closes', () => {
        const { result } = renderHook(() => useTicketMediaViewer(MESSAGES, true));
        act(() => result.current.open(`${window.location.origin}/uploads/a1.jpg`));
        act(() => result.current.goTo(2));
        expect(urlOf(result.current.items, result.current.index)).toContain('b1.jpg');
        act(() => result.current.close());
        expect(result.current.isOpen).toBe(false);
    });

    it('shows a picture that is not in the thread on its own', () => {
        const { result } = renderHook(() => useTicketMediaViewer(MESSAGES, true));
        act(() => result.current.open('http://elsewhere/info-card.png'));
        expect(result.current.items).toHaveLength(1);
        expect(result.current.index).toBe(0);
    });
});
