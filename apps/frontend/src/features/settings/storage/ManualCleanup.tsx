import React, { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Button } from '@/components/ui/button';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { SetChecks, SetGroup, SetLine } from '@/features/settings/components/SettingsLayout';
import type { CleanupRange } from './storageModel';

const WHAT = [
    { value: 'deleteAttachments', label: 'Lampiran' },
    { value: 'deleteNotes', label: 'Catatan internal' },
    { value: 'deleteDiscussions', label: 'Diskusi' },
] as const;
type WhatKey = (typeof WHAT)[number]['value'];

interface Props {
    loading: boolean;
    onPreview: (range: CleanupRange) => void;
}

export const ManualCleanup: React.FC<Props> = ({ loading, onPreview }) => {
    const [range, setRange] = useState<CleanupRange>({
        fromDate: '', toDate: '', deleteAttachments: true, deleteNotes: true, deleteDiscussions: true, onlyResolvedTickets: true,
    });
    const picked = WHAT.filter((w) => range[w.value]).map((w) => w.value as string);
    const toggle = (v: string) => setRange((r) => ({ ...r, [v]: !r[v as WhatKey] }));
    const ready = range.fromDate && range.toDate && picked.length > 0;

    return (
        <SetGroup title="Hapus manual" sub="Hapus data dalam rentang tanggal tertentu. Kamu lihat dulu jumlahnya sebelum dihapus."
            actions={<Button variant="soft" size="sm" disabled={!ready} loading={loading} onClick={() => onPreview(range)}>Lihat yang akan dihapus</Button>}>
            <SetLine label="Rentang tanggal">
                <span className="set-range">
                    <ModernDatePicker value={range.fromDate ? parseISO(range.fromDate) : undefined} placeholder="Dari"
                        maxDate={range.toDate ? parseISO(range.toDate) : undefined}
                        onChange={(d) => setRange((r) => ({ ...r, fromDate: format(d, 'yyyy-MM-dd') }))} />
                    <span>sampai</span>
                    <ModernDatePicker value={range.toDate ? parseISO(range.toDate) : undefined} placeholder="Sampai"
                        minDate={range.fromDate ? parseISO(range.fromDate) : undefined}
                        onChange={(d) => setRange((r) => ({ ...r, toDate: format(d, 'yyyy-MM-dd') }))} />
                </span>
            </SetLine>
            <SetLine label="Yang dihapus">
                <SetChecks label="Data yang dihapus" options={WHAT} value={picked} onToggle={toggle} />
            </SetLine>
            <SetLine label="Batas" end>
                <label className="set-check">
                    <input type="checkbox" className="mg-check" checked={range.onlyResolvedTickets}
                        onChange={(e) => setRange((r) => ({ ...r, onlyResolvedTickets: e.target.checked }))} />
                    <span>Hanya dari tiket selesai</span>
                </label>
            </SetLine>
        </SetGroup>
    );
};
