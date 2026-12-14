import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MediaViewer, viewerKeyAction } from '../MediaViewer';
import type { MediaItem } from '../ticketMedia';

const item = (n: number, kind: MediaItem['kind'] = 'image', messageId = `m${n}`): MediaItem => ({
    url: `http://x/uploads/${n}.${kind === 'image' ? 'jpg' : 'mp4'}`,
    kind,
    name: `media-${n}`,
    messageId,
    canReply: true,
    createdAt: '2026-12-14T08:00:00Z',
    sender: { id: 'u1', fullName: 'Rina Setyowati' },
});

const ITEMS = [item(1), item(2), item(3, 'video'), item(4)];

const Harness: React.FC<{ start?: number; onJump?: (id: string) => void; onReply?: (id: string) => void; onClose?: () => void }> = ({ start = 0, onJump, onReply, onClose = vi.fn() }) => {
    const [index, setIndex] = useState(start);
    return <MediaViewer items={ITEMS} index={index} onIndexChange={setIndex} onClose={onClose} onJumpToMessage={onJump} onReplyToMessage={onReply} />;
};

const counter = () => screen.getByText(/\d+ dari 4/).textContent;
const key = (k: string) => act(() => { fireEvent.keyDown(document, { key: k }); });

describe('viewerKeyAction', () => {
    it('moves between items with left/right while the picture is at fit size', () => {
        expect(viewerKeyAction('ArrowLeft', false)).toBe('prev');
        expect(viewerKeyAction('ArrowRight', false)).toBe('next');
        expect(viewerKeyAction('ArrowUp', false)).toBeNull();
    });

    it('pans the picture with the arrows once zoomed in', () => {
        expect(viewerKeyAction('ArrowLeft', true)).toBe('pan-left');
        expect(viewerKeyAction('ArrowRight', true)).toBe('pan-right');
        expect(viewerKeyAction('ArrowUp', true)).toBe('pan-up');
        expect(viewerKeyAction('ArrowDown', true)).toBe('pan-down');
    });
});

