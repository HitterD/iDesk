import { format, isBefore, isSameDay, startOfDay } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import type { DayLoad } from '../utils/scheduleMatrix';

const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export interface ZoomDateStripProps {
    days: Date[];
    selected: Date;
    now: Date;
    /** How full all accounts are on each day, by yyyy-MM-dd. */
    loads: Map<string, DayLoad>;
    blockedDates: Set<string>;
    onSelect: (day: Date) => void;
}

function loadWord(fraction: number): string {
    if (fraction >= 0.75) return 'hampir penuh';
    if (fraction >= 0.4) return 'cukup ramai';
    if (fraction > 0) return 'longgar';
    return 'kosong';
}

/** The week's days as chips, each with a bar showing how full the Zoom accounts are that day. */
export function ZoomDateStrip({ days, selected, now, loads, blockedDates, onSelect }: ZoomDateStripProps) {
    const today = startOfDay(now);
    return (
        <div className="zt-strip" role="toolbar" aria-label="Pilih hari">
            {days.map((d) => {
                const key = format(d, 'yyyy-MM-dd');
                const load = loads.get(key);
                const fraction = load?.fraction ?? 0;
                const blocked = blockedDates.has(key);
                const isSelected = isSameDay(d, selected);
                const label = `${format(d, 'EEEE, d MMMM', { locale: idLocale })}: ${blocked ? 'diblokir' : `${load?.count ?? 0} meeting, ${loadWord(fraction)}`}`;
                return (
                    <button
                        key={key}
                        type="button"
                        className={cn(isSameDay(d, today) && 'is-today', isBefore(d, today) && 'is-past', blocked && 'is-blocked')}
                        aria-pressed={isSelected}
                        aria-label={label}
                        title={label}
                        onClick={() => onSelect(d)}
                        ref={isSelected ? (el) => el?.scrollIntoView?.({ block: 'nearest', inline: 'center' }) : undefined}
                    >
                        <small>{WEEKDAY_SHORT[d.getDay()]}</small>
                        <b>{format(d, 'd')}</b>
                        <span className="zt-load" aria-hidden="true"><i style={{ width: `${Math.round(fraction * 100)}%` }} /></span>
                        <em>{blocked ? 'Diblokir' : load?.count ? `${load.count} meeting` : 'Kosong'}</em>
                    </button>
                );
            })}
        </div>
    );
}
