import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PinnedMessagesBar } from '../PinnedMessagesBar';
import { HeaderPinPopover } from '../HeaderPinButton';

const LONG = 'Printer lantai 3 tidak bisa mencetak sejak pagi, sudah dicoba restart dan ganti kabel tetapi tetap muncul error spooler berulang';

describe('judul pesan tersemat', () => {
    it('memuat teks penuh di tooltip agar tidak hilang saat dipotong', () => {
        render(<PinnedMessagesBar pins={[{ id: 'a', senderName: 'RM BAGASTYO', snippet: LONG }]} onJump={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Pesan disematkan 1 dari 1' })).toHaveAttribute('title', LONG);
        expect(screen.getByText(LONG)).toBeInTheDocument();
    });

    it('popover pin menampilkan deskripsi penuh tanpa dipangkas di DOM', () => {
        render(<HeaderPinPopover open requesterName="RM BAGASTYO" description={LONG} createdAt="2026-11-02T08:00:00Z" onClose={vi.fn()} />);
        expect(screen.getByText(LONG)).toBeInTheDocument();
    });
});