describe('MediaViewer', () => {
    it('shows the sender and the position', () => {
        render(<Harness start={1} />);
        expect(screen.getByText('Rina Setyowati')).toBeInTheDocument();
        expect(counter()).toBe('2 dari 4');
    });

    it('goes to the next and previous item with the buttons', () => {
        render(<Harness start={1} />);
        fireEvent.click(screen.getByRole('button', { name: 'Berikutnya' }));
        expect(counter()).toBe('3 dari 4');
        fireEvent.click(screen.getByRole('button', { name: 'Sebelumnya' }));
        fireEvent.click(screen.getByRole('button', { name: 'Sebelumnya' }));
        expect(counter()).toBe('1 dari 4');
    });

    it('disables previous on the first item and next on the last', () => {
        const { unmount } = render(<Harness start={0} />);
        expect(screen.getByRole('button', { name: 'Sebelumnya' })).toBeDisabled();
        key('ArrowLeft');
        expect(counter()).toBe('1 dari 4');
        unmount();

        render(<Harness start={3} />);
        expect(screen.getByRole('button', { name: 'Berikutnya' })).toBeDisabled();
        key('ArrowRight');
        expect(counter()).toBe('4 dari 4');
    });

    it('moves with the arrow keys at fit size', () => {
        render(<Harness start={0} />);
        key('ArrowRight');
        expect(counter()).toBe('2 dari 4');
        key('ArrowLeft');
        expect(counter()).toBe('1 dari 4');
    });

    it('keeps the arrows for panning while zoomed in, then navigates again after fit', () => {
        render(<Harness start={0} />);
        fireEvent.click(screen.getByRole('button', { name: 'Perbesar' }));
        expect(screen.getByRole('button', { name: /^Zoom 125%/ })).toBeInTheDocument();

        key('ArrowRight');
        expect(counter()).toBe('1 dari 4');

        key('0');
        key('ArrowRight');
        expect(counter()).toBe('2 dari 4');
    });

    it('resets zoom when moving to another item', () => {
        render(<Harness start={0} />);
        fireEvent.click(screen.getByRole('button', { name: 'Perbesar' }));
        fireEvent.click(screen.getByRole('button', { name: 'Berikutnya' }));
        expect(screen.getByRole('button', { name: /^Zoom 100%/ })).toBeInTheDocument();
    });

    it('plays a video in the viewer with its own controls and no zoom', () => {
        render(<Harness start={2} />);
        expect(screen.getByLabelText('Video media-3')).toHaveAttribute('preload', 'metadata');
        expect(screen.getByRole('button', { name: 'Kecepatan 1x' })).toBeInTheDocument();
        expect(screen.getByRole('slider', { name: 'Posisi video' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Perbesar' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Kecepatan 1x' }));
        expect(screen.getByRole('button', { name: 'Kecepatan 1.25x' })).toBeInTheDocument();
    });

    it('jumps to an item from the filmstrip', () => {
        render(<Harness start={0} />);
        fireEvent.click(screen.getByRole('button', { name: 'Media 4 dari 4: media-4' }));
        expect(counter()).toBe('4 dari 4');
    });

    it('closes before jumping to or replying to the message', () => {
        const onClose = vi.fn();
        const onJump = vi.fn();
        const onReply = vi.fn();
        render(<Harness start={1} onClose={onClose} onJump={onJump} onReply={onReply} />);

        fireEvent.click(screen.getAllByRole('button', { name: 'Balas' })[0]);
        expect(onClose).toHaveBeenCalled();
        expect(onReply).toHaveBeenCalledWith('m2');

        fireEvent.click(screen.getAllByRole('button', { name: 'Lompat ke pesan' })[0]);
        expect(onJump).toHaveBeenCalledWith('m2');
    });

    it('offers no reply for media from a system card', () => {
        const items = [{ ...item(1), canReply: false }];
        render(<MediaViewer items={items} index={0} onIndexChange={vi.fn()} onClose={vi.fn()} onReplyToMessage={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Balas' })).toBeNull();
    });

    it('offers no forward action', () => {
        render(<Harness start={0} onJump={vi.fn()} onReply={vi.fn()} />);
        expect(screen.queryByRole('button', { name: /teruskan|forward/i })).toBeNull();
    });

    it('lets video seek and volume sliders handle arrow keys without switching media', () => {
        render(<Harness start={2} />);
        for (const name of ['Posisi video', 'Volume']) {
            const slider = screen.getByRole('slider', { name });
            act(() => {
                slider.focus();
                fireEvent.keyDown(slider, { key: 'ArrowRight' });
                fireEvent.keyDown(slider, { key: 'ArrowLeft' });
            });
            expect(counter()).toBe('3 dari 4');
        }
    });

    it('keeps focus inside the dialog when switching from image to video unmounts zoom controls, closes on Escape, and returns focus to trigger', () => {
        const Openable: React.FC = () => {
            const [index, setIndex] = useState<number | null>(null);
            return (
                <>
                    <button type="button" onClick={() => setIndex(1)}>Buka media</button>
                    {index !== null && (
                        <MediaViewer items={ITEMS} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />
                    )}
                </>
            );
        };
        render(<Openable />);
        const trigger = screen.getByRole('button', { name: 'Buka media' });
        trigger.focus();
        fireEvent.click(trigger);

        const dialog = screen.getByRole('dialog');
        const zoomIn = screen.getByRole('button', { name: 'Perbesar' });
        zoomIn.focus();
        expect(document.activeElement).toBe(zoomIn);

        // Moving to the video (index 2) unmounts the zoom/rotate buttons.
        key('ArrowRight');
        expect(counter()).toBe('3 dari 4');
        expect(screen.queryByRole('button', { name: 'Perbesar' })).toBeNull();
        expect(dialog.contains(document.activeElement)).toBe(true);

        // Escape still closes the dialog and returns focus to the original trigger.
        act(() => {
            fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
        });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('keeps focus inside the dialog when next button disables on the last item', () => {
        const onClose = vi.fn();
        render(<Harness start={2} onClose={onClose} />);
        const dialog = screen.getByRole('dialog');
        const nextBtn = screen.getByRole('button', { name: 'Berikutnya' });
        nextBtn.focus();
        fireEvent.click(nextBtn);
        expect(counter()).toBe('4 dari 4');
        expect(nextBtn).toBeDisabled();
        expect(dialog.contains(document.activeElement)).toBe(true);

        act(() => {
            fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
        });
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
