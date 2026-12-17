import { AlertTriangle, Trash2 } from 'lucide-react';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { clashOf, DAY_PRESETS, dayAfter, DURATIONS, endTime, sameDay, TIME_CHIPS, type BusySlot, type DraftSlot } from './proposeRules';

const longDay = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const clock = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const dotted = (time: string) => time.replace(':', '.');

interface SlotEditorProps {
    index: number;
    slot: DraftSlot;
    canRemove: boolean;
    technicianId: string;
    technicianName?: string;
    busy: BusySlot[];
    onChange: (slot: DraftSlot) => void;
    onRemove: () => void;
}

/** Step 3: one time offered to the requester: day, start, how long, and a warning when the technician is already booked. */
export function SlotEditor({ index, slot, canRemove, technicianId, technicianName, busy, onChange, onRemove }: SlotEditorProps) {
    const today = new Date();
    const clash = clashOf(slot, technicianId, busy);
    const set = (change: Partial<DraftSlot>) => onChange({ ...slot, ...change });
    return (
        <fieldset className="req-dialog__unit pp-slot">
            <legend className="sr-only">Waktu {index + 1}</legend>
            <div className="pp-slot__head">
                <b>Waktu {index + 1}</b>
                <span>{longDay.format(slot.date)}, {dotted(slot.time)}–{dotted(endTime(slot.time, slot.durationHours))}</span>
                {canRemove && <button type="button" className="req-btn req-btn--ghost" aria-label={`Hapus waktu ${index + 1}`} onClick={onRemove}><Trash2 aria-hidden="true" /></button>}
            </div>
            <div className="pp-slot__row">
                <div className="req-dialog__seg" role="group" aria-label={`Hari waktu ${index + 1}`}>
                    {DAY_PRESETS.map(([label, days]) => (
                        <button key={label} type="button" className={sameDay(slot.date, dayAfter(today, days)) ? 'is-on' : ''} aria-pressed={sameDay(slot.date, dayAfter(today, days))} onClick={() => set({ date: dayAfter(today, days) })}>{label}</button>
                    ))}
                </div>
                <ModernDatePicker value={slot.date} minDate={today} placeholder="Pilih tanggal" onChange={(date) => set({ date })} className="pp-date" />
            </div>
            <div className="pp-times" role="group" aria-label={`Jam mulai waktu ${index + 1}`}>
                {TIME_CHIPS.map((t) => <button key={t} type="button" className={slot.time === t ? 'is-on' : ''} aria-pressed={slot.time === t} onClick={() => set({ time: t })}>{dotted(t)}</button>)}
            </div>
            <div className="req-dialog__seg" role="group" aria-label={`Lama pemasangan waktu ${index + 1}`}>
                {DURATIONS.map((h) => <button key={h} type="button" className={slot.durationHours === h ? 'is-on' : ''} aria-pressed={slot.durationHours === h} onClick={() => set({ durationHours: h })}>{h} jam</button>)}
            </div>
            {clash && (
                <p className="pp-clash" role="status"><AlertTriangle aria-hidden="true" />
                    {technicianName ?? 'Teknisi ini'} sudah ada pemasangan {clash.title} pukul {clock.format(new Date(clash.start!))}–{clock.format(new Date(clash.end!))}. Server akan menolak waktu yang bentrok.
                </p>
            )}
        </fieldset>
    );
}
