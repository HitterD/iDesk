import React from 'react';
import { SetRow } from '@/features/settings/components/SettingsParts';
import { hoursPerDayText, TIMEZONES, WEEK_DAYS, type HoursDraft } from './workHoursModel';

interface Props { draft: HoursDraft; error?: string; onChange: (draft: HoursDraft) => void }

const toggleDay = (days: number[], day: number) =>
    (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]).sort();

/** Working days, hours and time zone. Saved with the targets through the page's one save bar. */
export const SlaWorkHours: React.FC<Props> = ({ draft, error, onChange }) => (
    <div className="sla-hours">
        <SetRow title="Hari kerja" sub="Hari yang dihitung saat target memakai jam kerja.">
            <div className="sla-days" role="group" aria-label="Hari kerja">
                {WEEK_DAYS.map((day) => {
                    const on = draft.workDays.includes(day.value);
                    return (
                        <button key={day.value} type="button" className={on ? 'sla-day is-on' : 'sla-day'} aria-pressed={on} title={day.label}
                            onClick={() => onChange({ ...draft, workDays: toggleDay(draft.workDays, day.value) })}>
                            {day.short}
                        </button>
                    );
                })}
            </div>
        </SetRow>
        <SetRow title="Jam kerja" sub={hoursPerDayText(draft) || 'Atur jam mulai dan selesai.'}>
            <div className="sla-time">
                <input type="time" className="mg-input" value={draft.start} onChange={(e) => onChange({ ...draft, start: e.target.value })} aria-label="Jam mulai" />
                <span aria-hidden="true">sampai</span>
                <input type="time" className="mg-input" value={draft.end} onChange={(e) => onChange({ ...draft, end: e.target.value })} aria-label="Jam selesai" />
            </div>
        </SetRow>
        <SetRow title="Zona waktu">
            <select className="mg-input set-ctl" value={draft.timezone} onChange={(e) => onChange({ ...draft, timezone: e.target.value })} aria-label="Zona waktu">
                {TIMEZONES.map((tz) => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                {!TIMEZONES.some((tz) => tz.value === draft.timezone) && <option value={draft.timezone}>{draft.timezone}</option>}
            </select>
        </SetRow>
        {error && <p className="set-err" role="alert">{error}</p>}
    </div>
);
