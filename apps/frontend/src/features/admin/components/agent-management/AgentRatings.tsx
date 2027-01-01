import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import api from '@/lib/api';
import { formatDateTimeID } from '@/lib/utils/dateFormat';
import { formatRating, type AgentPerformance } from './agent-performance';

export interface AgentRatingEntry {
    raterName: string;
    ticketId: string;
    ticketNumber: string | null;
    rating: number;
    comment: string | null;
    createdAt: string;
}

const LATEST_SHOWN = 3;
const TICKET_ID_SHORT_LENGTH = 8;
const RATINGS_STALE_MS = 60_000;

export const Stars = ({ value, decimals }: { value: number | null; decimals?: number }) => (
    value === null
        ? <span className="res-muted">–</span>
        : <span className="mg-a-star"><Star aria-hidden="true" />{formatRating(value, decimals)}</span>
);

/** The latest ratings of one agent, newest first, with the way to all of them. */
export function AgentRatings({ agent }: { agent: AgentPerformance }) {
    const [isAllOpen, setIsAllOpen] = useState(false);
    const { data = [], isLoading, isError } = useQuery<AgentRatingEntry[]>({
        queryKey: ['agent-ratings', 'agent', agent.id],
        queryFn: async () => (await api.get(`/agent-ratings/agents/${agent.id}`, { skipToast: true })).data,
        enabled: agent.ratingCount > 0,
        staleTime: RATINGS_STALE_MS,
    });

    if (agent.ratingCount === 0) return <p>Belum ada penilaian dari pengguna.</p>;
    if (isLoading) return <p role="status">Memuat penilaian…</p>;
    if (isError) return <p>Penilaian gagal dimuat.</p>;
    return (
        <>
            <RatingList entries={data.slice(0, LATEST_SHOWN)} />
            {data.length > LATEST_SHOWN && <button type="button" className="mg-u-link" onClick={() => setIsAllOpen(true)}>Lihat semua {data.length} penilaian</button>}
            <Dialog open={isAllOpen} onOpenChange={setIsAllOpen}>
                <DialogContent aria-modal="true" className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>Penilaian {agent.fullName}</DialogTitle>
                        <DialogDescription>Rata-rata {formatRating(agent.rating)} dari {agent.ratingCount} penilaian, terbaru di atas.</DialogDescription>
                    </DialogHeader>
                    <div className="max-h-[60vh] overflow-y-auto"><RatingList entries={data} /></div>
                </DialogContent>
            </Dialog>
        </>
    );
}

const RatingList = ({ entries }: { entries: readonly AgentRatingEntry[] }) => (
    <ul className="mg-a-ratings">
        {entries.map((entry) => (
            <li key={`${entry.ticketId}-${entry.createdAt}`}>
                <span><Stars value={entry.rating} decimals={0} /> {entry.comment ?? <span className="res-muted">Tanpa komentar</span>}</span>
                <small>
                    {entry.raterName} · {formatDateTimeID(entry.createdAt)} · <Link className="mg-u-link" to={`/tickets/${entry.ticketId}`}>Tiket #{entry.ticketNumber ?? entry.ticketId.slice(0, TICKET_ID_SHORT_LENGTH)}</Link>
                </small>
            </li>
        ))}
    </ul>
);
