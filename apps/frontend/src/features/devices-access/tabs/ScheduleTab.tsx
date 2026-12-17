import { useRef, useState } from 'react';
import { CalendarDays, Hourglass, Inbox, RefreshCw } from 'lucide-react';
import { useAuth } from '@/stores/useAuth';
import { useScheduleWeek, type RescheduleItem } from '../api';
import { Kpi } from '../Kpi';
import { installState, mondayOf, type InstallState } from '../rules';
import { ProposeFromTicket } from './schedule/ProposeFromTicket';
import { RescheduleList } from './schedule/RescheduleList';
import { ScheduleQueue } from './schedule/ScheduleQueue';
import { MyToday, TechLoad } from './schedule/SidePanels';
import { WeekCalendar, type CalendarFilter } from './schedule/WeekCalendar';
import { WEEK_DAYS, addDays, wibDay } from './schedule/scheduleFormat';

const NO_FILTER: CalendarFilter = { tech: '', state: '' };

/** "Jadwal Pemasangan": KPIs that filter the week, the week by day, and IT's queue (scheduled from here), own day and load on the side. */
export function ScheduleTab({ today }: { today: string }) {
    const { user } = useAuth();
    const currentWeek = mondayOf(today);
    const [weekStart, setWeekStart] = useState(currentWeek);
    const [filter, setFilter] = useState<CalendarFilter>(NO_FILTER);
    const [showMoves, setShowMoves] = useState(false);
    const [moving, setMoving] = useState<RescheduleItem | null>(null);
    const queueRef = useRef<HTMLElement>(null);
    const { data, isLoading, isError, refetch } = useScheduleWeek(weekStart);
    const { data: todayWeek } = useScheduleWeek(currentWeek, weekStart !== currentWeek);
    const events = data?.events ?? [];
    const week = { load: data?.load ?? [], events };
    const queue = data?.unscheduled ?? [];
    const countOf = (state: InstallState) => events.filter((event) => installState(event.status) === state).length;
    const mine = (weekStart === currentWeek ? events : todayWeek?.events ?? [])
        .filter((event) => event.technicianId === user?.id && event.start && wibDay(event.start) === today);
    const toggleState = (state: InstallState) => setFilter((f) => ({ ...f, state: f.state === state ? '' : state }));
    const goQueue = () => { queueRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); queueRef.current?.focus({ preventScroll: true }); };
    const moveWeek = (step: -1 | 0 | 1) => setWeekStart(step === 0 ? currentWeek : addDays(weekStart, step * WEEK_DAYS));

    return (
        <div className="da-sched">
            <div className="da-kpis">
                <Kpi icon={CalendarDays} tone="navy" label="Minggu ini" value={events.length} active={!filter.state} onClick={() => setFilter((f) => ({ ...f, state: '' }))} />
                <Kpi icon={Inbox} tone="amber" label="Belum dijadwalkan" value={queue.length} onClick={goQueue} />
                <Kpi icon={Hourglass} tone="sky" label="Menunggu pemohon pilih" value={countOf('wait')} active={filter.state === 'wait'} onClick={() => toggleState('wait')} />
                <Kpi icon={RefreshCw} tone="red" label="Minta jadwal ulang" value={data?.rescheduleRequested ?? 0} active={showMoves} onClick={() => setShowMoves(true)} />
            </div>
            {isError && <p role="alert" className="da-alert">Jadwal minggu ini gagal dimuat. <button type="button" className="req-btn" onClick={() => void refetch()}>Coba lagi</button></p>}
            <div className="da-cgrid">
                <WeekCalendar weekStart={weekStart} today={today} isCurrentWeek={weekStart === currentWeek} isLoading={isLoading}
                    events={events} load={data?.load ?? []} filter={filter} onFilter={setFilter} onWeek={moveWeek}
                    queueCount={queue.length} onGoQueue={goQueue} />
                <div className="da-cside">
                    <ScheduleQueue ref={queueRef} items={queue} week={week} />
                    <MyToday events={mine} />
                    <TechLoad load={data?.load ?? []} tech={filter.tech} onTech={(tech) => setFilter((f) => ({ ...f, tech }))} />
                </div>
            </div>
            {showMoves && <RescheduleList items={data?.rescheduleItems ?? []} onClose={() => setShowMoves(false)} onPropose={(item) => { setShowMoves(false); setMoving(item); }} />}
            {moving && <ProposeFromTicket ticketId={moving.ticketId} title={moving.title} week={week} onClose={() => setMoving(null)} />}
        </div>
    );
}
