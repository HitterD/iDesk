import type { ReactNode } from 'react';
import { addDays, format, isValid, parseISO } from 'date-fns';
import { ModernDatePicker } from '@/components/ui/ModernDatePicker';
import { MAX12_KINDS, PERMANENT_KINDS, durationDays, periodPresets, presetDates, type EformKind } from './eformRules';

interface PeriodPickerProps {
    kind: EformKind;
    from: string;
    to: string;
    onChange: (period: { from: string; to: string }) => void;
    /** Pick the dates on the iDesk calendar instead of the browser's date inputs. */
    calendar?: boolean;
}

const MAX_DAYS = 366;
const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const show = (value: string): string => day.format(new Date(`${value}T00:00:00Z`));
const toDate = (value: string): Date | undefined => {
    const date = parseISO(value || '');
    return isValid(date) ? date : undefined;
};
const toIso = (date: Date): string => format(date, 'yyyy-MM-dd');

interface DateFieldProps {
    name: string;
    hint: ReactNode;
    value: string;
    min?: Date;
    max?: Date;
    placeholder?: string;
    calendar?: boolean;
    onPick: (value: string) => void;
}

function DateField({ name, hint, value, min, max, placeholder = 'Pilih tanggal', calendar, onPick }: DateFieldProps) {
    if (!calendar) {
        return (
            <label className="req-dialog__field">
                <span>{name} {hint}</span>
                <input type="date" aria-label={name} value={value} min={min && toIso(min)} onChange={(event) => onPick(event.target.value)} />
            </label>
        );
    }
    // Not a <label>: a click on the caption would toggle the calendar.
    return (
        <div className="req-dialog__field">
            <span>{name} {hint}</span>
            <ModernDatePicker
                ariaLabel={name} displayFormat="dd/MM/yyyy" placeholder={placeholder}
                value={toDate(value)} minDate={min} maxDate={max} onChange={(date) => onPick(toIso(date))}
            />
        </div>
    );
}

/** "Berapa lama?": quick presets, a start and an end date, and a plain sentence saying what that comes to. */
export function PeriodPicker({ kind, from, to, onChange, calendar }: PeriodPickerProps) {
    const permanentAllowed = PERMANENT_KINDS.includes(kind);
    const days = to ? durationDays(from, to) : null;
    const tooLong = days !== null && MAX12_KINDS.includes(kind) && days > MAX_DAYS;
    const start = toDate(from);
    const lastDay = start && MAX12_KINDS.includes(kind) ? addDays(start, MAX_DAYS) : undefined;
    const permanentHint = <em>{calendar ? '(pilih Permanen bila tanpa batas)' : '(kosongkan bila permanen)'}</em>;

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
                <DateField name="Mulai" hint="*" value={from} calendar={calendar} onPick={(value) => onChange({ from: value, to })} />
                <DateField
                    name="Sampai" hint={permanentAllowed ? permanentHint : '*'} value={to} min={start} max={lastDay} calendar={calendar}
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
