import type { CSSProperties } from 'react';
import { format, isBefore, isSameDay, startOfDay } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import type { ZoomAccount } from '../types';
import { formatZoomAccountName } from '../utils';
import { accountDayLoad, bookingsOf, formatDuration, type MatrixIndex, type TimeWindow } from '../utils/scheduleMatrix';
import { FALLBACK_ACCOUNT_COLOR } from './ZoomBlockTooltip';
import './zoom-matrix.css';

const WEEKDAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export interface ZoomOccupancyGridProps {
    days: Date[];
    index: MatrixIndex;
    accounts: ZoomAccount[];
    window: TimeWindow;
    now: Date;
    onlyMine: boolean;
    /** Month view has narrow columns, so cells show the count only. */
    compact: boolean;
    onOpenDay: (day: Date) => void;
}

/** Week or month at a glance: how full each account is per day. A cell opens that day's hour view. */
export function ZoomOccupancyGrid({ days, index, accounts, window, now, onlyMine, compact, onOpenDay }: ZoomOccupancyGridProps) {
    const today = startOfDay(now);
    const style = { gridTemplateColumns: `var(--zo-label) repeat(${days.length}, minmax(var(--zo-col), 1fr))` } as CSSProperties;
    return (
        <div className={cn('zo', compact && 'is-compact')}>
            <div className="zo-scroll">
                <div className="zo-grid" role="group" aria-label="Seberapa penuh tiap akun Zoom per hari" style={style}>
                    <div className="zo-row">
                        <div className="zo-corner">Akun</div>
                        {days.map((d) => (
                            <button key={d.toISOString()} type="button" onClick={() => onOpenDay(d)}
                                className={cn('zo-day', isSameDay(d, today) && 'is-today', isBefore(d, today) && 'is-past')}
                                title={`Buka ${format(d, 'EEEE, d MMMM', { locale: idLocale })}`}>
                                <small>{WEEKDAY_SHORT[d.getDay()]}</small>
                                <b>{format(d, 'd')}</b>
                            </button>
                        ))}
                    </div>
                    {accounts.map((account) => {
                        const color = account.colorHex || FALLBACK_ACCOUNT_COLOR;
                        return (
                            <div key={account.id} className="zo-row">
                                <div className="zo-label" style={{ ['--c' as string]: color }} title={account.name}>
                                    <i aria-hidden="true" /><span>{formatZoomAccountName(account.name)}</span>
                                </div>
                                {days.map((d) => {
                                    const key = format(d, 'yyyy-MM-dd');
                                    const info = index.days.get(key);
                                    const load = accountDayLoad(index, account.id, key, window);
                                    const mine = onlyMine ? bookingsOf(index, account.id, key).filter((b) => b.isMine).length : load.count;
                                    const when = format(d, 'EEEE d MMMM', { locale: idLocale });
                                    const label = info?.isBlocked ? `${account.name}, ${when}: diblokir`
                                        : load.count === 0 ? `${account.name}, ${when}: kosong`
                                            : `${account.name}, ${when}: ${load.count} meeting, ${formatDuration(load.minutes)} terpakai`;
                                    // Shade grows with how much of the day is booked; never lighter than a hint once anything is.
                                    const shade = load.count === 0 ? 0 : Math.round(12 + load.fraction * 58);
                                    return (
                                        <button key={key} type="button" aria-label={label} title={label}
                                            data-testid={`occupancy-${account.id}-${key}`}
                                            className={cn('zo-cell', isSameDay(d, today) && 'is-today', isBefore(d, today) && 'is-past', info?.isBlocked && 'is-blocked', onlyMine && mine === 0 && load.count > 0 && 'is-dim')}
                                            style={{ ['--c' as string]: color, ['--shade' as string]: `${shade}%` }}
                                            onClick={() => onOpenDay(d)}>
                                            {load.count > 0 && (
                                                <>
                                                    <b>{onlyMine ? mine : load.count}</b>
                                                    {!compact && <small>{formatDuration(load.minutes)}</small>}
                                                </>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
