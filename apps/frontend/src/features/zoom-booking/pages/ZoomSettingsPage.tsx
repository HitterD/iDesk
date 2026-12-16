import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { SetHead } from '@/features/settings/components/SettingsParts';
import { SetSeg } from '@/features/settings/components/SettingsLayout';
import { useSyncMeetings } from '../hooks';
import { ZoomAuditLogsViewer } from '../components/ZoomAuditLogsViewer';
import { ZoomAccounts } from '../settings/ZoomAccounts';
import { ZoomBookings } from '../settings/ZoomBookings';
import { ZoomRules } from '../settings/ZoomRules';
import '@/components/management/management.css';

type View = 'rules' | 'accounts' | 'bookings' | 'logs';
const VIEWS: { value: View; label: string }[] = [
    { value: 'rules', label: 'Aturan' },
    { value: 'accounts', label: 'Akun' },
    { value: 'bookings', label: 'Booking' },
    { value: 'logs', label: 'Log' },
];

export function ZoomSettingsPage() {
    const [view, setView] = useState<View>('rules');
    const sync = useSyncMeetings();
    const qc = useQueryClient();

    const syncNow = async () => {
        try {
            const res = await sync.mutateAsync();
            void qc.invalidateQueries({ queryKey: ['admin-zoom-accounts'] });
            void qc.invalidateQueries({ queryKey: ['admin-zoom-bookings'] });
            if (res && res.updatedCount === 0) toast.info('Sinkronisasi selesai, data sudah terbaru', { id: 'zoom-calendar-sync' });
        } catch {
            toast.error('Gagal sinkronisasi dengan Zoom', { id: 'zoom-calendar-sync' });
        }
    };

    return (
        <div>
            <SetHead title="Zoom" sub="Aturan booking, akun Zoom perusahaan dan riwayatnya."
                actions={<Button variant="subtle" size="sm" onClick={syncNow} loading={sync.isPending}><RefreshCw className="h-3.5 w-3.5" />Sinkronkan dengan Zoom</Button>} />
            <div className="set-subnav"><SetSeg label="Bagian Zoom" value={view} onChange={setView} options={VIEWS} /></div>
            {view === 'rules' && <ZoomRules />}
            {view === 'accounts' && <ZoomAccounts />}
            {view === 'bookings' && <ZoomBookings />}
            {view === 'logs' && <ZoomAuditLogsViewer />}
        </div>
    );
}
