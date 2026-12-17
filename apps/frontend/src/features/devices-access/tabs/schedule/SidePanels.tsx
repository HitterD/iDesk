import { Link } from 'react-router-dom';
import { Coffee, User, Users } from 'lucide-react';
import type { ScheduleEvent, ScheduleWeek } from '../../api';
import { INSTALL_STATE_LABEL, installState, techLoadClass } from '../../rules';
import { firstName, timeRange } from './scheduleFormat';

const BAR_PERCENT_PER_INSTALL = 25;

/** "Jadwal saya hari ini": the signed-in technician's installs today, whatever week the calendar shows. */
export function MyToday({ events }: { events: ScheduleEvent[] }) {
    return (
        <section className="da-card da-cpad" aria-label="Jadwal saya hari ini">
            <b className="da-cs-h"><User aria-hidden="true" />Jadwal saya hari ini{events.length > 0 && <span className="da-count">{events.length}</span>}</b>
            {events.length === 0 && <p className="da-side-empty"><Coffee aria-hidden="true" />Tidak ada pemasangan hari ini.</p>}
            {events.map((event) => (
                <Link key={event.scheduleId} to={`/tickets/${event.ticketId}`} className="da-qrow da-qrow--today" data-state={installState(event.status)}>
                    <span className="da-mono">{timeRange(event.start, event.end)} · {INSTALL_STATE_LABEL[installState(event.status)]}</span>
                    <b>{event.title}</b>
                </Link>
            ))}
        </section>
    );
}

/** "Beban teknisi minggu ini": installs per technician; a row filters the calendar on that technician. */
export function TechLoad({ load, tech, onTech }: { load: ScheduleWeek['load']; tech: string; onTech: (tech: string) => void }) {
    return (
        <section className="da-card da-cpad" aria-label="Beban teknisi minggu ini">
            <b className="da-cs-h"><Users aria-hidden="true" />Beban teknisi minggu ini</b>
            {load.length === 0 && <p className="da-side-empty"><Users aria-hidden="true" />Belum ada teknisi yang dijadwalkan minggu ini.</p>}
            {load.map((t) => (
                <button key={t.technicianId} type="button" className={`da-bar da-bar--btn${tech === t.technicianId ? ' is-on' : ''}`} aria-pressed={tech === t.technicianId}
                    title={`Tampilkan jadwal ${t.technicianName} saja`} onClick={() => onTech(tech === t.technicianId ? '' : t.technicianId)}>
                    <span>{firstName(t.technicianName)}{techLoadClass(t.count) && <em className="da-hot">Padat</em>}</span>
                    <i className={techLoadClass(t.count)} style={{ ['--w' as string]: `${Math.min(100, t.count * BAR_PERCENT_PER_INSTALL)}%` }} />
                    <b>{t.count}</b>
                </button>
            ))}
            {load.length > 0 && <p className="da-muted da-small">Klik nama teknisi untuk melihat jadwalnya saja.</p>}
        </section>
    );
}
