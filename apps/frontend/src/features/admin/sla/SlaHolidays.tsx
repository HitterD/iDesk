import React, { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { groupHolidays, holidayLabel, todayKey, type HolidayYear } from './workHoursModel';

interface Props { holidays: string[]; adding: boolean; onAdd: (date: string) => Promise<unknown>; onRemove: (date: string) => void }

const YearList: React.FC<{ group: HolidayYear; today: string; onRemove: (date: string) => void }> = ({ group, today, onRemove }) => (
    <ul className="sla-hol-list">
        {group.dates.map((date) => (
            <li key={date} className={date < today ? 'is-past' : undefined}>
                <span>{holidayLabel(date)}</span>
                <button type="button" className="res-icon-btn is-danger" onClick={() => onRemove(date)} aria-label={`Hapus hari libur ${holidayLabel(date)} ${group.year}`}>
                    <X aria-hidden="true" />
                </button>
            </li>
        ))}
    </ul>
);

/** Holidays pause the SLA clock. Added and removed straight away, so they never wait on the save bar. */
export const SlaHolidays: React.FC<Props> = ({ holidays, adding, onAdd, onRemove }) => {
    const [date, setDate] = useState('');
    const now = new Date();
    const today = todayKey(now);
    const groups = groupHolidays(holidays, now);
    const exists = date !== '' && holidays.includes(date);
    const add = async () => {
        try { await onAdd(date); setDate(''); } catch { /* toast already shown */ }
    };
    return (
        <div className="sla-hol">
            <div className="sla-hol-add">
                <ModernDatePicker value={date ? parseISO(date) : undefined} onChange={(d) => setDate(format(d, 'yyyy-MM-dd'))}
                    placeholder="Pilih tanggal" triggerClassName="sla-hol-picker" />
                <Button type="button" variant="soft" onClick={() => { void add(); }} disabled={!date || exists || adding} loading={adding}>
                    <Plus aria-hidden="true" />Tambah
                </Button>
                {exists && <span className="sla-hint">Tanggal ini sudah ada.</span>}
            </div>
            {groups.length === 0 && <p className="sla-empty">Belum ada hari libur.</p>}
            {groups.map((group) => group.isPast ? (
                <details key={group.year} className="sla-hol-year">
                    <summary><b>{group.year}</b><span>{group.dates.length} hari, sudah lewat</span></summary>
                    <YearList group={group} today={today} onRemove={onRemove} />
                </details>
            ) : (
                <section key={group.year} className="sla-hol-year" aria-label={`Hari libur ${group.year}`}>
                    <h4><b>{group.year}</b><span>{group.dates.length} hari</span></h4>
                    <YearList group={group} today={today} onRemove={onRemove} />
                </section>
            ))}
        </div>
    );
};
