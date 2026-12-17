import { Link } from 'react-router-dom';
import { CalendarCheck2, CalendarX2, ChevronLeft, ChevronRight, FilterX } from 'lucide-react';
import type { ScheduleEvent, ScheduleWeek } from '../../api';
import { INSTALL_STATE_LABEL, INSTALL_STATES, groupWeek, initials, installState, type InstallState } from '../../rules';
import { DAY_NAMES, SUNDAY_INDEX, firstName, timeRange, weekLabel } from './scheduleFormat';

export interface CalendarFilter { tech: string; state: InstallState | '' }

interface WeekCalendarProps {
    weekStart: string;
    today: string;
    isCurrentWeek: boolean;
    isLoading: boolean;
    /** Every installation of the week, before the filter. */
    events: ScheduleEvent[];
    load: ScheduleWeek['load'];
    filter: CalendarFilter;
    onFilter: (next: CalendarFilter) => void;
    onWeek: (step: -1 | 0 | 1) => void;
    queueCount: number;
    onGoQueue: () => void;
}

const matches = (filter: CalendarFilter) => (event: ScheduleEvent): boolean =>
    (!filter.tech || event.technicianId === filter.tech) && (!filter.state || installState(event.status) === filter.state);

/** The week of installations: navigation with a way back to today, a technician filter, the days, and what each colour means. */
export function WeekCalendar(props: WeekCalendarProps) {
    const { weekStart, today, isCurrentWeek, isLoading, events, filter, onFilter, onWeek } = props;
    const shown = events.filter(matches(filter));
    const days = groupWeek(weekStart, shown);
    const filtered = Boolean(filter.tech || filter.state);
    const weekEmpty = !isLoading && events.length === 0;

    return (
        <section className="da-card da-cpad" aria-label="Kalender pemasangan">
            <div className="da-chead">
                <div className="da-chead__nav">
                    <button type="button" className="da-iconbtn" aria-label="Minggu sebelumnya" onClick={() => onWeek(-1)}><ChevronLeft aria-hidden="true" /></button>
                    <b>{weekLabel(weekStart)}</b>
                    <button type="button" className="da-iconbtn" aria-label="Minggu berikutnya" onClick={() => onWeek(1)}><ChevronRight aria-hidden="true" /></button>
                    {!isCurrentWeek && <button type="button" className="da-todaybtn" onClick={() => onWeek(0)}><CalendarCheck2 aria-hidden="true" />Hari ini</button>}
                </div>
                <TechChips load={props.load} total={events.length} tech={filter.tech} onTech={(tech) => onFilter({ ...filter, tech })} />
            </div>
            {filter.state && (
                <p className="da-filterbar">
                    Hanya menampilkan <b>{INSTALL_STATE_LABEL[filter.state]}</b>
                    <button type="button" onClick={() => onFilter({ ...filter, state: '' })}><FilterX aria-hidden="true" />Hapus filter</button>
                </p>
            )}
            {isLoading && <p aria-busy="true" className="da-muted">Memuat…</p>}
            {weekEmpty && <EmptyWeek queueCount={props.queueCount} onGoQueue={props.onGoQueue} />}
            {!weekEmpty && filtered && shown.length === 0 && (
                <div className="da-week-empty" role="status">
                    <b>Tidak ada pemasangan yang cocok dengan filter ini</b>
                    <button type="button" className="req-btn" onClick={() => onFilter({ tech: '', state: '' })}>Tampilkan semua</button>
                </div>
            )}
            <div className={`da-week${weekEmpty ? ' is-empty' : ''}`}>
                {days.map((day, index) => (
                    <div key={day.date} data-testid="week-day"
                        className={`da-day${index === SUNDAY_INDEX ? ' is-off' : ''}${day.date === today ? ' is-today' : ''}${day.events.length ? ' has-ev' : ''}`}>
                        <div className="da-day__h">
                            <b>{DAY_NAMES[index]}</b>
                            {day.date === today && <em>Hari ini</em>}
                            <span>{Number(day.date.slice(8))}</span>
                        </div>
                        {day.events.map((event) => <EventCard key={event.scheduleId} event={event} />)}
                        {!day.events.length && <span className="da-day__none">Tidak ada jadwal</span>}
                    </div>
                ))}
            </div>
            <ul className="da-legend" aria-label="Arti warna">
                {INSTALL_STATES.map((state) => <li key={state}><i data-state={state} aria-hidden="true" />{INSTALL_STATE_LABEL[state]}</li>)}
            </ul>
        </section>
    );
}

function EventCard({ event }: { event: ScheduleEvent }) {
    const state = installState(event.status);
    return (
        <Link to={`/tickets/${event.ticketId}`} className="da-ev" data-state={state}>
            <span className="da-ev__top">
                <b>{timeRange(event.start, event.end)}</b>
                <span className="da-ev__who" title={event.technicianName} aria-label={`Teknisi ${event.technicianName}`}>{initials(event.technicianName)}</span>
            </span>
            <span className="da-ev__t">{event.title}</span>
            <small>{firstName(event.technicianName)} · {INSTALL_STATE_LABEL[state]}</small>
        </Link>
    );
}

function TechChips({ load, total, tech, onTech }: { load: ScheduleWeek['load']; total: number; tech: string; onTech: (tech: string) => void }) {
    return (
        <span className="da-chips" role="group" aria-label="Filter teknisi">
            <button type="button" className={tech === '' ? 'is-on' : ''} aria-pressed={tech === ''} onClick={() => onTech('')}>
                Semua teknisi<i aria-hidden="true">{total}</i>
            </button>
            {load.map((t) => (
                <button key={t.technicianId} type="button" className={tech === t.technicianId ? 'is-on' : ''} aria-pressed={tech === t.technicianId} title={t.technicianName}
                    onClick={() => onTech(tech === t.technicianId ? '' : t.technicianId)}>
                    {firstName(t.technicianName)}<i aria-hidden="true">{t.count}</i>
                </button>
            ))}
        </span>
    );
}

function EmptyWeek({ queueCount, onGoQueue }: { queueCount: number; onGoQueue: () => void }) {
    return (
        <div className="da-week-empty" role="status">
            <CalendarX2 aria-hidden="true" />
            <b>Belum ada pemasangan di minggu ini</b>
            <span>{queueCount > 0 ? `${queueCount} permintaan barangnya sudah siap dan menunggu dijadwalkan.` : 'Antrean juga kosong, jadi tidak ada yang perlu dijadwalkan.'}</span>
            {queueCount > 0 && <button type="button" className="req-btn da-btn-navy" onClick={onGoQueue}>Jadwalkan dari antrean</button>}
        </div>
    );
}
