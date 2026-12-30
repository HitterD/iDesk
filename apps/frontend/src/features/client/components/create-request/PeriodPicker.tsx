import type { ReactNode } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { IsoDatePicker } from '@/components/ui/IsoDatePicker';
import { MAX12_KINDS, MAX_DAYS, PERMANENT_KINDS, durationDays, periodPresets, presetDates, type EformKind } from './eformRules';

interface PeriodPickerProps {
    kind: EformKind;
    from: string;
    to: string;
    onChange: (period: { from: string; to: string }) => void;
}

const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const show = (value: string): string => day.format(new Date(`${value}T00:00:00Z`));

interface DateFieldProps {
    name: string;
    hint: ReactNode;
    value: string;
    min?: string;
    max?: string;
    placeholder?: string;
    onPick: (value: string) => void;
}

// Not a <label>: a click on the caption would toggle the calendar.
function DateField({ name, hint, value, min, max, placeholder, onPick }: DateFieldProps) {
    return (
        <div className="req-dialog__field">
            <span>{name} {hint}</span>
            <IsoDatePicker ariaLabel={name} value={value} min={min} max={max} placeholder={placeholder} onChange={onPick} />
        </div>
    );
}

/** "Berapa lama?": quick presets, a start and an end date, and a plain sentence saying what that comes to. */
export function PeriodPicker({ kind, from, to, onChange }: PeriodPickerProps) {
    const permanentAllowed = PERMANENT_KINDS.includes(kind);
    const days = to ? durationDays(from, to) : null;
    const tooLong = days !== null && MAX12_KINDS.includes(kind) && days > MAX_DAYS;
    const lastDay = from && MAX12_KINDS.includes(kind) ? format(addDays(parseISO(from), MAX_DAYS), 'yyyy-MM-dd') : undefined;

    return (
        <div className="req-period">
            <div className="req-period__chips">
                {periodPresets(kind).map(([label, code]) => {
                    const on = code === 'perm' ? !to : presetDates(from, code) === to;
                    return (
                        <button
                            key={code} type="button" className={on ? 'is-on' : ''} aria-pressed={on}
                            onClick={() => onChange({ from, to: presetDates(from, code) ?? '' })}
                        >
                            {label}
                        </button>
                    );
                })}
            </div>
            <div className="req-period__dates">
                <DateField name="Mulai" hint="*" value={from} onPick={(value) => onChange({ from: value, to })} />
                <DateField
                    name="Sampai" hint={permanentAllowed ? <em>(pilih Permanen bila tanpa batas)</em> : '*'} value={to} min={from} max={lastDay}
                    placeholder={permanentAllowed ? 'Permanen' : undefined} onPick={(value) => onChange({ from, to: value })}
                />
            </div>
            <p className="req-period__sum">
                {days === null && permanentAllowed && <span className="req-pill-ok">Permanen</span>}
                {days !== null && days < 0 && <span className="req-dialog__error-inline">Tanggal selesai sebelum mulai</span>}
                {days !== null && days >= 0 && (
                    <>Masa berlaku <b>{days} hari</b> · {show(from)} – {show(to)}{tooLong && <span className="req-dialog__error-inline"> — melebihi 12 bulan</span>}</>
                )}
            </p>
        </div>
    );
}
