import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import api from '../../../lib/api';
import { usePushNotifications } from '../../../hooks/usePushNotifications';
import { useCategorySettings } from '../../../features/notifications/hooks/useCategorySettings';
import type { CategorySettings } from '@/components/notifications/types/notification.types';
import { MgSwitch } from '@/components/management/MgmtParts';
import { SetHead } from './SettingsParts';
import { SetEmpty, SetGroup, SetLine, SetSeg, SetSwitchLine, SetTable, SetTd, SetTr } from './SettingsLayout';
import { DesktopNotifierGroup } from './DesktopNotifierGroup';

interface NotificationSettingsProps {
    showAdminTools?: boolean;
}

interface NotificationPreference {
    id: string;
    userId: string;
    inAppEnabled: boolean;
    emailEnabled: boolean;
    pushEnabled: boolean;
    emailAddress: string | null;
    digestEnabled: boolean;
    digestFrequency: 'REALTIME' | 'HOURLY' | 'DAILY' | 'WEEKLY';
    digestTime: string | null;
    quietHoursEnabled: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    timezone: string | null;
    reminderIntensity: 'OFF' | 'GENTLE' | 'MODERATE' | 'ASSERTIVE';
    typeSettings: Record<string, Record<string, boolean>>;
}

const notificationTypes = [
    { key: 'TICKET_CREATED', label: 'Tiket baru', description: 'Saat tiket baru dibuat' },
    { key: 'TICKET_ASSIGNED', label: 'Tiket ditugaskan', description: 'Saat tiket ditugaskan ke Anda' },
    { key: 'TICKET_UPDATED', label: 'Status berubah', description: 'Saat status tiket berubah' },
    { key: 'TICKET_RESOLVED', label: 'Tiket selesai', description: 'Saat tiket diselesaikan' },
    { key: 'TICKET_REPLY', label: 'Balasan baru', description: 'Saat ada yang membalas tiket' },
    { key: 'MENTION', label: 'Disebut', description: 'Saat nama Anda disebut' },
    { key: 'SLA_WARNING', label: 'SLA hampir lewat', description: 'Saat batas SLA sudah dekat' },
    { key: 'SLA_BREACHED', label: 'SLA terlewat', description: 'Saat batas SLA terlewati' },
];

// Default type settings - all enabled by default
const DEFAULT_TYPE_SETTINGS: Record<string, boolean> = {
    inApp: true,
    email: true,
};

// Map camelCase (frontend) to snake_case (backend storage)
const CHANNEL_KEY_MAP: Record<string, string> = {
    inApp: 'in_app',
    email: 'email',
    push: 'push',
};

// Helper to get type setting with fallback to default
// Backend stores with snake_case keys, so we need to convert
const ACTION_ITEM_CATEGORIES = [
    { key: 'TICKET', label: 'Tiket', desc: 'SLA hampir lewat, tiket belum dibalas, atau konfirmasi penyelesaian' },
    { key: 'HARDWARE_REQUEST', label: 'Permintaan hardware', desc: 'Persetujuan manajer, jadwal instalasi, atau serah terima barang' },
    { key: 'EFORM', label: 'E-Form', desc: 'Permintaan akses sistem yang menunggu persetujuan' },
    { key: 'ZOOM', label: 'Zoom', desc: 'Meeting Zoom yang terkonfirmasi hari ini' },
    { key: 'RENEWAL', label: 'Perpanjangan kontrak', desc: 'Kontrak vendor atau lisensi yang habis dalam 7 hari' },
] satisfies Array<{ key: keyof CategorySettings; label: string; desc: string }>;

const DIGEST_OPTIONS = [
    { value: 'REALTIME', label: 'Langsung' },
    { value: 'HOURLY', label: 'Tiap jam' },
    { value: 'DAILY', label: 'Harian' },
    { value: 'WEEKLY', label: 'Mingguan' },
] as const;

const REMINDER_OPTIONS = [
    { value: 'OFF', label: 'Mati' },
    { value: 'GENTLE', label: '1 jam' },
    { value: 'MODERATE', label: '30 menit' },
    { value: 'ASSERTIVE', label: '15 menit' },
] as const;

const getTypeSetting = (
    typeSettings: Record<string, Record<string, boolean>> | undefined,
    notificationType: string,
    channel: string
): boolean => {
    const storageKey = CHANNEL_KEY_MAP[channel] || channel;

    if (!typeSettings || !typeSettings[notificationType]) {
        return DEFAULT_TYPE_SETTINGS[channel] ?? true;
    }

    const value = typeSettings[notificationType][storageKey];
    return value !== undefined ? value : (DEFAULT_TYPE_SETTINGS[channel] ?? true);
};

