import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { AGENT_CAPACITY_POINTS, formatRating, type AgentPerformance } from './agent-performance';

interface Measure {
    label: string;
    value: (agent: AgentPerformance) => number | null;
    format?: (value: number) => string;
    /** Only measures that are fair to rank get a best mark. */
    isRanked?: boolean;
}

const MEASURES: readonly Measure[] = [
    { label: 'Beban', value: (agent) => agent.load, format: (value) => `${value} dari ${AGENT_CAPACITY_POINTS}` },
    { label: 'Terbuka', value: (agent) => agent.openTickets },
    { label: 'Diproses', value: (agent) => agent.inProgressTickets },
    { label: 'Selesai bulan ini', value: (agent) => agent.resolvedThisMonth },
    { label: 'SLA', value: (agent) => agent.slaCompliance, format: (value) => `${value}%`, isRanked: true },
    { label: 'Rating', value: (agent) => agent.rating, format: (value) => formatRating(value), isRanked: true },
];

/** The best value of a row, or null when everyone has the same. */
function bestOf(values: readonly (number | null)[]): number | null {
    const known = values.filter((value): value is number => value !== null);
    const best = Math.max(...known);
    return known.length > 0 && values.some((value) => value !== best) ? best : null;
}

export function AgentComparisonDialog({ agents, onClose }: { agents: readonly AgentPerformance[]; onClose: () => void }) {
    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent aria-modal="true" className="mg-u-dlg" size="lg">
                <div className="grid gap-1 pr-8">
                    <DialogTitle className="leading-snug">Bandingkan agent</DialogTitle>
                    <DialogDescription>Angka hijau adalah yang terbaik di baris itu.</DialogDescription>
                </div>
                <div className="overflow-x-auto">
                    <table className="mg-a-compare">
                        <thead><tr><th scope="col"><span className="sr-only">Ukuran</span></th>{agents.map(({ id, fullName }) => <th key={id} scope="col">{fullName}</th>)}</tr></thead>
                        <tbody>
                            {MEASURES.map(({ label, value, format = String, isRanked }) => {
                                const values = agents.map(value);
                                const best = isRanked ? bestOf(values) : null;
                                return (
                                    <tr key={label}>
                                        <th scope="row">{label}</th>
                                        {values.map((number, i) => {
                                            const isBest = best !== null && number === best;
                                            return <td key={agents[i].id} className={cn(isBest && 'is-best')}>{number === null ? '–' : format(number)}{isBest && <span className="sr-only"> (terbaik)</span>}</td>;
                                        })}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <p className="mg-access-note"><Info aria-hidden="true" /><span>Jumlah tiket sengaja tidak diberi warna, karena tiket sulit dan mudah dihitung sama.</span></p>
                <div className="mg-u-dlg-foot"><Button variant="primary" onClick={onClose}>Selesai</Button></div>
            </DialogContent>
        </Dialog>
    );
}
