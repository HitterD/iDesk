import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { SoundSettingsPage } from '../SoundSettingsPage';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';

vi.mock('@/lib/api', () => ({
    default: {
        get: vi.fn(),
        post: vi.fn(),
        delete: vi.fn(),
    },
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}));

global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

describe('SoundSettingsPage', () => {
    const mockSounds = [
        {
            id: 'sound-1',
            eventType: 'new_ticket', // Lowercase as returned by Postgres DB
            soundName: 'New Ticket Alert (Default)',
            soundUrl: '/sounds/default/new-ticket.mp3',
            isDefault: true,
            isActive: true,
        },
        {
            id: 'sound-2',
            eventType: 'new_ticket', // Lowercase as returned by Postgres DB
            soundName: 'My Custom Chime',
            soundUrl: '/uploads/sounds/custom1.mp3',
            isDefault: false,
            isActive: false,
        },
        {
            id: 'sound-3',
            eventType: 'message', // Lowercase as returned by Postgres DB
            soundName: 'New Message (Default)',
            soundUrl: '/sounds/default/message.mp3',
            isDefault: true,
            isActive: true,
        },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        (api.get as any).mockResolvedValue({ data: mockSounds });
        useAuth.setState({ user: { id: 'admin-1', role: 'ADMIN' } as any, isAuthenticated: true });
    });

    it('hides choosing, deleting and uploading sounds for non-admins, since sounds are shared', async () => {
        useAuth.setState({ user: { id: 'user-1', role: 'USER' } as any, isAuthenticated: true });
        render(<SoundSettingsPage />);

        await waitFor(() => expect(screen.getByText('New Ticket Alert (Default)')).toBeInTheDocument());
        expect(screen.queryByRole('combobox', { name: /Nada untuk/ })).not.toBeInTheDocument();
        expect(screen.queryByText('Suara unggahan')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Unggah/ })).not.toBeInTheDocument();
    });

    it('renders sound preferences header and sounds table with database lowercase event types', async () => {
        render(<SoundSettingsPage />);

        expect(screen.getByRole('heading', { name: 'Suara' })).toBeInTheDocument();
        expect(screen.getByText('Di browser ini')).toBeInTheDocument();
        expect(screen.getByText('Nada per jenis notifikasi')).toBeInTheDocument();

        // Lowercase database event types still land on the right row.
        const picker = await screen.findByRole('combobox', { name: 'Nada untuk Tiket baru' });
        expect(picker).toHaveValue('sound-1');
        expect(screen.getByText('New Message (Default)')).toBeInTheDocument();
        expect(screen.getByRole('table', { name: 'Suara unggahan' })).toHaveTextContent('My Custom Chime');
    });

    it('allows setting a sound as active', async () => {
        (api.post as any).mockResolvedValue({ data: { success: true } });

        render(<SoundSettingsPage />);

        const picker = await screen.findByRole('combobox', { name: 'Nada untuk Tiket baru' });
        fireEvent.change(picker, { target: { value: 'sound-2' } });

        await waitFor(() => {
            expect(api.post).toHaveBeenCalledWith('/sounds/set-active/NEW_TICKET', {
                soundId: 'sound-2',
            });
        });
    });

    it('submits custom sound upload form', async () => {
        (api.post as any).mockResolvedValue({ data: { id: 'sound-new' } });

        render(<SoundSettingsPage />);

        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
        const testFile = new File(['dummy audio content'], 'bell.mp3', { type: 'audio/mp3' });

        Object.defineProperty(fileInput, 'files', {
            value: [testFile],
        });

        fireEvent.change(fileInput);

        const uploadBtn = screen.getByRole('button', { name: /^Unggah$/ });
        fireEvent.click(uploadBtn);

        await waitFor(() => {
            expect(api.post).toHaveBeenCalledWith(
                '/sounds/upload',
                expect.any(FormData)
            );
        });
    });
});
