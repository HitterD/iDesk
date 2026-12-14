import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MessageAttachments } from '../../MessageAttachments';
import { albumLayout } from '../ticketMedia';

const img = (n: number) => `/uploads/tickets/t-1/photo-${n}.jpg`;
const mp4 = (n: number) => `/uploads/tickets/t-1/clip-${n}.mp4`;
const PDF = '/uploads/tickets/t-1/form.pdf';

const renderAlbum = (attachments: string[], onImageClick = vi.fn()) => {
    render(<MessageAttachments attachments={attachments} onImageClick={onImageClick} onPdfClick={vi.fn()} isRequester={false} />);
    return onImageClick;
};

describe('albumLayout', () => {
    it.each([
        [1, { variant: 1, tiles: 1, hidden: 0 }],
        [2, { variant: 2, tiles: 2, hidden: 0 }],
        [3, { variant: 3, tiles: 3, hidden: 0 }],
        [4, { variant: 4, tiles: 4, hidden: 0 }],
        [5, { variant: 4, tiles: 4, hidden: 1 }],
        [6, { variant: 4, tiles: 4, hidden: 2 }],
    ])('lays out %i media', (count, expected) => {
        expect(albumLayout(count)).toEqual(expected);
    });
});

describe('MediaAlbumGrid in a message', () => {
    it.each([1, 2, 3, 4])('shows %i media as that many tiles with no "+N"', (count) => {
        renderAlbum(Array.from({ length: count }, (_, i) => img(i)));

        const album = screen.getByTestId('chat-album');
        expect(album).toHaveAttribute('data-variant', String(count));
        expect(within(album).getAllByRole('button')).toHaveLength(count);
        expect(within(album).queryByText(/^\+\d+$/)).toBeNull();
    });

    it.each([[5, 1], [6, 2]])('caps %i media at four tiles with "+%i" on the last', (count, hidden) => {
        const onOpen = renderAlbum(Array.from({ length: count }, (_, i) => img(i)));

        const tiles = within(screen.getByTestId('chat-album')).getAllByRole('button');
        expect(tiles).toHaveLength(4);
        expect(tiles[3]).toHaveTextContent(`+${hidden}`);
        fireEvent.click(tiles[3]);
        expect(onOpen).toHaveBeenCalledWith(expect.stringContaining(img(3)));
    });

    it('puts pictures and videos in one album and keeps a PDF as its own card', () => {
        renderAlbum([img(1), mp4(1), PDF, img(2)]);

        const album = screen.getByTestId('chat-album');
        expect(within(album).getAllByRole('button')).toHaveLength(3);
        expect(within(album).getByRole('button', { name: /^Buka video clip-1\.mp4/ })).toBeInTheDocument();
        expect(within(album).queryByRole('button', { name: /Preview/ })).toBeNull();
        expect(screen.getByRole('button', { name: /^Preview / })).toBeInTheDocument();
    });

    it('marks video tiles with a play badge and a duration slot', () => {
        renderAlbum([mp4(1), img(1)]);

        const videoTile = screen.getByRole('button', { name: /clip-1\.mp4/ });
        expect(videoTile.querySelector('.chat-album-play')).not.toBeNull();
        expect(videoTile.querySelector('.chat-album-dur')).not.toBeNull();
        expect(screen.getByRole('button', { name: /photo-1\.jpg/ }).querySelector('.chat-album-play')).toBeNull();
    });

    it('shows no album when a message has only files', () => {
        renderAlbum([PDF]);
        expect(screen.queryByTestId('chat-album')).toBeNull();
    });

    it('turns a single tile portrait once the picture turns out taller than wide', () => {
        renderAlbum([img(1)]);

        const tile = screen.getByRole('button', { name: /photo-1\.jpg/ });
        expect(tile).toHaveClass('is-landscape');
        const picture = tile.querySelector('img')!;
        Object.defineProperty(picture, 'naturalWidth', { value: 600 });
        Object.defineProperty(picture, 'naturalHeight', { value: 900 });
        fireEvent.load(picture);
        expect(tile).toHaveClass('is-portrait');
    });

    it('loads thumbnails lazily', () => {
        renderAlbum([img(1), img(2)]);
        screen.getAllByRole('img').forEach((picture) => expect(picture).toHaveAttribute('loading', 'lazy'));
    });
});