export const NotificationSettings: React.FC<NotificationSettingsProps> = ({ showAdminTools }) => {
    const queryClient = useQueryClient();
    const { settings: categorySettings, isLoading: catLoading, updateSettings } = useCategorySettings();

    // Push notification hook
    const {
        isSupported: isPushSupported,
        isSubscribed: isPushSubscribed,
        isLoading: isPushLoading,
        isConfigured: isPushConfigured,
        permission: pushPermission,
        subscribe: subscribeToPush,
        unsubscribe: unsubscribeFromPush,
        subscriptionCount,
        isPermissionDenied,
    } = usePushNotifications();

    const { data: preferences, isLoading } = useQuery<NotificationPreference>({
        queryKey: ['notification-preferences'],
        queryFn: () => api.get('/notifications/preferences').then(r => r.data),
    });

    const updateMutation = useMutation({
        mutationFn: (data: Partial<NotificationPreference>) =>
            api.put('/notifications/preferences', data).then(r => r.data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['notification-preferences'] });
            toast.success('Tersimpan', { id: 'notification-prefs-saved' });
        },
        onError: () => {
            toast.error('Gagal menyimpan preferensi');
        },
    });

    const updateTypeSettingsMutation = useMutation({
        mutationFn: (data: { notificationType: string; channels: Record<string, boolean> }) =>
            api.patch('/notifications/preferences/type-settings', data).then(r => r.data),
        onMutate: async (newData) => {
            // Cancel any outgoing refetches
            await queryClient.cancelQueries({ queryKey: ['notification-preferences'] });

            // Snapshot previous value
            const previousPrefs = queryClient.getQueryData<NotificationPreference>(['notification-preferences']);

            // Convert camelCase to snake_case for storage
            const storageChannels: Record<string, boolean> = {};
            Object.entries(newData.channels).forEach(([key, value]) => {
                const storageKey = CHANNEL_KEY_MAP[key] || key;
                storageChannels[storageKey] = value;
            });

            // Optimistically update
            if (previousPrefs) {
                queryClient.setQueryData<NotificationPreference>(['notification-preferences'], {
                    ...previousPrefs,
                    typeSettings: {
                        ...previousPrefs.typeSettings,
                        [newData.notificationType]: {
                            ...previousPrefs.typeSettings?.[newData.notificationType],
                            ...storageChannels,
                        },
                    },
                });
            }

            return { previousPrefs };
        },
        onError: (_err, _newData, context) => {
            // Rollback on error
            if (context?.previousPrefs) {
                queryClient.setQueryData(['notification-preferences'], context.previousPrefs);
            }
            toast.error('Gagal menyimpan pengaturan per jenis');
        },
        onSettled: () => {
            queryClient.invalidateQueries({ queryKey: ['notification-preferences'] });
        },
    });

    const toggleChannel = (channel: string, enabled: boolean) => {
        updateMutation.mutate({ [`${channel}Enabled`]: enabled });
    };

    // Handle push notification toggle
    const handlePushToggle = async (enabled: boolean) => {
        if (enabled) {
            const success = await subscribeToPush();
            if (success) {
                toggleChannel('push', true);
                toast.success('Notifikasi browser aktif');
            } else {
                if (isPermissionDenied) {
                    toast.error('Notifikasi browser diblokir. Izinkan di pengaturan browser.');
                } else {
                    toast.error('Gagal mengaktifkan notifikasi browser');
                }
            }
        } else {
            const success = await unsubscribeFromPush();
            if (success) {
                toggleChannel('push', false);
                toast.success('Notifikasi browser nonaktif');
            }
        }
    };

    // Get push notification status description
    const getPushDescription = (): string => {
        if (!isPushSupported) return 'Tidak didukung di browser ini';
        if (!isPushConfigured) return 'Belum dikonfigurasi (VAPID key belum diisi)';
        if (isPermissionDenied) return 'Diblokir — izinkan di pengaturan browser';
        if (isPushSubscribed) return `Aktif di ${subscriptionCount} perangkat`;
        return 'Web Push di browser ini, tetap masuk saat aplikasi ditutup (butuh HTTPS)';
    };



    const updateTypeSetting = (notificationType: string, channel: string, enabled: boolean) => {
        updateTypeSettingsMutation.mutate({
            notificationType,
            channels: { [channel]: enabled },
        });
    };



    if (isLoading) {
        return <SetEmpty><Loader2 className="inline w-4 h-4 animate-spin mr-2" aria-hidden="true" />Memuat preferensi…</SetEmpty>;
    }

    if (!preferences) return null;

    return (
        <div>
            <SetHead title="Notifikasi" sub="Pilih cara Anda menerima notifikasi. Setiap perubahan tersimpan otomatis." />

            <SetGroup title="Kanal">
                <SetSwitchLine label="Di aplikasi" sub="Lonceng dan daftar notifikasi di iDesk" checked={preferences.inAppEnabled} onChange={(v) => toggleChannel('inApp', v)} />
                <SetSwitchLine label="Email" sub={preferences.emailAddress || 'Belum ada email terdaftar'} checked={preferences.emailEnabled} onChange={(v) => toggleChannel('email', v)} />
                <SetLine label="Browser" sub={getPushDescription()} end>
                    {isPushLoading && <Loader2 className="w-4 h-4 animate-spin text-[var(--td-text-3)]" aria-label="Memproses" />}
                    <MgSwitch checked={isPushSubscribed && preferences.pushEnabled} onChange={handlePushToggle} label="Notifikasi browser"
                        disabled={!isPushSupported || !isPushConfigured || isPushLoading} />
                </SetLine>
            </SetGroup>

            <DesktopNotifierGroup />

            <SetGroup title="Waktu">
                <SetSwitchLine label="Ringkasan berkala" sub="Gabungkan notifikasi menjadi satu ringkasan" checked={preferences.digestEnabled} onChange={(v) => updateMutation.mutate({ digestEnabled: v })} />
                {preferences.digestEnabled && (
                    <SetLine label="Kirim ringkasan" end>
                        <SetSeg label="Frekuensi ringkasan" value={preferences.digestFrequency} options={DIGEST_OPTIONS}
                            onChange={(v) => updateMutation.mutate({ digestFrequency: v })} />
                        {(preferences.digestFrequency === 'DAILY' || preferences.digestFrequency === 'WEEKLY') && (
                            <input type="time" aria-label="Jam kirim ringkasan" className="mg-input set-ctl-sm" value={preferences.digestTime || '09:00'}
                                onChange={(e) => updateMutation.mutate({ digestTime: e.target.value })} />
                        )}
                    </SetLine>
                )}
                <SetSwitchLine label="Jam tenang" sub="Notifikasi ditahan pada rentang jam ini" checked={preferences.quietHoursEnabled} onChange={(v) => updateMutation.mutate({ quietHoursEnabled: v })} />
                {preferences.quietHoursEnabled && (
                    <SetLine label="Rentang" end>
                        <span className="sla-time">
                            <input type="time" aria-label="Mulai jam tenang" className="mg-input set-ctl-sm" value={preferences.quietHoursStart || '22:00'}
                                onChange={(e) => updateMutation.mutate({ quietHoursStart: e.target.value })} />
                            sampai
                            <input type="time" aria-label="Selesai jam tenang" className="mg-input set-ctl-sm" value={preferences.quietHoursEnd || '07:00'}
                                onChange={(e) => updateMutation.mutate({ quietHoursEnd: e.target.value })} />
                        </span>
                    </SetLine>
                )}
                <SetLine label="Pengingat tugas" sub="Seberapa sering pekerjaan tertunda diingatkan" end>
                    <SetSeg label="Intensitas pengingat" value={preferences.reminderIntensity} options={REMINDER_OPTIONS}
                        onChange={(v) => updateMutation.mutate({ reminderIntensity: v })} />
                </SetLine>
            </SetGroup>

            <SetGroup title="Kategori tugas" sub="Kategori yang dimatikan tidak muncul di daftar tugas Anda.">
                {catLoading || !categorySettings
                    ? <SetEmpty>{catLoading ? 'Memuat…' : 'Kategori tugas belum bisa dimuat.'}</SetEmpty>
                    : ACTION_ITEM_CATEGORIES.map(({ key, label, desc }) => (
                        <SetSwitchLine key={key} label={label} sub={desc} checked={Boolean(categorySettings[key])} onChange={() => updateSettings({ [key]: !categorySettings[key] })} />
                    ))}
            </SetGroup>

            <SetGroup title="Per jenis notifikasi" sub="Kanal yang dimatikan di atas tidak bisa dipilih di sini." flush>
                <SetTable label="Kanal per jenis notifikasi" cols="minmax(0, 1fr) 88px 88px" head={['Jenis', 'Di aplikasi', 'Email']} className="set-table-check">
                    {notificationTypes.map((type) => (
                        <SetTr key={type.key}>
                            <SetTd main><b>{type.label}</b><small>{type.description}</small></SetTd>
                            <SetTd label="Di aplikasi"><input type="checkbox" className="mg-check" aria-label={`${type.label} di aplikasi`}
                                checked={getTypeSetting(preferences.typeSettings, type.key, 'inApp')}
                                onChange={(e) => updateTypeSetting(type.key, 'inApp', e.target.checked)} disabled={!preferences.inAppEnabled} /></SetTd>
                            <SetTd label="Email"><input type="checkbox" className="mg-check" aria-label={`${type.label} lewat email`}
                                checked={getTypeSetting(preferences.typeSettings, type.key, 'email')}
                                onChange={(e) => updateTypeSetting(type.key, 'email', e.target.checked)} disabled={!preferences.emailEnabled} /></SetTd>
                        </SetTr>
                    ))}
                </SetTable>
            </SetGroup>
        </div>
    );
};

export default NotificationSettings;
