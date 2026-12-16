import React, { useState, useEffect, useRef } from 'react';
import { SetHead } from '../components/SettingsParts';
import { SetEmpty, SetGroup, SetLine, SetStatus, SetSwitchLine, SetTable, SetTd, SetTr } from '../components/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Upload, Play, Trash2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { useAuth } from '@/stores/useAuth';
import { useSoundNotification, type NotificationEventType } from '@/hooks/useSoundNotification';
import { cn } from '@/lib/utils';

interface NotificationSound {
    id: string;
    eventType: NotificationEventType | string;
    soundName: string;
    soundUrl: string;
    isDefault: boolean;
    isActive: boolean;
}

const EVENT_TYPE_CONFIG: Record<NotificationEventType, { label: string; desc: string }> = {
    NEW_TICKET: {
        label: 'Tiket baru',
        desc: 'Saat tiket atau permohonan baru masuk',
    },
    MESSAGE: {
        label: 'Pesan baru',
        desc: 'Saat ada balasan baru di tiket',
    },
    ASSIGNED: {
        label: 'Tiket ditugaskan',
        desc: 'Saat tiket ditugaskan ke Anda',
    },
    RESOLVED: {
        label: 'Tiket selesai',
        desc: 'Saat tiket selesai atau instalasi dikonfirmasi',
    },
    CRITICAL: {
        label: 'Insiden kritis',
        desc: 'Saat ada insiden prioritas tertinggi',
    },
    SLA_WARNING: {
        label: 'SLA hampir lewat',
        desc: 'Saat batas SLA sudah dekat',
    },
    SLA_BREACH: {
        label: 'SLA terlewat',
        desc: 'Saat batas SLA terlewati',
    },
};

