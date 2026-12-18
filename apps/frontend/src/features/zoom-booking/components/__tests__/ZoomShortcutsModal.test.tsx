import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ZoomShortcutsModal } from '../ZoomShortcutsModal';

describe('ZoomShortcutsModal', () => {
    it('renders keyboard shortcut list when open', () => {
        render(<ZoomShortcutsModal open={true} onClose={() => {}} />);
        expect(screen.getAllByText(/kotak pencarian/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/kembali ke hari ini/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/book meeting di akun yang kosong/i).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/daftar pintasan/i).length).toBeGreaterThan(0);
        // Removed views have no shortcuts any more
        expect(screen.queryByText(/gabungan/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/week view/i)).not.toBeInTheDocument();
    });

    it('renders shortcut keys', () => {
        render(<ZoomShortcutsModal open={true} onClose={() => {}} />);
        // Some specific keys
        expect(screen.getAllByText('?').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Esc').length).toBeGreaterThan(0);
        expect(screen.getAllByText('T').length).toBeGreaterThan(0);
        expect(screen.queryByText('G')).not.toBeInTheDocument();
    });
});
