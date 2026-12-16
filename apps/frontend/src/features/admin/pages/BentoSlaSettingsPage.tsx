import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import { SetHead } from '@/features/settings/components/SettingsParts';
import { SetSaveBar, useReportUnsaved } from '@/features/settings/components/SettingsUnsaved';
import { SlaTargetsTable } from '../sla/SlaTargetsTable';
import { SlaAddPriority } from '../sla/SlaAddPriority';
import { SlaWorkHours } from '../sla/SlaWorkHours';
import { SlaHolidays } from '../sla/SlaHolidays';
import { useSlaDrafts } from '../sla/useSlaDrafts';
import { useHolidayActions, useSaveSla, useSlaActions, useSlaQueries } from '../sla/useSlaSettings';
import { priorityMeta, type BusinessHoursConfig, type SlaConfig } from '../sla/slaModel';
import { holidayLabel } from '../sla/workHoursModel';
import '../sla/sla.css';

type Confirm = { kind: 'reset' } | { kind: 'priority'; config: SlaConfig } | { kind: 'holiday'; date: string };

const SectionHead: React.FC<{ title: string; sub: string }> = ({ title, sub }) => (
    <div className="sla-sec-head"><h3>{title}</h3><p>{sub}</p></div>
);

const confirmText = (c: Confirm) => {
    if (c.kind === 'reset') return { title: 'Kembalikan target bawaan?', description: 'Semua target prioritas kembali ke nilai bawaan iDesk dan prioritas tambahan dihapus. Jam kerja dan hari libur tidak berubah.', confirm: 'Kembalikan' };
    if (c.kind === 'priority') return { title: `Hapus prioritas ${priorityMeta(c.config.priority).label}?`, description: 'Target untuk prioritas ini dihapus.', confirm: 'Hapus' };
    return { title: 'Hapus hari libur?', description: `${holidayLabel(c.date)} ${c.date.slice(0, 4)} kembali dihitung sebagai hari kerja.`, confirm: 'Hapus' };
};

const SlaSettingsBody: React.FC<{ configs: SlaConfig[]; hours: BusinessHoursConfig | undefined; workMinutesPerDay: number }> = ({ configs, hours, workMinutesPerDay }) => {
    const state = useSlaDrafts(configs, hours, workMinutesPerDay);
    const save = useSaveSla();
    const actions = useSlaActions();
    const holidays = useHolidayActions();
    const [confirm, setConfirm] = useState<Confirm | null>(null);
    const isDirty = state.changedCount > 0;
    useReportUnsaved(isDirty);

    const onSave = () => {
        if (state.hasErrors) { toast.error('Periksa isian yang ditandai merah dulu'); return; }
        save.mutate(state.payload());
    };
    const onConfirm = () => {
        if (!confirm) return;
        if (confirm.kind === 'reset') actions.reset.mutate();
        if (confirm.kind === 'priority') actions.remove.mutate(confirm.config.id);
        if (confirm.kind === 'holiday') holidays.remove.mutate(confirm.date);
        setConfirm(null);
    };
    const text = confirm ? confirmText(confirm) : null;

    return (
        <div className="sla-page">
            <SetHead title="SLA" sub="Batas waktu tim untuk merespon dan menyelesaikan tiket. Jam di luar jam kerja dan hari libur tidak dihitung, kecuali prioritas yang memakai 24/7."
                actions={<Button type="button" variant="subtle" onClick={() => setConfirm({ kind: 'reset' })} disabled={actions.reset.isPending}><RotateCcw aria-hidden="true" />Kembalikan bawaan</Button>} />
            <section aria-labelledby="sla-targets">
                <h3 id="sla-targets" className="sr-only">Target per prioritas</h3>
                <SlaTargetsTable configs={configs} drafts={state.drafts} errors={state.errors} changed={state.changed} workMinutesPerDay={workMinutesPerDay}
                    onChange={state.setRow} onDelete={(config) => setConfirm({ kind: 'priority', config })}
                    footer={<SlaAddPriority workMinutesPerDay={workMinutesPerDay} existing={configs.map((c) => c.priority)} saving={actions.create.isPending} onCreate={actions.create.mutateAsync} />} />
            </section>
            <section className="set-panel-section" aria-label="Jam kerja">
                <SectionHead title="Jam kerja" sub="Dipakai untuk menghitung target yang memakai jam kerja." />
                <SlaWorkHours draft={state.hoursDraft} error={state.hoursErr} onChange={state.setHoursDraft} />
            </section>
            <SetSaveBar isDirty={isDirty} saving={save.isPending} onCancel={state.discard} onSave={onSave} saveLabel="Simpan" />
            <section className="set-panel-section" aria-label="Hari libur">
                <SectionHead title="Hari libur" sub="Timer SLA berhenti pada tanggal ini. Perubahan langsung tersimpan." />
                <SlaHolidays holidays={hours?.holidays ?? []} adding={holidays.add.isPending} onAdd={holidays.add.mutateAsync} onRemove={(date) => setConfirm({ kind: 'holiday', date })} />
            </section>
            {text && (
                <ConfirmationDialog isOpen title={text.title} description={text.description} confirmText={text.confirm} cancelText="Batal"
                    variant="destructive" onConfirm={onConfirm} onCancel={() => setConfirm(null)} />
            )}
        </div>
    );
};

export const BentoSlaSettingsPage: React.FC = () => {
    const { configs, hours, workMinutesPerDay, isLoading, isError } = useSlaQueries();
    if (isLoading) return <p className="sla-empty" role="status">Memuat pengaturan SLA…</p>;
    if (isError) return <p className="sla-empty" role="alert">Pengaturan SLA gagal dimuat. Muat ulang halaman untuk mencoba lagi.</p>;
    return <SlaSettingsBody configs={configs} hours={hours} workMinutesPerDay={workMinutesPerDay} />;
};

export default BentoSlaSettingsPage;
