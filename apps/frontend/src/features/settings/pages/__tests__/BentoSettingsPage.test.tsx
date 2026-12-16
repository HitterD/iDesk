import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ user: { id: 'u1', role: 'USER', fullName: 'Test User' }, setTheme: vi.fn(), toastInfo: vi.fn() }));
vi.mock('@/stores/useAuth', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/components/theme-provider', () => ({ useTheme: () => ({ theme: 'light', setTheme: state.setTheme }) }));
vi.mock('sonner', () => ({ toast: { info: state.toastInfo, success: vi.fn(), error: vi.fn() } }));
vi.mock('../../components/ProfileSettingsForm', async () => {
    const { useReportUnsaved } = await import('../../components/SettingsUnsaved');
    const ProfileSettingsForm = () => {
        const [dirty, setDirty] = React.useState(false);
        useReportUnsaved(dirty);
        return <div>Profile form<button type="button" onClick={() => setDirty(true)}>Ubah nama</button></div>;
    };
    return { ProfileSettingsForm };
});
vi.mock('../../components/SecuritySettingsForm', () => ({ SecuritySettingsForm: () => <div>Security form</div> }));
vi.mock('../../components/NotificationSettings', () => ({ NotificationSettings: () => <div>Notification form</div> }));
vi.mock('../SoundSettingsPage', () => ({ SoundSettingsPage: () => <div>Sound form</div> }));
vi.mock('../../components/MySignatureSettings', () => ({ MySignatureSettings: () => <div>My signature settings</div> }));
vi.mock('../../components/QuickRepliesSettings', () => ({ QuickRepliesSettings: () => <div>Quick replies form</div> }));
import { BentoSettingsPage } from '../BentoSettingsPage';

const ShowPath = () => {
    const { pathname, hash } = useLocation();
    return <output aria-label="path">{pathname + hash}</output>;
};

function renderPage(path = '/settings/profile') {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <Routes><Route path="/settings/:tab" element={<><BentoSettingsPage /><ShowPath /></>} /></Routes>
        </MemoryRouter>,
    );
}

describe('Settings navigation', () => {
    beforeEach(() => {
        state.user.role = 'USER';
        state.toastInfo.mockClear();
        state.setTheme.mockClear();
    });

    it('shows the Indonesian header and keeps admin tabs hidden from ordinary users', () => {
        renderPage();
        expect(screen.getByText('Kelola akun, preferensi, dan konfigurasi sistem')).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'SLA' })).not.toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Profil' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Profile form')).toBeInTheDocument();
    });

    it('shows the admin groups to admins', () => {
        state.user.role = 'ADMIN';
        renderPage('/settings/profile');
        expect(screen.getByRole('tab', { name: 'SLA' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Integrasi aplikasi' })).toBeInTheDocument();
    });

    it('switches tabs and changes the theme', async () => {
        renderPage('/settings/appearance');
        await userEvent.click(screen.getByRole('radio', { name: 'Gelap' }));
        expect(state.setTheme).toHaveBeenCalledWith('dark');
        await userEvent.click(screen.getByRole('tab', { name: 'Keamanan' }));
        expect(screen.getByText('Security form')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('tab', { name: 'Tanda tangan' }));
        expect(screen.getByText('My signature settings')).toBeInTheDocument();
    });

    it('shows notifications and sound together on one tab', async () => {
        renderPage('/settings/notifications');
        expect(screen.getByText('Notification form')).toBeInTheDocument();
        expect(await screen.findByText('Sound form')).toBeInTheDocument();
    });

    it('keeps the old sound link working', () => {
        renderPage('/settings/sound');
        expect(screen.getByLabelText('path')).toHaveTextContent('/settings/notifications#suara');
        expect(state.toastInfo).not.toHaveBeenCalled();
    });

    it('sends a non-admin on an admin tab to Profil with a short message', () => {
        renderPage('/settings/sla');
        expect(screen.getByLabelText('path')).toHaveTextContent('/settings/profile');
        expect(state.toastInfo).toHaveBeenCalledWith('Halaman pengaturan itu hanya untuk admin.', expect.anything());
    });

    it('sends an unknown tab to Profil with a short message', () => {
        renderPage('/settings/tidak-ada');
        expect(screen.getByLabelText('path')).toHaveTextContent('/settings/profile');
        expect(state.toastInfo).toHaveBeenCalledWith('Halaman pengaturan itu tidak ditemukan.', expect.anything());
    });

    it('asks before leaving a tab with unsaved changes', async () => {
        renderPage('/settings/profile');
        await userEvent.click(screen.getByRole('button', { name: 'Ubah nama' }));
        await userEvent.click(screen.getByRole('tab', { name: 'Keamanan' }));
        expect(screen.getByText('Buang perubahan?')).toBeInTheDocument();
        expect(screen.getByText('Profile form')).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Tetap di sini' }));
        expect(screen.queryByText('Buang perubahan?')).not.toBeInTheDocument();
        expect(screen.getByLabelText('path')).toHaveTextContent('/settings/profile');

        await userEvent.click(screen.getByRole('tab', { name: 'Keamanan' }));
        await userEvent.click(screen.getByRole('button', { name: 'Buang dan pindah' }));
        expect(screen.getByText('Security form')).toBeInTheDocument();
    });

    it('switches without asking when nothing changed', async () => {
        renderPage('/settings/profile');
        await userEvent.click(screen.getByRole('tab', { name: 'Keamanan' }));
        expect(screen.queryByText('Buang perubahan?')).not.toBeInTheDocument();
        expect(screen.getByText('Security form')).toBeInTheDocument();
    });
});
