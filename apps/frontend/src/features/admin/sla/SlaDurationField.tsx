import React from 'react';
import { cn } from '@/lib/utils';
import { durationHint, unitLabel, type Duration, type DurationUnit } from './slaModel';

interface Props {
    id: string;
    label: string;
    value: Duration;
    onChange: (value: Duration) => void;
    minutes: number | null;
    businessHoursOnly: boolean;
    error?: string;
}

const UNITS: DurationUnit[] = ['minute', 'hour', 'day'];

/** One number plus a unit, with the converted total underneath ("= 36 jam kerja"). */
export const SlaDurationField: React.FC<Props> = ({ id, label, value, onChange, minutes, businessHoursOnly, error }) => {
    const hint = durationHint(minutes, value.unit, businessHoursOnly);
    const noteId = `${id}-note`;
    return (
        <div className="sla-dur">
            <span className="sla-cell-label" aria-hidden="true">{label}</span>
            <div className="sla-dur-inputs">
                <input
                    id={id}
                    className={cn('mg-input sla-num', error && 'is-invalid')}
                    inputMode="decimal"
                    value={value.value}
                    onChange={(e) => onChange({ ...value, value: e.target.value.replace(/[^\d.,]/g, '') })}
                    aria-label={`${label}, angka`}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error || hint ? noteId : undefined}
                />
                <select
                    className="mg-input sla-unit"
                    value={value.unit}
                    onChange={(e) => onChange({ ...value, unit: e.target.value as DurationUnit })}
                    aria-label={`${label}, satuan`}
                >
                    {UNITS.map((u) => <option key={u} value={u}>{unitLabel(u, businessHoursOnly)}</option>)}
                </select>
            </div>
            {error
                ? <span id={noteId} className="set-err" role="alert">{error}</span>
                : hint ? <span id={noteId} className="sla-hint">{hint}</span> : null}
        </div>
    );
};
