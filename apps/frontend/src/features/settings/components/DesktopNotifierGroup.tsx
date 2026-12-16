import React from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDesktopNotifier } from '@/components/notifications/useDesktopNotifier';
import type { DesktopDisplayMode } from '@/lib/desktopNotifier';
import { SetGroup, SetLine, SetSeg, SetStatus } from './SettingsLayout';

const MODES: readonly { value: DesktopDisplayMode; label: string }[] = [
    { value: 'both', label: 'Keduanya' },
    { value: 'toast', label: 'Toast' },
    { value: 'popup', label: 'Popup' },
];

/** SJA Desktop Notifier on this computer: status, test, download and how notifications appear. */
export const DesktopNotifierGroup: React.FC = () => {
    const { isActive, isTesting, pref, selectMode, sendQuickTest, downloadUrl } = useDesktopNotifier();
    return (
        <SetGroup title="Aplikasi desktop" sub="SJA Notifier memunculkan pop-up di Windows saat ada tiket baru atau perubahan status.">
            <SetLine label="Di komputer ini" end>
                {isActive === null ? <SetStatus tone="gray">Memeriksa…</SetStatus>
                    : isActive ? <SetStatus tone="green">Aktif</SetStatus> : <SetStatus tone="gray">Belum aktif</SetStatus>}
                <Button type="button" variant="subtle" size="sm" onClick={() => void sendQuickTest()} loading={isTesting}>Tes</Button>
                <a className="idesk-btn is-soft" href={downloadUrl} download><Download aria-hidden="true" />Unduh</a>
            </SetLine>
            <SetLine label="Cara tampil" sub="Toast di pojok kanan bawah, popup di tengah layar." end>
                <SetSeg label="Cara tampil notifikasi desktop" value={pref.mode} options={MODES} onChange={(m) => void selectMode(m)} />
            </SetLine>
        </SetGroup>
    );
};
