import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IctNoteCard } from '../IctNoteCard';

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const SHORT_NOTE = 'DAFT-UJI: profil "Kantor Contoh" aktif di 10.99.0.10\nPanduan: https://panduan.contoh.local/vpn-uji';
const EIGHT_LINE_NOTE = [
    'Baris 1: akses aktif',
    'Baris 2: hubungkan ke jaringan kantor',
    'Baris 3: pilih profil Kantor Contoh',
    'Baris 4: alamat 10.99.0.10',
    'Baris 5: ganti sandi sementara',
    'Baris 6: pastikan antivirus aktif',
    'Baris 7: panduan lokal',
    'Baris 8: hubungi ext. 9901',
].join('\n');

describe('IctNoteCard', () => {
    it.each([undefined, null, '', '   \n\t  '])('renders nothing when note is %j', (note) => {
        const { container } = render(<IctNoteCard note={note} placement="chat" />);
        expect(container.firstChild).toBeNull();
    });

    it('renders a short note with badge, preserved line breaks, and no fold button', () => {
        render(<IctNoteCard note={SHORT_NOTE} placement="chat" />);
        const card = screen.getByTestId('ict-note-card');
        expect(card).toHaveClass('ict-note-card--chat');
        expect(screen.getByText('Catatan ICT')).toBeInTheDocument();
        expect(screen.getByText('Hanya Pemohon & ICT')).toBeInTheDocument();
        expect(card.querySelector('.ict-note-card__text')?.textContent).toBe(SHORT_NOTE);
        expect(screen.queryByRole('button', { name: 'Selengkapnya' })).toBeNull();
    });

    it('does not show Selengkapnya for exactly 6 lines when there is no wrap overflow', () => {
        const sixLines = ['1', '2', '3', '4', '5', '6'].join('\n');
        render(<IctNoteCard note={sixLines} placement="doc" />);
        expect(screen.getByTestId('ict-note-card')).toHaveClass('ict-note-card--doc');
        expect(screen.queryByRole('button', { name: 'Selengkapnya' })).toBeNull();
    });

    it('folds notes with more than 6 lines and toggles Selengkapnya <-> Ringkas', () => {
        render(<IctNoteCard note={EIGHT_LINE_NOTE} placement="chat" />);
        const toggle = screen.getByRole('button', { name: 'Selengkapnya' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByText('6 dari 8 baris')).toBeInTheDocument();
        expect(document.querySelector('.ict-note-card__text')).toHaveClass('is-clamped');

        fireEvent.click(toggle);
        const collapse = screen.getByRole('button', { name: 'Ringkas' });
        expect(collapse).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('8 baris')).toBeInTheDocument();
        expect(document.querySelector('.ict-note-card__text')).not.toHaveClass('is-clamped');

        fireEvent.click(collapse);
        expect(screen.getByRole('button', { name: 'Selengkapnya' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('folds a single wrapped paragraph when scrollHeight exceeds 6 visible lines without showing a misleading line count', () => {
        vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(220);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(126);
        render(<IctNoteCard note="Teks panjang tanpa newline yang membungkus melebihi enam baris pada layar sempit." placement="chat" />);
        expect(screen.getByRole('button', { name: 'Selengkapnya' })).toBeInTheDocument();
        expect(document.querySelector('.ict-note-card__lines')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Selengkapnya' }));
        expect(screen.getByRole('button', { name: 'Ringkas' })).toBeInTheDocument();
    });

    it('copies the full note via navigator.clipboard and reverts Tersalin after 2 seconds', async () => {
        vi.useFakeTimers();
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText },
            configurable: true,
        });

        render(<IctNoteCard note={EIGHT_LINE_NOTE} placement="chat" />);
        const button = screen.getByRole('button', { name: 'Salin Catatan ICT' });

        await act(async () => {
            fireEvent.click(button);
        });

        expect(writeText).toHaveBeenCalledWith(EIGHT_LINE_NOTE);
        expect(screen.getByRole('button', { name: 'Catatan ICT tersalin' })).toHaveTextContent('Tersalin');

        act(() => {
            vi.advanceTimersByTime(2000);
        });
        expect(screen.getByRole('button', { name: 'Salin Catatan ICT' })).toHaveTextContent('Salin');
    });

    it('falls back to document.execCommand copy when navigator.clipboard is unavailable or rejects', async () => {
        const originalExecCommand = document.execCommand;
        const execCommand = vi.fn(() => true);
        Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });

        try {
            render(<IctNoteCard note={SHORT_NOTE} placement="doc" />);
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: 'Salin Catatan ICT' }));
            });
            expect(execCommand).toHaveBeenCalledWith('copy');
            expect(screen.getByRole('button', { name: 'Catatan ICT tersalin' })).toHaveTextContent('Tersalin');
        } finally {
            Object.defineProperty(document, 'execCommand', { value: originalExecCommand, configurable: true });
        }
    });

    it('renders HTML-like note text safely as plain text without XSS', () => {
        const payload = '<img src=x onerror="window.__xss=true"><script>window.__xss=true</script>';
        render(<IctNoteCard note={payload} placement="chat" />);
        const text = document.querySelector('.ict-note-card__text');
        expect(text?.textContent).toBe(payload);
        expect(text?.querySelector('img')).toBeNull();
        expect(text?.querySelector('script')).toBeNull();
    });
});
