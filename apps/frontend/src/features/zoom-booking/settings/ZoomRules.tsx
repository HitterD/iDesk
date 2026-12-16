import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { SetEmpty, SetGroup, SetLine, SetSeg, SetSwitchLine } from '@/features/settings/components/SettingsLayout';
import { SetSaveBar, useReportUnsaved } from '@/features/settings/components/SettingsUnsaved';
import { useUpdateZoomSettings, useZoomSettings } from '../hooks';
import { BlockedDatesPicker } from '../components/BlockedDatesPicker';
import type { ZoomSettings } from '../types';

const DURATIONS = [30, 60, 90, 120].map((m) => ({ value: String(m), label: m < 60 ? `${m} mnt` : `${m / 60} jam`.replace('.5', ',5') }));
const INTERVALS = [15, 30, 60].map((m) => ({ value: String(m), label: `${m} mnt` }));
type Form = Partial<ZoomSettings>;

const Num: React.FC<{ id: string; value: number; unit: string; onChange: (v: number) => void }> = ({ id, value, unit, onChange }) => (
    <span className="set-days">
        <input id={id} type="number" min={1} className="mg-input" value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <span>{unit}</span>
    </span>
);

export const ZoomRules: React.FC = () => {
    const { data, isLoading } = useZoomSettings();
    const update = useUpdateZoomSettings();
    const [form, setForm] = useState<Form>({});
    useEffect(() => { if (data) setForm(data); }, [data]);
    const isDirty = Boolean(data && JSON.stringify(form) !== JSON.stringify(data));
    useReportUnsaved(isDirty);
    const set = (p: Form) => setForm((f) => ({ ...f, ...p }));

    const save = async () => {
        try { await update.mutateAsync(form); toast.success('Aturan booking Zoom disimpan'); }
        catch (e) { toast.error((e as { response?: { data?: { message?: string } } }).response?.data?.message || 'Gagal menyimpan aturan'); }
    };

    if (isLoading || !data) return <SetEmpty>Memuat aturan booking…</SetEmpty>;
    return (
        <>
            <SetGroup title="Waktu booking">
                <SetLine label="Durasi bawaan">
                    <SetSeg label="Durasi bawaan" value={String(form.defaultDurationMinutes ?? 60)} options={DURATIONS} onChange={(v) => set({ defaultDurationMinutes: Number(v) })} />
                </SetLine>
                <SetLine label="Jarak antar slot">
                    <SetSeg label="Jarak antar slot" value={String(form.slotIntervalMinutes ?? 30)} options={INTERVALS} onChange={(v) => set({ slotIntervalMinutes: Number(v) })} />
                </SetLine>
                <SetLine label="Jam operasional" sub="Rentang jam yang boleh dipesan.">
                    <span className="set-range">
                        <input type="time" className="mg-input" aria-label="Jam mulai" value={form.slotStartTime ?? '08:00'} onChange={(e) => set({ slotStartTime: e.target.value })} />
                        <span>sampai</span>
                        <input type="time" className="mg-input" aria-label="Jam selesai" value={form.slotEndTime ?? '18:00'} onChange={(e) => set({ slotEndTime: e.target.value })} />
                    </span>
                </SetLine>
                <SetLine label="Bisa dipesan" htmlFor="zm-adv" sub="Paling jauh berapa hari ke depan.">
                    <Num id="zm-adv" value={form.advanceBookingDays ?? 30} unit="hari ke depan" onChange={(v) => set({ advanceBookingDays: v })} />
                </SetLine>
            </SetGroup>
            <SetGroup title="Batas pemakaian">
                <SetLine label="Maksimal per orang" htmlFor="zm-max" hint="Admin tidak dibatasi.">
                    <Num id="zm-max" value={form.maxBookingPerUserPerDay ?? 5} unit="booking per hari" onChange={(v) => set({ maxBookingPerUserPerDay: v })} />
                </SetLine>
                <SetSwitchLine label="Wajib isi deskripsi" sub="Pemesan harus menulis keperluan meeting." checked={form.requireDescription ?? false}
                    onChange={(v) => set({ requireDescription: v })} />
            </SetGroup>
            <SetGroup title="Tanggal tidak bisa dipesan" sub="Misalnya hari libur atau jadwal perawatan.">
                <SetLine label="Tanggal" wide>
                    <BlockedDatesPicker blockedDates={form.blockedDates ?? []} onChange={(blockedDates) => set({ blockedDates })} />
                </SetLine>
            </SetGroup>
            <SetSaveBar isDirty={isDirty} saving={update.isPending} onCancel={() => setForm(data)} onSave={save} saveLabel="Simpan aturan" />
        </>
    );
};