export const SoundSettingsPage: React.FC = () => {
    const [sounds, setSounds] = useState<NotificationSound[]>([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [selectedUploadEvent, setSelectedUploadEvent] = useState<NotificationEventType>('NEW_TICKET');
    const [customName, setCustomName] = useState('');
    const [playingUrl, setPlayingUrl] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    // Notification sounds are shared by everyone, so only admins may add or switch them.
    const canManage = useAuth((s) => s.user?.role === 'ADMIN');

    const {
        enabled,
        volume,
        setEnabled,
        setVolume,
        testSound,
        previewSoundUrl,
        clearCache,
    } = useSoundNotification();

    useEffect(() => {
        fetchSounds();
    }, []);

    const fetchSounds = async () => {
        setLoading(true);
        try {
            const response = await api.get<NotificationSound[]>('/sounds');
            if (response.data) {
                setSounds(response.data);
            }
        } catch (error) {
            console.error('Failed to fetch notification sounds:', error);
            toast.error('Gagal memuat daftar nada dering notifikasi');
        } finally {
            setLoading(false);
        }
    };

    const handleUpload = async (e: React.FormEvent) => {
        e.preventDefault();
        const file = fileInputRef.current?.files?.[0];
        if (!file) {
            toast.error('Pilih file audio terlebih dahulu');
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            toast.error('Ukuran file maksimal 5MB');
            return;
        }

        setUploading(true);
        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('eventType', selectedUploadEvent);
            if (customName.trim()) {
                formData.append('name', customName.trim());
            }

            await api.post('/sounds/upload', formData);

            toast.success('File suara kustom berhasil diunggah!');
            clearCache();
            setCustomName('');
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
            await fetchSounds();
        } catch (error: any) {
            console.error('Upload sound error:', error);
            toast.error(error.response?.data?.message || 'Gagal mengunggah file suara kustom');
        } finally {
            setUploading(false);
        }
    };

    const handleSetActive = async (eventType: NotificationEventType, soundId: string) => {
        try {
            await api.post(`/sounds/set-active/${eventType}`, { soundId });
            toast.success('Suara aktif untuk event berhasil diperbarui');
            clearCache();
            await fetchSounds();
        } catch (error) {
            console.error('Failed to set active sound:', error);
            toast.error('Gagal memperbarui suara aktif');
        }
    };

    const handleDelete = async (soundId: string) => {
        if (!window.confirm('Apakah Anda yakin ingin menghapus suara kustom ini?')) {
            return;
        }

        try {
            await api.delete(`/sounds/${soundId}`);
            toast.success('Suara kustom berhasil dihapus');
            clearCache();
            await fetchSounds();
        } catch (error: any) {
            console.error('Delete sound error:', error);
            toast.error(error.response?.data?.message || 'Gagal menghapus suara');
        }
    };

    const handlePlayPreview = async (url: string) => {
        setPlayingUrl(url);
        await previewSoundUrl(url);
        setTimeout(() => {
            setPlayingUrl(null);
        }, 2000);
    };

    // Group sounds by event type (case-insensitive & separator-tolerant match)
    const groupedSounds = (Object.keys(EVENT_TYPE_CONFIG) as NotificationEventType[]).reduce(
        (acc, eventType) => {
            const normalizedKey = eventType.toLowerCase().replace(/[-\s]/g, '_');
            acc[eventType] = sounds.filter((s) => {
                const sType = String(s.eventType || '').toLowerCase().replace(/[-\s]/g, '_');
                return sType === normalizedKey;
            });
            return acc;
        },
        {} as Record<NotificationEventType, NotificationSound[]>
    );

    const eventTypes = Object.keys(EVENT_TYPE_CONFIG) as NotificationEventType[];
    const customSounds = sounds.filter((sound) => !sound.isDefault);
    const reload = () => { clearCache(); void fetchSounds(); toast.success('Daftar suara dimuat ulang'); };

    return (
        <div>
            <SetHead title="Suara" sub="Bunyi untuk tiket baru, balasan, dan SLA kritis. Tersimpan otomatis."
                actions={<Button variant="subtle" size="sm" onClick={reload}><RefreshCw className={cn(loading && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />Muat ulang</Button>} />

            <SetGroup title="Di browser ini">
                <SetSwitchLine label="Bunyikan notifikasi" sub="Nada berbunyi saat ada tiket masuk, pesan baru, atau eskalasi SLA." checked={enabled} onChange={setEnabled} />
                <SetLine label="Volume" end>
                    <Slider value={[volume * 100]} onValueChange={([val]) => setVolume(val / 100)} max={100} step={5} disabled={!enabled}
                        className="snd-volume" aria-label="Volume" />
                    <span className="snd-pct">{Math.round(volume * 100)}%</span>
                    <Button variant="subtle" size="sm" onClick={() => testSound('NEW_TICKET')} disabled={!enabled}><Play aria-hidden="true" />Coba</Button>
                </SetLine>
            </SetGroup>

            <SetGroup title="Nada per jenis notifikasi" sub={canManage ? 'Berlaku untuk semua pengguna.' : 'Diatur oleh admin.'} flush>
                {loading ? <SetEmpty>Memuat daftar nada…</SetEmpty> : (
                    <SetTable label="Nada per jenis notifikasi" cols="minmax(0, 1.2fr) minmax(180px, 1fr) 36px" head={['Jenis', 'Nada', '']}>
                        {eventTypes.map((eventType) => (
                            <SoundRow key={eventType} eventType={eventType} options={groupedSounds[eventType] ?? []} canManage={canManage}
                                playing={playingUrl} onPlay={(url) => void (url ? handlePlayPreview(url) : testSound(eventType))}
                                onPick={(id) => void handleSetActive(eventType, id)} />
                        ))}
                    </SetTable>
                )}
            </SetGroup>

            {canManage && (
                <SetGroup title="Suara unggahan" sub="MP3, WAV, OGG, M4A, atau AAC, maksimal 5 MB. Setelah diunggah, pilih di tabel di atas." flush>
                    <form onSubmit={handleUpload} className="snd-upload">
                        <select aria-label="Untuk jenis notifikasi" className="mg-input" value={selectedUploadEvent}
                            onChange={(e) => setSelectedUploadEvent(e.target.value as NotificationEventType)}>
                            {eventTypes.map((eventType) => <option key={eventType} value={eventType}>{EVENT_TYPE_CONFIG[eventType].label}</option>)}
                        </select>
                        <input aria-label="Nama suara (opsional)" className="mg-input" placeholder="Nama suara (opsional)" value={customName} onChange={(e) => setCustomName(e.target.value)} />
                        <input ref={fileInputRef} type="file" aria-label="Berkas audio" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm" disabled={uploading} className="snd-file" />
                        <Button variant="primary" type="submit" disabled={uploading} loading={uploading}><Upload aria-hidden="true" />Unggah</Button>
                    </form>
                    {customSounds.length > 0 && (
                        <SetTable label="Suara unggahan" cols="minmax(0, 1fr) minmax(0, 1fr) 90px 36px" head={['Nama', 'Jenis', 'Status', '']}>
                            {customSounds.map((sound) => (
                                <SetTr key={sound.id}>
                                    <SetTd main><b>{sound.soundName}</b></SetTd>
                                    <SetTd label="Jenis">{EVENT_TYPE_CONFIG[sound.eventType as NotificationEventType]?.label ?? sound.eventType}</SetTd>
                                    <SetTd label="Status">{sound.isActive ? <SetStatus tone="green">Dipakai</SetStatus> : <SetStatus tone="gray">Tidak dipakai</SetStatus>}</SetTd>
                                    <SetTd end>
                                        <button type="button" className="res-icon-btn" onClick={() => void handleDelete(sound.id)} aria-label={`Hapus ${sound.soundName}`}><Trash2 aria-hidden="true" /></button>
                                    </SetTd>
                                </SetTr>
                            ))}
                        </SetTable>
                    )}
                </SetGroup>
            )}
        </div>
    );
};

interface SoundRowProps {
    eventType: NotificationEventType;
    options: NotificationSound[];
    canManage: boolean;
    playing: string | null;
    onPlay: (url: string | null) => void;
    onPick: (soundId: string) => void;
}

/** One notification type: its active tone, a picker for admins, and a play button. */
const SoundRow: React.FC<SoundRowProps> = ({ eventType, options, canManage, playing, onPlay, onPick }) => {
    const cfg = EVENT_TYPE_CONFIG[eventType];
    const active = options.find((sound) => sound.isActive);
    return (
        <SetTr>
            <SetTd main><b>{cfg.label}</b><small>{cfg.desc}</small></SetTd>
            <SetTd label="Nada">
                {canManage && options.length > 1 ? (
                    <select className="mg-input" aria-label={`Nada untuk ${cfg.label}`} value={active?.id ?? ''} onChange={(e) => onPick(e.target.value)}>
                        {!active && <option value="">Bawaan aplikasi</option>}
                        {options.map((sound) => <option key={sound.id} value={sound.id}>{sound.soundName}{sound.isDefault ? '' : ' (unggahan)'}</option>)}
                    </select>
                ) : <span>{active?.soundName ?? 'Bawaan aplikasi'}</span>}
            </SetTd>
            <SetTd end>
                <button type="button" className={cn('res-icon-btn', active && playing === active.soundUrl && 'is-playing')}
                    onClick={() => onPlay(active?.soundUrl ?? null)} aria-label={`Dengarkan nada ${cfg.label}`}><Play aria-hidden="true" /></button>
            </SetTd>
        </SetTr>
    );
};

export default SoundSettingsPage;
